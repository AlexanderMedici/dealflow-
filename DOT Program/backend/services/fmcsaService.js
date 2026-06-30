// ============================================================
// fmcsaService.js — Fetches carrier data from the FMCSA API
//
// Data source: data.transportation.gov (Socrata API)
// Dataset: "Company Census File" (az4n-8mr2) — updated daily
//
// Main functions:
//   fetchNewCarriers(hoursBack) — pulls raw records from FMCSA
//   isQualifiedLead(record)     — filters out junk leads
//   enrichCarrier(record)       — scores the lead (Hot/Warm/Cold)
//   upsertCarriers(records)     — saves/updates records in MongoDB
//   pollAndSave(hoursBack)      — runs the full fetch → filter → save pipeline
//   resyncExistingCarriers()    — weekly job to refresh existing carrier data
// ============================================================

import fetch from 'node-fetch'
import Carrier from '../models/Carrier.js'
import RawCarrier from '../models/RawCarrier.js'
import { enrichRecentCarriers } from './fmcsaEnrichService.js'

const SOCRATA_URL = process.env.FMCSA_SOCRATA_URL
// Include the app token in every request to avoid rate limiting
const HEADERS = {
  ...(process.env.SOCRATA_APP_TOKEN && { 'X-App-Token': process.env.SOCRATA_APP_TOKEN }),
}

// ── Disqualify Reasons ────────────────────────────────────
// Returns an array of reason codes explaining why a raw FMCSA record
// didn't make the cut as a qualified lead. Empty array = fully qualified.
// Used by the Raw Monitor page to show exactly why each record was excluded.
function getDisqualifyReasons(r) {
  const reasons = []
  if (!r.phone || r.phone.replace(/\D/g, '').length < 10)       reasons.push('no_phone')
  if (!r.legal_name || !r.legal_name.trim())                     reasons.push('no_name')
  if (r.status_code !== 'A')                                     reasons.push('inactive')
  if (!r.classdef || !r.classdef.includes('FOR HIRE'))           reasons.push('not_for_hire')
  if (Number(r.power_units) < 1)                                 reasons.push('no_trucks')
  if (['F', 'G', 'H', 'I'].includes(r.carrier_operation))       reasons.push('government')
  return reasons
}

// ── Lead Filter ───────────────────────────────────────────
// Returns true if this carrier is worth sending to a client.
// A qualified lead must:
//   - Have a real 10-digit phone number
//   - Have a company name
//   - Be actively registered (status A)
//   - Be authorized for hire (not a private carrier)
//   - Have at least 1 truck
//   - Not be a government entity
function isQualifiedLead(r) {
  const hasPhone   = r.phone && r.phone.replace(/\D/g, '').length >= 10
  const hasName    = r.legal_name && r.legal_name.trim().length > 0
  const isActive   = r.status_code === 'A'
  const isForHire  = r.classdef && r.classdef.includes('FOR HIRE')
  const hasTrucks  = Number(r.power_units) >= 1
  const notGov     = !['F', 'G', 'H', 'I'].includes(r.carrier_operation)
  return hasPhone && hasName && isActive && isForHire && hasTrucks && notGov
}

// ── Lead Scoring ──────────────────────────────────────────
// Scores a carrier based on fleet size, drivers, CDL count, and email quality.
// Returns a numeric score and a tier label (Hot / Warm / Cold).
//
// Score thresholds:
//   Hot  = 60+  (large fleet, multiple drivers, business email)
//   Warm = 30+  (medium fleet or CDL drivers)
//   Cold = <30  (meets minimums but smaller operation)
function enrichCarrier(r) {
  const powerUnits   = Number(r.power_units) || 0
  const totalDrivers = Number(r.total_drivers) || 0
  const hasCDL       = Number(r.total_cdl) > 0

  let leadScore = 0

  // Fleet size scoring
  if (powerUnits >= 10)      leadScore += 40
  else if (powerUnits >= 5)  leadScore += 25
  else if (powerUnits >= 2)  leadScore += 10
  else                       leadScore += 5

  if (totalDrivers >= 5)  leadScore += 20  // Significant driver count
  if (hasCDL)             leadScore += 15  // Has CDL-licensed drivers
  if (r.hm_ind === 'Y')   leadScore += 10  // Hazmat certified (premium)

  // Business email preferred over Gmail/Yahoo (more likely to respond professionally)
  if (r.email_address && !r.email_address.includes('GMAIL') && !r.email_address.includes('YAHOO')) {
    leadScore += 10
  }

  const leadTier = leadScore >= 60 ? 'Hot' : leadScore >= 30 ? 'Warm' : 'Cold'
  return { leadScore, leadTier }
}

// ── API Helper ────────────────────────────────────────────
// Builds the Socrata API URL with query params and fetches one page of results
async function fetchPage(params) {
  const url = new URL(SOCRATA_URL)
  Object.entries(params).forEach(([k, v]) => url.searchParams.set(k, v))
  const res = await fetch(url.toString(), { headers: HEADERS })
  if (!res.ok) throw new Error(`Socrata API error: ${res.status}`)
  return res.json()
}

// ── Fetch New Carriers ────────────────────────────────────
// Pulls all carrier records added since (now - hoursBack) from FMCSA.
// Paginates automatically if results exceed 1000 records.
// NOTE: FMCSA date format is YYYYMMDD (e.g. 20260610)
export async function fetchNewCarriers(hoursBack = 24) {
  const cutoff    = new Date(Date.now() - hoursBack * 60 * 60 * 1000)
  const cutoffStr = cutoff.toISOString().split('T')[0].replace(/-/g, '') // → "20260609"

  let offset = 0
  const limit = 1000
  const newCarriers = []

  while (true) {
    const batch = await fetchPage({
      '$where':  `add_date >= '${cutoffStr}'`,
      '$limit':  limit,
      '$offset': offset,
      '$order':  'add_date DESC',
    })
    if (!batch.length) break
    newCarriers.push(...batch)
    if (batch.length < limit) break // No more pages
    offset += limit
  }

  return newCarriers
}

// ── Weekly Re-sync ────────────────────────────────────────
// Re-fetches every carrier in both collections and updates changed fields.
// Catches status changes, fleet size updates, address changes, etc.
// Runs in batches of 500 to avoid hitting API limits.
export async function resyncExistingCarriers() {
  console.log('[FMCSA] Starting weekly re-sync...')

  // Re-sync qualified leads (Carrier collection)
  const totalLeads = await Carrier.countDocuments()
  const batchSize  = 500
  let processed    = 0

  while (processed < totalLeads) {
    const carriers = await Carrier.find({}, 'dotNumber').skip(processed).limit(batchSize).lean()
    const inList   = carriers.map(c => `'${c.dotNumber}'`).join(',')
    const batch    = await fetchPage({ '$where': `dot_number in(${inList})`, '$limit': batchSize })
    if (batch.length) await upsertCarriers(batch, false)
    processed += carriers.length
    console.log(`[FMCSA] Re-synced leads ${processed}/${totalLeads}`)
  }

  // Re-sync raw monitor (RawCarrier collection) — also detects field changes
  const totalRaw   = await RawCarrier.countDocuments()
  let rawProcessed = 0

  while (rawProcessed < totalRaw) {
    const rawDocs = await RawCarrier.find({}, 'dotNumber').skip(rawProcessed).limit(batchSize).lean()
    const inList  = rawDocs.map(c => `'${c.dotNumber}'`).join(',')
    const batch   = await fetchPage({ '$where': `dot_number in(${inList})`, '$limit': batchSize })
    if (batch.length) await upsertRawCarriers(batch)
    rawProcessed += rawDocs.length
    console.log(`[FMCSA] Re-synced raw ${rawProcessed}/${totalRaw}`)
  }

  console.log('[FMCSA] Weekly re-sync complete')
}

// ── Upsert Carriers ───────────────────────────────────────
// Saves an array of raw FMCSA records into MongoDB.
// Uses upsert so existing records are updated, new ones are inserted.
// If applyFilter = true (default), only qualified leads are saved.
export async function upsertCarriers(rawCarriers, applyFilter = true) {
  const saved = []

  for (const r of rawCarriers) {
    // Skip records that don't meet the lead quality bar
    if (applyFilter && !isQualifiedLead(r)) continue

    const { leadScore, leadTier } = enrichCarrier(r)

    // Map FMCSA field names to our schema field names
    const doc = {
      dotNumber:        r.dot_number,
      legalName:        r.legal_name,
      dbaName:          r.dba_name,
      statusCode:       r.status_code,        // A = Active, I = Inactive, X = Revoked
      classdef:         r.classdef,           // e.g. "AUTHORIZED FOR HIRE"
      carrierOperation: r.carrier_operation,  // A/B/C/D etc — type of operation
      carship:          r.carship,
      fleetsize:        r.fleetsize,
      hmIndicator:      r.hm_ind,             // Y = Hazmat certified
      dunBradstreetNo:  r.dun_bradstreet_no,
      mcNumber:         r.docket1prefix === 'MC' ? r.docket1 : null, // Motor Carrier authority number
      leadScore,
      leadTier,

      // Physical location of the business
      address: {
        street:  r.phy_street,
        city:    r.phy_city,
        state:   r.phy_state,
        zip:     r.phy_zip,
        country: r.phy_country,
        county:  r.phy_cnty,
      },

      // Mailing address (may differ from physical)
      mailingAddress: {
        street:  r.carrier_mailing_street,
        city:    r.carrier_mailing_city,
        state:   r.carrier_mailing_state,
        zip:     r.carrier_mailing_zip,
        country: r.carrier_mailing_country,
        county:  r.carrier_mailing_cnty,
      },

      phone: r.phone,
      email: r.email_address,

      // Fleet counts
      powerUnits:  r.power_units  ? Number(r.power_units)  : null, // Total motor vehicles
      truckUnits:  r.truck_units  ? Number(r.truck_units)  : null,
      busUnits:    r.bus_units    ? Number(r.bus_units)    : null,

      // Driver counts
      totalDrivers:           r.total_drivers            ? Number(r.total_drivers)            : null,
      totalCdlDrivers:        r.total_cdl                ? Number(r.total_cdl)                : null,
      totalIntrastateDrivers: r.total_intrastate_drivers ? Number(r.total_intrastate_drivers) : null,

      // How far this carrier operates
      interstateBeyond100: r.interstate_beyond_100_miles ? Number(r.interstate_beyond_100_miles) : null,
      interstateWithin100: r.interstate_within_100_miles ? Number(r.interstate_within_100_miles) : null,
      intrastateBeyond100: r.intrastate_beyond_100_miles ? Number(r.intrastate_beyond_100_miles) : null,
      intrastateWithin100: r.intrastate_within_100_miles ? Number(r.intrastate_within_100_miles) : null,

      // Annual mileage self-reported by carrier on MCS-150 form
      mcs150Mileage:     r.mcs150_mileage      ? Number(r.mcs150_mileage)      : null,
      mcs150MileageYear: r.mcs150_mileage_year ? Number(r.mcs150_mileage_year) : null,

      // Does the carrier own their own equipment?
      ownsTractors: r.owntract === '1' || r.owntract === 1,
      ownsTrailers: r.owntrail === '1' || r.owntrail === 1,

      // FMCSA date format is YYYYMMDD — convert to JS Date
      addDate: r.add_date
        ? new Date(r.add_date.replace(/(\d{4})(\d{2})(\d{2})/, '$1-$2-$3'))
        : null,

      rawData: r, // Keep the full original record for debugging
    }

    if (!doc.dotNumber) continue // Skip records with no DOT number

    // Upsert: update if DOT number exists, insert if it doesn't
    const result = await Carrier.findOneAndUpdate(
      { dotNumber: doc.dotNumber },
      doc,
      { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
    )
    saved.push(result)
  }

  return saved
}

// ── Upsert Raw Carriers ───────────────────────────────────
// Saves ALL FMCSA records to the RawCarrier collection with no filtering.
// Also computes qualified flag, disqualify reasons, and detects field changes.
// Every time a record's status, fleet size, or phone changes, changeCount goes up.
export async function upsertRawCarriers(rawRecords) {
  const now   = new Date()
  const saved = []

  for (const r of rawRecords) {
    if (!r.dot_number) continue

    const reasons   = getDisqualifyReasons(r)
    const qualified = reasons.length === 0
    const { leadScore, leadTier } = enrichCarrier(r)

    const doc = {
      dotNumber:        r.dot_number,
      legalName:        r.legal_name,
      dbaName:          r.dba_name,
      statusCode:       r.status_code,
      classdef:         r.classdef,
      carrierOperation: r.carrier_operation,
      phone:            r.phone,
      email:            r.email_address,
      powerUnits:       r.power_units  ? Number(r.power_units)  : null,
      totalDrivers:     r.total_drivers ? Number(r.total_drivers) : null,
      totalCdlDrivers:  r.total_cdl    ? Number(r.total_cdl)    : null,
      hmIndicator:      r.hm_ind,
      address: {
        street:  r.phy_street,
        city:    r.phy_city,
        state:   r.phy_state,
        zip:     r.phy_zip,
        country: r.phy_country,
      },
      addDate: r.add_date
        ? new Date(r.add_date.replace(/(\d{4})(\d{2})(\d{2})/, '$1-$2-$3'))
        : null,
      qualified,
      disqualifyReasons: reasons,
      leadScore,
      leadTier,
      lastSyncedAt: now,
      rawData: r,
    }

    // Check existing record to detect meaningful changes
    const existing = await RawCarrier.findOne({ dotNumber: doc.dotNumber }, 'statusCode powerUnits phone classdef changeCount lastChangedAt').lean()

    if (existing) {
      const changed =
        existing.statusCode !== doc.statusCode   ||
        existing.powerUnits !== doc.powerUnits   ||
        existing.phone      !== doc.phone        ||
        existing.classdef   !== doc.classdef

      doc.changeCount    = changed ? (existing.changeCount || 0) + 1 : (existing.changeCount || 0)
      doc.lastChangedAt  = changed ? now : existing.lastChangedAt
    }

    const result = await RawCarrier.findOneAndUpdate(
      { dotNumber: doc.dotNumber },
      doc,
      { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
    )
    saved.push(result)
  }

  return saved
}

// ── Poll and Save ─────────────────────────────────────────
// Main daily job: fetches new carriers from FMCSA, filters them,
// scores them, and saves them to MongoDB.
// Called automatically by the monitor when FMCSA updates.
export async function pollAndSave(hoursBack = 24) {
  console.log(`[FMCSA] Polling for carriers added in last ${hoursBack}h...`)
  const raw   = await fetchNewCarriers(hoursBack)
  console.log(`[FMCSA] Found ${raw.length} total records, filtering for qualified leads...`)

  // Save ALL records to raw monitor (no filter) and qualified-only to leads collection
  await upsertRawCarriers(raw).catch(err => console.error('[FMCSA] Raw upsert error:', err.message))
  const saved = await upsertCarriers(raw, true)
  console.log(`[FMCSA] Saved ${saved.length} qualified leads (${raw.length} total to raw monitor)`)

  // If QCMobile key is configured, enrich new leads with live FMCSA data right away
  if (saved.length && process.env.FMCSA_WEB_KEY) {
    enrichRecentCarriers(1).catch(err => console.error('[Enrich] Auto-enrich error:', err.message))
  }

  return saved
}
