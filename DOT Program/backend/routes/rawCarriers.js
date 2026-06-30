// ============================================================
// rawCarriers.js — API routes for the Raw Monitor page
//
// Unlike /api/carriers (which only serves qualified leads),
// these routes expose the full unfiltered FMCSA dataset.
//
// Endpoints:
//   GET  /api/raw-carriers          — paginated list with filters
//   POST /api/raw-carriers/backfill — re-pull last N days into raw collection
// ============================================================

import express from 'express'
import RawCarrier from '../models/RawCarrier.js'
import { fetchNewCarriers, upsertRawCarriers } from '../services/fmcsaService.js'

const router = express.Router()

// ── GET /api/raw-carriers ─────────────────────────────────
// Returns a paginated list of ALL raw FMCSA carrier records.
// Supports filtering by qualified status, active/inactive, state, days, and text search.
router.get('/', async (req, res) => {
  try {
    const {
      page      = 1,
      limit     = 50,
      search    = '',
      state     = '',
      days      = '7',
      qualified = 'all',  // 'all' | 'yes' | 'no'
      status    = 'all',  // 'all' | 'active' | 'inactive'
      changed   = 'false', // 'true' = only show records that were updated after first save
    } = req.query

    const query = {}

    // Text search: match DOT number exactly or search company name
    if (search.trim()) {
      const asNum = Number(search.trim())
      if (!isNaN(asNum) && search.trim().length > 3) {
        query.dotNumber = search.trim()
      } else {
        query.$text = { $search: search.trim() }
      }
    }

    // State filter (2-letter code)
    if (state.trim()) query['address.state'] = state.trim().toUpperCase()

    // Date range filter based on FMCSA registration date
    if (days !== 'all') {
      const cutoff = new Date(Date.now() - Number(days) * 24 * 60 * 60 * 1000)
      query.addDate = { $gte: cutoff }
    }

    // Qualified lead filter
    if (qualified === 'yes') query.qualified = true
    if (qualified === 'no')  query.qualified = false

    // Active/inactive status filter
    if (status === 'active')   query.statusCode = 'A'
    if (status === 'inactive') query.statusCode = { $ne: 'A' }

    // Only show records that changed after their initial save
    if (changed === 'true') query.changeCount = { $gt: 0 }

    const skip  = (Number(page) - 1) * Number(limit)
    const total = await RawCarrier.countDocuments(query)

    const carriers = await RawCarrier.find(query)
      .sort({ addDate: -1, createdAt: -1 })
      .skip(skip)
      .limit(Number(limit))
      .lean()

    // Summary stats for the filter bar
    const [qualifiedCount, changedCount] = await Promise.all([
      RawCarrier.countDocuments({ ...query, qualified: true }),
      RawCarrier.countDocuments({ ...query, changeCount: { $gt: 0 } }),
    ])

    res.json({
      carriers,
      total,
      pages: Math.ceil(total / Number(limit)),
      page:  Number(page),
      stats: { qualifiedCount, changedCount },
    })
  } catch (err) {
    console.error('[Raw] GET error:', err)
    res.status(500).json({ error: err.message })
  }
})

// ── POST /api/raw-carriers/backfill ──────────────────────
// Re-pulls the last N days from FMCSA and saves ALL records to the raw collection.
// Use this once after deploying to populate historical data.
router.post('/backfill', async (req, res) => {
  try {
    const hours  = Number(req.body.hours || 168) // default 7 days
    console.log(`[Raw] Backfill: fetching last ${hours}h from FMCSA...`)

    const raw   = await fetchNewCarriers(hours)
    const saved = await upsertRawCarriers(raw)

    const qualified = saved.filter(c => c.qualified).length
    console.log(`[Raw] Backfill complete: ${saved.length} records (${qualified} qualified)`)

    res.json({
      message:   `Backfilled ${saved.length} raw records (${qualified} qualified)`,
      total:     saved.length,
      qualified,
    })
  } catch (err) {
    console.error('[Raw] Backfill error:', err)
    res.status(500).json({ error: err.message })
  }
})

export default router
