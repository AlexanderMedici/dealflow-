// ============================================================
// pipedriveService.js — Pushes carrier leads to Pipedrive CRM
//
// Pipedrive structure we create per carrier:
//   Person  → the carrier contact (name, phone, email)
//   Deal    → the sales opportunity (DOT#, fleet size, location)
//   Note    → full carrier details attached to the deal
//
// To activate: set PIPEDRIVE_API_KEY and PIPEDRIVE_DOMAIN in .env
// When no key is set, all functions run in "dry run" mode and just log.
//
// Pipedrive API docs: https://developers.pipedrive.com/docs/api/v1
// ============================================================

import fetch from 'node-fetch'

const KEY    = process.env.PIPEDRIVE_API_KEY
const DOMAIN = process.env.PIPEDRIVE_DOMAIN || 'yourcompany'
const BASE   = `https://${DOMAIN}.pipedrive.com/api/v1`

// Returns true if a Pipedrive API key is configured
function isEnabled() {
  return !!KEY
}

// Generic Pipedrive API helper — handles auth and error checking
// method: 'GET', 'POST', etc.
// path: API path like '/persons' or '/deals'
// body: request body for POST/PUT requests
async function pd(method, path, body) {
  const url = `${BASE}${path}?api_token=${KEY}`
  const res  = await fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  })
  const data = await res.json()
  if (!data.success) throw new Error(`Pipedrive error on ${path}: ${JSON.stringify(data.error)}`)
  return data.data
}

// Searches Pipedrive for an existing Person with this phone number.
// Prevents creating duplicate contacts for the same carrier.
async function findPersonByPhone(phone) {
  const clean = phone.replace(/\D/g, '') // Strip non-digits for clean search
  const data  = await pd('GET', `/persons/search?term=${clean}&fields=phone&limit=1`)
  return data?.items?.[0]?.item || null
}

// Creates a new Person in Pipedrive for this carrier
async function createPerson(carrier) {
  return pd('POST', '/persons', {
    name:  carrier.legalName,
    phone: [{ value: carrier.phone, primary: true, label: 'work' }],
    email: carrier.email ? [{ value: carrier.email, primary: true, label: 'work' }] : undefined,
  })
}

// Creates a new Deal in Pipedrive linked to the Person
// The deal title includes the company name and DOT number for easy identification
async function createDeal(carrier, personId) {
  const addr     = carrier.address
  const location = addr ? [addr.city, addr.state].filter(Boolean).join(', ') : ''

  return pd('POST', '/deals', {
    title:     `${carrier.legalName} — DOT# ${carrier.dotNumber}`,
    person_id: personId,
    status:    'open',
    // Key carrier details stored in the deal description
    note: [
      `DOT#: ${carrier.dotNumber}`,
      `MC#: ${carrier.mcNumber || 'N/A'}`,
      `Location: ${location}`,
      `Fleet: ${carrier.powerUnits || 0} power units`,
      `Drivers: ${carrier.totalDrivers || 0}`,
      `CDL Drivers: ${carrier.totalCdlDrivers || 0}`,
      `Classification: ${carrier.classdef || ''}`,
      `Hazmat: ${carrier.hmIndicator === 'Y' ? 'Yes' : 'No'}`,
      `Lead Tier: ${carrier.leadTier} (Score: ${carrier.leadScore})`,
      `Registered: ${carrier.addDate ? new Date(carrier.addDate).toLocaleDateString() : 'N/A'}`,
    ].join('\n'),
  })
}

// Adds a detailed note to the deal with full carrier contact info
async function addNote(dealId, carrier) {
  return pd('POST', '/notes', {
    deal_id: dealId,
    content: `New FMCSA carrier imported automatically.\n\nPhone: ${carrier.phone}\nEmail: ${carrier.email || 'N/A'}\nAddress: ${[carrier.address?.street, carrier.address?.city, carrier.address?.state, carrier.address?.zip].filter(Boolean).join(', ')}`,
  })
}

// ── Push Single Carrier ───────────────────────────────────
// Pushes one carrier to Pipedrive as Person + Deal + Note.
// Skips if no API key, or if the carrier already exists (duplicate check by phone).
export async function pushCarrierToPipedrive(carrier) {
  if (!isEnabled()) {
    console.log(`[Pipedrive] API key not set — would push: DOT# ${carrier.dotNumber} | ${carrier.legalName}`)
    return { skipped: true, reason: 'no_api_key' }
  }

  try {
    // Check if a person with this phone already exists in Pipedrive
    let person = await findPersonByPhone(carrier.phone)

    if (person) {
      console.log(`[Pipedrive] Person already exists for ${carrier.legalName} — skipping`)
      return { skipped: true, reason: 'duplicate', personId: person.id }
    }

    // Create Person → Deal → Note in sequence
    person       = await createPerson(carrier)
    const deal   = await createDeal(carrier, person.id)
    await addNote(deal.id, carrier)

    console.log(`[Pipedrive] Pushed: ${carrier.legalName} → Person #${person.id} | Deal #${deal.id}`)
    return { success: true, personId: person.id, dealId: deal.id }

  } catch (err) {
    console.error(`[Pipedrive] Failed for DOT# ${carrier.dotNumber}:`, err.message)
    return { success: false, error: err.message }
  }
}

// ── Push Multiple Carriers ────────────────────────────────
// Pushes a batch of carriers to Pipedrive one at a time.
// In dry run mode (no API key), just logs what would be sent.
// Rate limited to 150ms between requests to respect Pipedrive's 80 req/10s limit.
export async function pushAllQualifiedToPipedrive(carriers) {
  if (!isEnabled()) {
    console.log(`[Pipedrive] Dry run — would push ${carriers.length} carriers once API key is set`)
    carriers.forEach(c => console.log(`  - DOT# ${c.dotNumber} | ${c.legalName} | ${c.leadTier}`))
    return { skipped: true, count: carriers.length }
  }

  const results = []

  for (const carrier of carriers) {
    const result = await pushCarrierToPipedrive(carrier)
    results.push({ dotNumber: carrier.dotNumber, ...result })

    // Small pause between requests to avoid hitting Pipedrive's rate limit
    await new Promise(r => setTimeout(r, 150))
  }

  const pushed  = results.filter(r => r.success).length
  const skipped = results.filter(r => r.skipped).length
  const failed  = results.filter(r => r.success === false).length

  console.log(`[Pipedrive] Done — pushed: ${pushed} | skipped: ${skipped} | failed: ${failed}`)
  return { results, pushed, skipped, failed }
}
