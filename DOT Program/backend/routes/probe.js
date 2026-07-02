// ============================================================
// probe.js — Read-only visibility into the sequential DOT probe and
// webhook delivery pipeline: high-water mark, pending window, circuit
// breaker state, detection rate, and delivery latency/success stats.
// ============================================================

import express from 'express'
import ProbeState from '../models/ProbeState.js'
import PendingProbe from '../models/PendingProbe.js'
import Delivery from '../models/Delivery.js'
import Carrier from '../models/Carrier.js'

const router = express.Router()

function median(nums) {
  if (!nums.length) return null
  const sorted = [...nums].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

// GET /api/probe/metrics
router.get('/metrics', async (_req, res) => {
  try {
    const oneHourAgo  = new Date(Date.now() - 60 * 60 * 1000)
    const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000)

    const [state, pendingCount, deadCount, deliveryCounts, recentLatencies, newDotsLastHour] = await Promise.all([
      ProbeState.findById('singleton').lean(),
      PendingProbe.countDocuments({ status: 'pending' }),
      PendingProbe.countDocuments({ status: 'dead' }),
      Delivery.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]),
      Delivery.find({ status: 'delivered', deliveredAt: { $gte: sevenDaysAgo } }).select('latencyMs').lean(),
      Carrier.countDocuments({ detectedAt: { $gte: oneHourAgo } }),
    ])

    const counts = { pending: 0, delivered: 0, dead_letter: 0 }
    deliveryCounts.forEach(c => { counts[c._id] = c.count })

    res.json({
      highWaterMark: state?.highWaterMark ?? null,
      circuitOpenUntil: state?.circuitOpenUntil ?? null,
      consecutiveErrors: state?.consecutiveErrors ?? 0,
      pendingWindow: { pending: pendingCount, dead: deadCount },
      newDotsLastHour,
      delivery: {
        ...counts,
        medianLatencyMs: median(recentLatencies.map(d => d.latencyMs).filter(n => n != null)),
        sampleSize: recentLatencies.length,
      },
    })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

export default router
