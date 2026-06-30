import express from 'express'
import Client from '../models/Client.js'
import Carrier from '../models/Carrier.js'
import { pushAllQualifiedToPipedrive } from '../services/pipedriveService.js'
import { sendAlerts } from '../services/alertService.js'

const router = express.Router()

// GET /api/clients
router.get('/', async (_req, res) => {
  try {
    const clients = await Client.find().sort({ createdAt: -1 }).lean()
    res.json(clients)
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// GET /api/clients/:id
router.get('/:id', async (req, res) => {
  try {
    const client = await Client.findById(req.params.id).lean()
    if (!client) return res.status(404).json({ error: 'Not found' })
    res.json(client)
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// POST /api/clients
router.post('/', async (req, res) => {
  try {
    const client = await Client.create(req.body)
    res.status(201).json(client)
  } catch (err) {
    res.status(400).json({ error: err.message })
  }
})

// PUT /api/clients/:id
router.put('/:id', async (req, res) => {
  try {
    const client = await Client.findByIdAndUpdate(req.params.id, req.body, { new: true })
    if (!client) return res.status(404).json({ error: 'Not found' })
    res.json(client)
  } catch (err) {
    res.status(400).json({ error: err.message })
  }
})

// DELETE /api/clients/:id
router.delete('/:id', async (req, res) => {
  try {
    await Client.findByIdAndDelete(req.params.id)
    res.json({ message: 'Deleted' })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// POST /api/clients/:id/deliver — push leads to a specific client
router.post('/:id/deliver', async (req, res) => {
  try {
    const client = await Client.findById(req.params.id)
    if (!client) return res.status(404).json({ error: 'Not found' })

    const query = { sentToPipedrive: { $ne: true } }
    if (client.filters?.states?.length)    query['address.state'] = { $in: client.filters.states }
    if (client.filters?.minTrucks)         query.powerUnits = { $gte: client.filters.minTrucks }
    if (client.filters?.tiers?.length)     query.leadTier = { $in: client.filters.tiers }

    const carriers = await Carrier.find(query).sort({ leadScore: -1 }).lean()
    if (!carriers.length) return res.json({ message: 'No new leads to deliver', count: 0 })

    // Push to this client's Pipedrive if they have a key
    if (client.pipedriveKey) {
      const origKey    = process.env.PIPEDRIVE_API_KEY
      const origDomain = process.env.PIPEDRIVE_DOMAIN
      process.env.PIPEDRIVE_API_KEY  = client.pipedriveKey
      process.env.PIPEDRIVE_DOMAIN   = client.pipedriveDomain || origDomain
      await pushAllQualifiedToPipedrive(carriers)
      process.env.PIPEDRIVE_API_KEY  = origKey
      process.env.PIPEDRIVE_DOMAIN   = origDomain
    }

    // Send alerts to this client
    const origEmailTo = process.env.ALERT_EMAIL_TO
    const origSMSTo   = process.env.ALERT_SMS_TO
    if (client.alertEmail) process.env.ALERT_EMAIL_TO = client.alertEmail
    if (client.alertSMS)   process.env.ALERT_SMS_TO   = client.alertSMS
    await sendAlerts(carriers)
    process.env.ALERT_EMAIL_TO = origEmailTo
    process.env.ALERT_SMS_TO   = origSMSTo

    await Client.findByIdAndUpdate(client._id, {
      $inc: { leadsDelivered: carriers.length },
      lastDeliveredAt: new Date(),
    })

    res.json({ message: `Delivered ${carriers.length} leads to ${client.name}`, count: carriers.length })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

export default router
