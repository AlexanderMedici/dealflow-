import express from 'express'
import Carrier from '../models/Carrier.js'
import { pushAllQualifiedToPipedrive, pushCarrierToPipedrive } from '../services/pipedriveService.js'

const router = express.Router()

// POST /api/pipedrive/push — push all qualified leads not yet sent
router.post('/push', async (req, res) => {
  try {
    const { tier = 'all', limit = 50 } = req.body
    const query = { sentToPipedrive: { $ne: true } }
    if (tier !== 'all') query.leadTier = tier

    const carriers = await Carrier.find(query)
      .sort({ leadScore: -1, addDate: -1 })
      .limit(Number(limit))
      .lean()

    if (!carriers.length) return res.json({ message: 'No new leads to push', count: 0 })

    const result = await pushAllQualifiedToPipedrive(carriers)

    // Mark as sent if API key is active
    if (result.results) {
      const sentIds = result.results.filter(r => r.success).map(r => r.dotNumber)
      if (sentIds.length) {
        await Carrier.updateMany({ dotNumber: { $in: sentIds } }, { sentToPipedrive: true, sentAt: new Date() })
      }
    }

    res.json(result)
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// POST /api/pipedrive/push/:dotNumber — push single carrier
router.post('/push/:dotNumber', async (req, res) => {
  try {
    const carrier = await Carrier.findOne({ dotNumber: req.params.dotNumber }).lean()
    if (!carrier) return res.status(404).json({ error: 'Carrier not found' })

    const result = await pushCarrierToPipedrive(carrier)

    if (result.success) {
      await Carrier.updateOne({ dotNumber: carrier.dotNumber }, { sentToPipedrive: true, sentAt: new Date() })
    }

    res.json(result)
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// GET /api/pipedrive/status — check connection
router.get('/status', (_req, res) => {
  const enabled = !!process.env.PIPEDRIVE_API_KEY
  res.json({
    enabled,
    domain: process.env.PIPEDRIVE_DOMAIN,
    message: enabled ? 'Pipedrive is connected' : 'API key not set — add PIPEDRIVE_API_KEY to .env',
  })
})

export default router
