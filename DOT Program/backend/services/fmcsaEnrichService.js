// ============================================================
// fmcsaEnrichService.js — Enriches carriers with live FMCSA safety data
//
// The FMCSA QCMobile API queries FMCSA's live operational database.
// It doesn't have phone/email (those come from our Socrata pull) but it
// provides safety and compliance data that makes leads more valuable:
//
//   allowedToOperate    — is this carrier currently authorized to haul?
//   crashTotal          — total crashes on record
//   vehicleOosRate      — % of vehicle inspections that failed (out-of-service)
//   driverOosRate       — % of driver inspections that failed
//   safetyRating        — Satisfactory / Conditional / Unsatisfactory (if rated)
//   bipdInsuranceOnFile — bodily injury/property damage insurance active?
//   cargoInsuranceOnFile— cargo insurance active?
//   mcs150Outdated      — is their annual filing overdue? (Y = dormant company)
//   totalPowerUnits     — current fleet size (more accurate than registration snapshot)
//   ein                 — employer ID number
//
// Setup:
//   1. Register at https://mobile.fmcsa.dot.gov/QCDevsite/
//   2. My WebKeys → Get a new WebKey
//   3. Add FMCSA_WEB_KEY=your_key to .env
// ============================================================

import fetch from 'node-fetch'
import Carrier from '../models/Carrier.js'

const QCMOBILE_BASE = 'https://mobile.fmcsa.dot.gov/qc/services/carriers'

function isEnabled() {
  return !!process.env.FMCSA_WEB_KEY
}

// Calls FMCSA's live QCMobile API for one carrier.
// Response shape: { content: { carrier: {...}, _links: {...} }, retrievalDate: "..." }
async function fetchLive(dotNumber) {
  const url = `${QCMOBILE_BASE}/${dotNumber}?webKey=${process.env.FMCSA_WEB_KEY}`
  const res  = await fetch(url)
  if (!res.ok) return null
  const data = await res.json()
  // QCMobile wraps the carrier at data.content.carrier (not an array)
  return data?.content?.carrier || null
}

// Maps QCMobile fields → our Carrier schema fields.
// Skips undefined values so we never overwrite existing data with null.
function mapToUpdate(c) {
  const update = { enrichedAt: new Date() }

  // Current fleet size (more accurate than the registration-time snapshot)
  if (c.totalPowerUnits != null) update.powerUnits   = Number(c.totalPowerUnits) || 0
  if (c.totalDrivers    != null) update.totalDrivers = Number(c.totalDrivers)    || 0

  // Current physical address
  if (c.phyCity || c.phyState) {
    update.address = {
      street:  c.phyStreet    || undefined,
      city:    c.phyCity      || undefined,
      state:   c.phyState     || undefined,
      zip:     c.phyZipcode   || undefined,  // QCMobile uses phyZipcode, not phyZip
      country: c.phyCountry   || undefined,
    }
  }

  // Operating authority
  if (c.allowedToOperate    != null) update.allowedToOperate    = c.allowedToOperate
  if (c.bipdInsuranceOnFile != null) update.bipdInsuranceOnFile = c.bipdInsuranceOnFile
  if (c.cargoInsuranceOnFile!= null) update.cargoInsuranceOnFile= c.cargoInsuranceOnFile

  // Safety record — useful for filtering out high-risk carriers
  if (c.crashTotal    != null) update.crashTotal    = Number(c.crashTotal)
  if (c.fatalCrash    != null) update.fatalCrashes  = Number(c.fatalCrash)
  if (c.injCrash      != null) update.injuryCrashes = Number(c.injCrash)
  if (c.vehicleOosRate!= null) update.vehicleOosRate = Number(c.vehicleOosRate)
  if (c.driverOosRate != null) update.driverOosRate  = Number(c.driverOosRate)

  // Safety rating (Satisfactory / Conditional / Unsatisfactory — only for rated carriers)
  if (c.safetyRating)     update.safetyRating     = c.safetyRating
  if (c.safetyRatingDate) update.safetyRatingDate = new Date(c.safetyRatingDate)

  // mcs150Outdated = Y means they haven't filed their annual report — likely dormant
  if (c.mcs150Outdated != null) update.mcs150Outdated = c.mcs150Outdated

  // EIN — employer identification number
  if (c.ein) update.ein = String(c.ein)

  return update
}

// ── Enrich Single Carrier ─────────────────────────────────
// Pulls live safety data for one DOT number and updates the DB record.
export async function enrichOne(dotNumber) {
  if (!isEnabled()) return { skipped: true, reason: 'no_web_key' }

  try {
    const live = await fetchLive(dotNumber)
    if (!live) return { skipped: true, reason: 'not_found_in_fmcsa' }

    const update = mapToUpdate(live)
    const result = await Carrier.findOneAndUpdate(
      { dotNumber: String(dotNumber) },
      { $set: update },
      { returnDocument: 'after' }
    )

    if (!result) return { skipped: true, reason: 'not_in_db' }
    return { success: true, dotNumber }
  } catch (err) {
    console.error(`[Enrich] DOT# ${dotNumber} error:`, err.message)
    return { success: false, dotNumber, error: err.message }
  }
}

// ── Enrich Batch ──────────────────────────────────────────
// Enriches all carriers added in the last 7 days that haven't been
// enriched yet (or whose enrichment is older than maxAgeHours).
// Rate-limited to 250ms between requests (~4 req/sec).
export async function enrichRecentCarriers(maxAgeHours = 48) {
  if (!isEnabled()) {
    console.log('[Enrich] FMCSA_WEB_KEY not set — skipping (register at mobile.fmcsa.dot.gov/QCDevsite/)')
    return { skipped: true }
  }

  const staleCutoff = new Date(Date.now() - maxAgeHours * 60 * 60 * 1000)
  const addCutoff   = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000) // 14-day window covers any weekly backlog

  const carriers = await Carrier.find({
    addDate: { $gte: addCutoff },
    $or: [
      { enrichedAt: { $exists: false } },
      { enrichedAt: { $lt: staleCutoff } },
    ],
  }).select('dotNumber').lean()

  if (!carriers.length) {
    console.log('[Enrich] All recent carriers already enriched')
    return { success: 0, total: 0 }
  }

  console.log(`[Enrich] Enriching ${carriers.length} carriers from FMCSA QCMobile...`)

  let success = 0, failed = 0, notFound = 0

  for (const c of carriers) {
    const result = await enrichOne(c.dotNumber)
    if (result.success)    success++
    else if (result.error) failed++
    else                   notFound++

    await new Promise(r => setTimeout(r, 250))
  }

  console.log(`[Enrich] Complete — updated: ${success} | not found: ${notFound} | errors: ${failed}`)
  return { success, notFound, failed, total: carriers.length }
}
