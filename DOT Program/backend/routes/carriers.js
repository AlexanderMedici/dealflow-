import express from 'express'
import Carrier from '../models/Carrier.js'
import { pollAndSave } from '../services/fmcsaService.js'
import { enrichOne, enrichRecentCarriers } from '../services/fmcsaEnrichService.js'
import { generateCarrierPDF } from '../services/pdfService.js'
import path from 'path'
import fs from 'fs'

const router = express.Router()

// "addDate" = FMCSA's self-reported registration date (lags real time by 1-3 days).
// "createdAt" = when we discovered/saved the record. Whitelisted to prevent
// arbitrary field injection since this drives a dynamic Mongo query key.
const DATE_FIELDS = new Set(['addDate', 'createdAt'])
function resolveDateField(dateField) {
  return DATE_FIELDS.has(dateField) ? dateField : 'addDate'
}

function buildQuery({ search, state, days, tier, dateField }) {
  const query = {}
  if (search) query.$or = [
    { legalName: { $regex: search, $options: 'i' } },
    { dotNumber: { $regex: search, $options: 'i' } },
  ]
  if (state) query['address.state'] = state.toUpperCase()
  if (days)  query[resolveDateField(dateField)] = { $gte: new Date(Date.now() - Number(days) * 86400000) }
  if (tier)  query.leadTier = tier
  return query
}

// GET /api/carriers
router.get('/', async (req, res) => {
  try {
    const { page = 1, limit = 50, search = '', state = '', days = 7, tier = '', dateField = 'addDate' } = req.query
    const field = resolveDateField(dateField)
    const query = buildQuery({ search, state, days, tier, dateField })
    const [carriers, total] = await Promise.all([
      Carrier.find(query).sort({ [field]: -1 }).skip((page - 1) * limit).limit(Number(limit)).lean(),
      Carrier.countDocuments(query),
    ])
    res.json({ carriers, total, page: Number(page), pages: Math.ceil(total / limit) })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// GET /api/carriers/export/csv
router.get('/export/csv', async (req, res) => {
  try {
    const { search = '', state = '', days = 7, tier = '', dateField = 'addDate' } = req.query
    const field = resolveDateField(dateField)
    const query = buildQuery({ search, state, days, tier, dateField })
    const carriers = await Carrier.find(query).sort({ [field]: -1 }).lean()

    const headers = [
      'DOT Number', 'Legal Name', 'DBA Name', 'Status', 'Classification',
      'Phone', 'Email', 'Street', 'City', 'State', 'ZIP',
      'Power Units', 'Total Drivers', 'CDL Drivers',
      'Lead Tier', 'Lead Score', field === 'createdAt' ? 'Discovered Date' : 'Registered Date', 'Sent to Pipedrive'
    ]

    const rows = carriers.map(c => [
      c.dotNumber,
      c.legalName || '',
      c.dbaName || '',
      c.statusCode || '',
      c.classdef || '',
      c.phone || '',
      c.email || '',
      c.address?.street || '',
      c.address?.city || '',
      c.address?.state || '',
      c.address?.zip || '',
      c.powerUnits ?? '',
      c.totalDrivers ?? '',
      c.totalCdlDrivers ?? '',
      c.leadTier || '',
      c.leadScore ?? '',
      c[field] ? new Date(c[field]).toLocaleDateString() : '',
      c.sentToPipedrive ? 'Yes' : 'No',
    ].map(v => `"${String(v).replace(/"/g, '""')}"`).join(','))

    const csv = [headers.join(','), ...rows].join('\n')
    const filename = `carriers_${Date.now()}.csv`

    res.setHeader('Content-Type', 'text/csv')
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`)
    res.send(csv)
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// GET /api/carriers/report/pdf
router.get('/report/pdf', async (req, res) => {
  try {
    const { days = 7 } = req.query
    const carriers = await Carrier.find({
      addDate: { $gte: new Date(Date.now() - Number(days) * 86400000) },
    }).sort({ addDate: -1 }).lean()

    const filename = `carriers_${Date.now()}.pdf`
    const outputPath = path.resolve('reports', filename)
    await generateCarrierPDF(carriers, outputPath)
    res.download(outputPath, filename, () => { fs.unlink(outputPath, () => {}) })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// GET /api/carriers/:dotNumber
router.get('/:dotNumber', async (req, res) => {
  try {
    const carrier = await Carrier.findOne({ dotNumber: req.params.dotNumber }).lean()
    if (!carrier) return res.status(404).json({ error: 'Not found' })
    res.json(carrier)
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// POST /api/carriers/poll
router.post('/poll', async (req, res) => {
  try {
    const { hours = 24 } = req.body
    const saved = await pollAndSave(Number(hours))
    res.json({ message: `Polled and saved ${saved.length} carriers`, count: saved.length })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// POST /api/carriers/enrich/batch
// Enriches all recent carriers with live data from FMCSA QCMobile.
// Requires FMCSA_WEB_KEY in .env (free at ai.fmcsa.dot.gov).
router.post('/enrich/batch', async (req, res) => {
  try {
    const result = await enrichRecentCarriers(48)
    if (result.skipped) {
      return res.json({ message: 'FMCSA_WEB_KEY not set — add it to .env to enable live enrichment', skipped: true })
    }
    res.json({
      message: `Enriched ${result.success} carriers from FMCSA QCMobile`,
      ...result,
    })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// POST /api/carriers/:dotNumber/enrich
// Enriches a single carrier with live data from FMCSA QCMobile.
router.post('/:dotNumber/enrich', async (req, res) => {
  try {
    const result = await enrichOne(req.params.dotNumber)
    if (result.skipped) {
      return res.json({ message: result.reason === 'no_web_key'
        ? 'FMCSA_WEB_KEY not set — add it to .env'
        : `Carrier not found in FMCSA (${result.reason})`,
        ...result,
      })
    }
    res.json({ message: `Enriched DOT# ${req.params.dotNumber} with live FMCSA data`, ...result })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

export default router
