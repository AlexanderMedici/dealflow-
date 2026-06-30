// ============================================================
// server.js — Main entry point for the backend
// Starts the Express server, connects to MongoDB, and sets up
// all scheduled jobs (FMCSA monitor, weekly re-sync, etc.)
// ============================================================

import 'dotenv/config'
import express from 'express'
import cors from 'cors'
import cron from 'node-cron'
import { connectDB } from './db.js'
import carriersRouter from './routes/carriers.js'
import pipedriveRouter from './routes/pipedrive.js'
import clientsRouter from './routes/clients.js'
import rawCarriersRouter from './routes/rawCarriers.js'
import { pollAndSave, resyncExistingCarriers } from './services/fmcsaService.js'
import { pushAllQualifiedToPipedrive } from './services/pipedriveService.js'
import { sendAlerts } from './services/alertService.js'
import { checkForUpdate } from './services/fmcsaMonitor.js'
import Carrier from './models/Carrier.js'
import Client from './models/Client.js'

const app = express()
const PORT = process.env.PORT || 5000

// Allow frontend to call the backend, and parse JSON request bodies
app.use(cors())
app.use(express.json())

// ── Route groups ──────────────────────────────────────────
// All carrier CRUD + polling endpoints
app.use('/api/carriers', carriersRouter)

// Pipedrive push endpoints (push one lead, push all, check status)
app.use('/api/pipedrive', pipedriveRouter)

// Client management endpoints (add/edit/delete clients, deliver leads)
app.use('/api/clients', clientsRouter)

// Raw FMCSA monitor — all records, no filtering, tracks changes over time
app.use('/api/raw-carriers', rawCarriersRouter)

// Health check — frontend calls this to verify the backend is alive
// Also returns which integrations are currently active
app.get('/api/health', (_req, res) => res.json({
  status: 'ok',
  time: new Date(),
  pipedrive: !!process.env.PIPEDRIVE_API_KEY,       // true if Pipedrive key is set
  email: !!(process.env.ALERT_EMAIL_FROM && process.env.ALERT_EMAIL_TO), // true if email alerts are configured
  sms: !!(process.env.TWILIO_ACCOUNT_SID && process.env.ALERT_SMS_TO),   // true if SMS alerts are configured
}))

// ── Startup ───────────────────────────────────────────────
await connectDB()

// Record the current FMCSA dataset timestamp so we can detect when it changes later
await checkForUpdate().catch(console.error)

// Pull fresh leads immediately when the server starts
pollAndSave(24).catch(console.error)

// ── Daily delivery function ───────────────────────────────
// Called automatically when FMCSA pushes new data.
// 1. Pulls new carriers from FMCSA
// 2. Pushes unsent leads to the default Pipedrive account (if key is set)
// 3. Sends email/SMS alerts (if configured)
// 4. Repeats for each active client using their own Pipedrive key + filters
async function runDailyDelivery() {
  const saved = await pollAndSave(24).catch(console.error)
  if (!saved?.length) return

  // Get all leads that haven't been pushed to Pipedrive yet
  const unsent = await Carrier.find({ sentToPipedrive: { $ne: true } }).lean()
  if (!unsent.length) return

  // Push to the default Pipedrive account (from .env)
  if (process.env.PIPEDRIVE_API_KEY) {
    await pushAllQualifiedToPipedrive(unsent).catch(console.error)
  }

  // Send email + SMS alerts for the default account
  await sendAlerts(unsent).catch(console.error)

  // Loop through each active client and deliver their filtered leads
  const clients = await Client.find({ active: true }).lean()
  for (const client of clients) {

    // Build a query based on this client's filter settings
    const query = { sentToPipedrive: { $ne: true } }
    if (client.filters?.states?.length)  query['address.state'] = { $in: client.filters.states }
    if (client.filters?.minTrucks)       query.powerUnits = { $gte: client.filters.minTrucks }
    if (client.filters?.tiers?.length)   query.leadTier = { $in: client.filters.tiers }

    const leads = await Carrier.find(query).lean()
    if (!leads.length) continue

    // Temporarily swap in this client's Pipedrive credentials, push, then restore
    if (client.pipedriveKey) {
      const origKey    = process.env.PIPEDRIVE_API_KEY
      const origDomain = process.env.PIPEDRIVE_DOMAIN
      process.env.PIPEDRIVE_API_KEY = client.pipedriveKey
      process.env.PIPEDRIVE_DOMAIN  = client.pipedriveDomain || origDomain
      await pushAllQualifiedToPipedrive(leads).catch(console.error)
      process.env.PIPEDRIVE_API_KEY = origKey
      process.env.PIPEDRIVE_DOMAIN  = origDomain
    }

    // Temporarily swap in this client's alert destinations, send, then restore
    const origEmailTo = process.env.ALERT_EMAIL_TO
    const origSMSTo   = process.env.ALERT_SMS_TO
    if (client.alertEmail) process.env.ALERT_EMAIL_TO = client.alertEmail
    if (client.alertSMS)   process.env.ALERT_SMS_TO   = client.alertSMS
    await sendAlerts(leads).catch(console.error)
    process.env.ALERT_EMAIL_TO = origEmailTo
    process.env.ALERT_SMS_TO   = origSMSTo

    // Update the client's delivery stats
    await Client.findByIdAndUpdate(client._id, {
      $inc: { leadsDelivered: leads.length },
      lastDeliveredAt: new Date(),
    })
  }
}

// ── Scheduled Jobs ────────────────────────────────────────

// Every 15 minutes: check if FMCSA has published new data
// If the dataset timestamp changed → run the full daily delivery pipeline
cron.schedule('*/15 * * * *', async () => {
  const updated = await checkForUpdate().catch(() => false)
  if (updated) {
    console.log('[Monitor] New FMCSA data detected — running daily delivery...')
    await runDailyDelivery()
  }
})

// Every Sunday at 2am: re-fetch all existing carriers and update any changed fields
// (address changes, fleet size updates, status changes, etc.)
cron.schedule('0 2 * * 0', () => {
  resyncExistingCarriers().catch(console.error)
})

app.listen(PORT, () => console.log(`Server running on http://localhost:${PORT}`))
