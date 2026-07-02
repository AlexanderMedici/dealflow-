// ============================================================
// dotProbeService.js — Sequential DOT-number probing against the live
// FMCSA QCMobile API.
//
// FMCSA assigns USDOT numbers in ascending order. Instead of waiting
// for the daily Socrata census file (fmcsaService.js), this probes the
// range just above the last confirmed number every cycle (scheduled in
// server.js) so brand-new registrations are caught within minutes.
//
// QCMobile has no phone/email field (verified empirically) — a
// probe-detected carrier starts as a stub with legal name, address,
// fleet size, and safety/authority data only. The daily Socrata poll
// fills in phone/email/lead scoring later via the normal upsertCarriers()
// path, matched by dotNumber. detectedAt is set once, on first sighting
// by whichever source finds it first, and is never overwritten.
//
// How "not found" works (verified empirically against the live API):
//   HTTP 200 with `content: null`  → DOT number doesn't exist yet
//   HTTP 200 with `content.carrier`→ found
//   any other HTTP status         → transient error (network/FMCSA issue),
//                                    NOT evidence the number doesn't exist
//
// Circuit breaker: N consecutive transient errors pauses probing for a
// cooldown window so a bad patch of FMCSA downtime doesn't turn into a
// hammering retry loop.
// ============================================================

import fetch from 'node-fetch'
import Carrier from '../models/Carrier.js'
import ProbeState from '../models/ProbeState.js'
import PendingProbe from '../models/PendingProbe.js'
import { deliverLead } from './webhookDeliveryService.js'

const QCMOBILE_BASE = 'https://mobile.fmcsa.dot.gov/qc/services/carriers'

const BATCH_SIZE           = Number(process.env.PROBE_BATCH_SIZE || 200)
const RATE_LIMIT_MS        = Number(process.env.PROBE_RATE_LIMIT_MS || 300)
const PENDING_MAX_HOURS     = Number(process.env.PROBE_PENDING_MAX_HOURS || 72)
const CIRCUIT_THRESHOLD    = Number(process.env.PROBE_CIRCUIT_BREAKER_THRESHOLD || 8)
const CIRCUIT_COOLDOWN_MS  = Number(process.env.PROBE_CIRCUIT_COOLDOWN_MINUTES || 30) * 60 * 1000

function isEnabled() {
  return !!process.env.FMCSA_WEB_KEY
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

// Small random jitter so we're not hitting FMCSA at a perfectly metronomic rate
function rateLimitDelay() {
  return RATE_LIMIT_MS + Math.floor(Math.random() * 100)
}

// ── Seed the high-water mark ──────────────────────────────
// On first run, seed from the highest dotNumber already known (from the
// existing Socrata-fed collections) rather than starting from zero.
async function getOrCreateState() {
  let state = await ProbeState.findById('singleton')
  if (state) return state

  const highest = await Carrier.findOne().sort({ dotNumber: -1 }).select('dotNumber').lean()
  const seed = Number(process.env.PROBE_START_DOT) || Number(highest?.dotNumber) || 0

  state = await ProbeState.create({ _id: 'singleton', highWaterMark: seed })
  console.log(`[Probe] Seeded high-water mark at DOT ${seed}`)
  return state
}

// ── Probe a single DOT number against QCMobile ────────────
async function probeOne(dotNumber) {
  if (!isEnabled()) return { outcome: 'error', reason: 'no_web_key' }

  const url = `${QCMOBILE_BASE}/${dotNumber}?webKey=${process.env.FMCSA_WEB_KEY}`
  try {
    const res = await fetch(url)
    if (!res.ok) return { outcome: 'error', status: res.status }

    const data = await res.json()
    if (data?.content == null) return { outcome: 'not_found' }

    const carrier = data.content.carrier
    if (!carrier) return { outcome: 'not_found' }
    return { outcome: 'found', carrier }
  } catch (err) {
    return { outcome: 'error', reason: err.message }
  }
}

// ── Record a confirmed detection ──────────────────────────
// Creates the Carrier stub if this is genuinely new. Returns the
// carrier doc if newly created (so it can be delivered), or null if it
// was already known (e.g. Socrata found it first, or a previous cycle
// already recorded it).
async function recordDetection(dotNumber, qc) {
  const dotStr = String(dotNumber)
  await PendingProbe.deleteOne({ dotNumber })

  const existing = await Carrier.findOne({ dotNumber: dotStr }).select('_id').lean()
  if (existing) return null

  const doc = {
    dotNumber:    dotStr,
    legalName:    qc.legalName,
    dbaName:      qc.dbaName,
    statusCode:   qc.statusCode,
    carrierOperation: qc.carrierOperation,
    powerUnits:   qc.totalPowerUnits != null ? Number(qc.totalPowerUnits) : undefined,
    totalDrivers: qc.totalDrivers    != null ? Number(qc.totalDrivers)    : undefined,
    address: {
      street:  qc.phyStreet,
      city:    qc.phyCity,
      state:   qc.phyState,
      zip:     qc.phyZipcode,
      country: qc.phyCountry,
    },
    allowedToOperate:     qc.allowedToOperate,
    bipdInsuranceOnFile:  qc.bipdInsuranceOnFile,
    cargoInsuranceOnFile: qc.cargoInsuranceOnFile,
    mcs150Outdated:       qc.mcs150Outdated,
    ein:                  qc.ein != null ? String(qc.ein) : undefined,
    crashTotal:           qc.crashTotal != null ? Number(qc.crashTotal) : undefined,
    safetyRating:         qc.safetyRating || undefined,
    enrichedAt:           new Date(), // this stub already carries live QCMobile data

    detectedAt:      new Date(),
    detectionSource: 'probe',
    probeRawData:    qc,
  }

  // $setOnInsert guards against a race between overlapping probe cycles —
  // if another cycle inserted this DOT a moment ago, this call is a no-op
  // and returns the existing (already-detected-elsewhere) document.
  const result = await Carrier.findOneAndUpdate(
    { dotNumber: dotStr },
    { $setOnInsert: doc },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true, includeResultMetadata: true }
  )

  // includeResultMetadata tells us whether this call actually performed the insert
  const wasInserted = !!result.lastErrorObject?.upserted
  return wasInserted ? result.value : null
}

async function upsertPending(dotNumber) {
  const now = new Date()
  await PendingProbe.findOneAndUpdate(
    { dotNumber },
    {
      $set: { lastProbedAt: now },
      $inc: { attempts: 1 },
      $setOnInsert: { firstProbedAt: now, status: 'pending' },
    },
    { upsert: true }
  )
}

// ── Re-probe the pending window ───────────────────────────
// Numbers that came back "not found" get re-checked here on every cycle
// until they resolve or age out past PROBE_PENDING_MAX_HOURS.
async function reprobePendingWindow() {
  const cutoff = new Date(Date.now() - PENDING_MAX_HOURS * 60 * 60 * 1000)
  const pending = await PendingProbe.find({ status: 'pending' }).lean()
  const detected = []

  for (const p of pending) {
    if (p.firstProbedAt < cutoff) {
      await PendingProbe.updateOne({ _id: p._id }, { status: 'dead' })
      continue
    }

    const result = await probeOne(p.dotNumber)
    if (result.outcome === 'found') {
      const carrier = await recordDetection(p.dotNumber, result.carrier)
      if (carrier) detected.push(carrier)
    } else if (result.outcome === 'not_found') {
      await PendingProbe.updateOne({ _id: p._id }, { $set: { lastProbedAt: new Date() }, $inc: { attempts: 1 } })
    }
    // transient errors: leave the pending record untouched, retry next cycle

    await sleep(rateLimitDelay())
  }

  return detected
}

// ── Main probe cycle ──────────────────────────────────────
// Scans the next BATCH_SIZE numbers above the high-water mark, then
// re-probes the pending window. Delivers any newly detected leads.
let cycleInProgress = false

export async function probeCycle() {
  if (!isEnabled()) {
    console.log('[Probe] FMCSA_WEB_KEY not set — skipping sequential probe')
    return { skipped: true }
  }

  // Guards against overlapping cycles (e.g. the cron tick landing shortly
  // after a startup run, or a cycle running long) — without this, two
  // cycles would double up on FMCSA requests for the same range.
  if (cycleInProgress) {
    console.log('[Probe] Previous cycle still running — skipping this tick')
    return { skipped: true, reason: 'already_running' }
  }
  cycleInProgress = true

  try {
    return await runCycle()
  } finally {
    cycleInProgress = false
  }
}

async function runCycle() {
  const state = await getOrCreateState()

  if (state.circuitOpenUntil && state.circuitOpenUntil > new Date()) {
    console.log(`[Probe] Circuit breaker open until ${state.circuitOpenUntil.toLocaleString()} — skipping cycle`)
    return { skipped: true, circuitOpen: true }
  }

  const start = state.highWaterMark + 1
  const end   = state.highWaterMark + BATCH_SIZE
  console.log(`[Probe] Scanning DOT ${start}–${end}...`)

  let consecutiveErrors = 0
  let lastResolvedDot = state.highWaterMark
  const detected = []
  let circuitTripped = false

  for (let dot = start; dot <= end; dot++) {
    const result = await probeOne(dot)

    if (result.outcome === 'error') {
      consecutiveErrors++
      if (consecutiveErrors >= CIRCUIT_THRESHOLD) {
        circuitTripped = true
        break
      }
      await sleep(rateLimitDelay())
      continue
    }

    consecutiveErrors = 0
    lastResolvedDot = dot

    if (result.outcome === 'found') {
      const carrier = await recordDetection(dot, result.carrier)
      if (carrier) detected.push(carrier)
    } else {
      await upsertPending(dot)
    }

    await sleep(rateLimitDelay())
  }

  state.highWaterMark = Math.max(state.highWaterMark, lastResolvedDot)
  state.consecutiveErrors = consecutiveErrors
  state.circuitOpenUntil = circuitTripped ? new Date(Date.now() + CIRCUIT_COOLDOWN_MS) : null
  state.updatedAt = new Date()
  await state.save()

  if (circuitTripped) {
    console.error(`[Probe] Circuit breaker tripped after ${CIRCUIT_THRESHOLD} consecutive errors — pausing until ${state.circuitOpenUntil.toLocaleString()}`)
  }

  const rewound = await reprobePendingWindow()
  detected.push(...rewound)

  console.log(`[Probe] Cycle complete — high-water mark now ${state.highWaterMark}, ${detected.length} new detection(s)`)

  for (const carrier of detected) {
    deliverLead(carrier).catch(err => console.error('[Probe] delivery error:', err.message))
  }

  return { highWaterMark: state.highWaterMark, detected: detected.length, circuitTripped }
}
