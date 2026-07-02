// ============================================================
// webhookDeliveryService.js — Pushes a finished lead to a
// configurable, HMAC-signed CRM webhook.
//
// Dedupe guarantee: Delivery has a unique (dotNumber, endpointUrl)
// index (see models/Delivery.js). deliverLead() claims a delivery slot
// via an upsert with $setOnInsert — if the slot already exists (claimed
// by an earlier cycle, a retry, or a concurrent probe), the insert is a
// no-op and we skip, so a DOT number can never be sent twice to the
// same endpoint.
//
// Retry: on failure the Delivery doc's nextAttemptAt is pushed out with
// exponential backoff. retrySweep() (run on a cron in server.js) picks
// up anything due and tries again, up to CRM_WEBHOOK_MAX_RETRIES before
// moving the record to dead_letter.
//
// No enrichment ladder yet (phone validation / SoS / skip-trace) — this
// ships the thin slice (probe → store → webhook) per the build order.
// Every lead currently goes out tagged enrichment_tier: "unenriched".
// ============================================================

import crypto from 'crypto'
import fetch from 'node-fetch'
import Carrier from '../models/Carrier.js'
import Delivery from '../models/Delivery.js'

const WEBHOOK_URL     = process.env.CRM_WEBHOOK_URL
const WEBHOOK_SECRET  = process.env.CRM_WEBHOOK_SECRET || ''
const MAX_RETRIES     = Number(process.env.CRM_WEBHOOK_MAX_RETRIES || 6)
const BASE_BACKOFF_MS = Number(process.env.CRM_WEBHOOK_BASE_BACKOFF_MS || 30_000)
const MAX_BACKOFF_MS  = Number(process.env.CRM_WEBHOOK_MAX_BACKOFF_MS || 30 * 60_000)
const TIMEOUT_MS      = Number(process.env.CRM_WEBHOOK_TIMEOUT_MS || 10_000)

function isEnabled() {
  return !!WEBHOOK_URL
}

function backoffFor(attempts) {
  return Math.min(BASE_BACKOFF_MS * 2 ** (attempts - 1), MAX_BACKOFF_MS)
}

function sign(body) {
  return crypto.createHmac('sha256', WEBHOOK_SECRET).update(body).digest('hex')
}

// ── Payload shape ──────────────────────────────────────────
// Matches the field list in the build spec. Enrichment fields not yet
// implemented (line validation, heat score) are included as null so
// downstream CRM field mappings don't have to change when they land.
function buildPayload(carrier) {
  return {
    dot_number:  carrier.dotNumber,
    legal_name:  carrier.legalName || null,
    dba:         carrier.dbaName || null,
    entity_type: carrier.classdef || carrier.carrierOperation || null,

    address:         carrier.address || null,
    mailing_address: carrier.mailingAddress || null,

    phone:        carrier.phone || null,
    phone_status: null,  // set once line validation (rung 2) ships
    line_type:    null,  // set once line validation (rung 2) ships
    email:        carrier.email || null,

    power_units:   carrier.powerUnits ?? null,
    total_drivers: carrier.totalDrivers ?? null,

    mc_number:            carrier.mcNumber || null,
    allowed_to_operate:   carrier.allowedToOperate ?? null,
    bipd_insurance_on_file:  carrier.bipdInsuranceOnFile ?? null,
    cargo_insurance_on_file: carrier.cargoInsuranceOnFile ?? null,

    lead_heat: null, // set once L&I heat scoring (build step 5) ships

    detected_at:      carrier.detectedAt || carrier.addDate || carrier.createdAt,
    delivered_at:     new Date().toISOString(),
    enrichment_tier:  'unenriched',
    detection_source: carrier.detectionSource || 'socrata',
  }
}

// ── Attempt one delivery, updating the Delivery record ────
async function attemptDelivery(delivery, carrier) {
  const payload = buildPayload(carrier)
  const body    = JSON.stringify(payload)
  const now     = new Date()

  try {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)

    const res = await fetch(WEBHOOK_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Signature': `sha256=${sign(body)}`,
      },
      body,
      signal: controller.signal,
    }).finally(() => clearTimeout(timer))

    if (!res.ok) throw new Error(`Webhook responded HTTP ${res.status}`)

    const detectedAt = carrier.detectedAt || carrier.addDate || carrier.createdAt
    await Delivery.updateOne(
      { _id: delivery._id },
      {
        status:        'delivered',
        deliveredAt:   now,
        latencyMs:     detectedAt ? now - new Date(detectedAt) : undefined,
        attempts:      delivery.attempts + 1,
        lastAttemptAt: now,
        payload,
      }
    )
    console.log(`[Webhook] Delivered DOT# ${carrier.dotNumber} → ${WEBHOOK_URL}`)
    return { success: true }

  } catch (err) {
    const attempts = delivery.attempts + 1
    const deadLettered = attempts >= MAX_RETRIES

    await Delivery.updateOne(
      { _id: delivery._id },
      {
        status:        deadLettered ? 'dead_letter' : 'pending',
        attempts,
        lastAttemptAt: now,
        nextAttemptAt: new Date(now.getTime() + backoffFor(attempts)),
        lastError:     err.message,
        payload,
      }
    )

    if (deadLettered) {
      console.error(`[Webhook] DOT# ${carrier.dotNumber} dead-lettered after ${attempts} attempts: ${err.message}`)
    } else {
      console.warn(`[Webhook] DOT# ${carrier.dotNumber} attempt ${attempts} failed (${err.message}) — retrying in ${Math.round(backoffFor(attempts) / 1000)}s`)
    }
    return { success: false, deadLettered }
  }
}

// ── Deliver a newly detected/updated lead ─────────────────
// Called right after a probe (or the daily poll) confirms a carrier.
// Claims the delivery slot atomically so concurrent callers can't
// double-send.
export async function deliverLead(carrier) {
  if (!isEnabled()) {
    console.log(`[Webhook] CRM_WEBHOOK_URL not set — would deliver DOT# ${carrier.dotNumber} | ${carrier.legalName || ''}`)
    return { skipped: true, reason: 'no_webhook_url' }
  }

  const now = new Date()
  const result = await Delivery.findOneAndUpdate(
    { dotNumber: carrier.dotNumber, endpointUrl: WEBHOOK_URL },
    {
      $setOnInsert: {
        dotNumber:     carrier.dotNumber,
        endpointUrl:   WEBHOOK_URL,
        status:        'pending',
        attempts:      0,
        nextAttemptAt: now,
        detectedAt:    carrier.detectedAt || carrier.addDate || carrier.createdAt,
      },
    },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true, includeResultMetadata: true }
  )

  if (!result.lastErrorObject?.upserted) {
    return { skipped: true, reason: 'already_claimed' }
  }

  return attemptDelivery(result.value, carrier)
}

// ── Retry sweep ────────────────────────────────────────────
// Run on a cron (server.js). Picks up any pending deliveries whose
// backoff window has elapsed and retries them.
let sweepInProgress = false

export async function retrySweep() {
  if (!isEnabled()) return { skipped: true }

  // Guards against overlapping sweeps double-attempting (and double
  // incrementing `attempts` on) the same delivery if one sweep runs
  // past the next cron tick.
  if (sweepInProgress) return { skipped: true, reason: 'already_running' }
  sweepInProgress = true

  try {
    const due = await Delivery.find({ status: 'pending', nextAttemptAt: { $lte: new Date() } }).lean()
    if (!due.length) return { attempted: 0 }

    let attempted = 0
    for (const delivery of due) {
      const carrier = await Carrier.findOne({ dotNumber: delivery.dotNumber }).lean()
      if (!carrier) {
        // Carrier record vanished — nothing left to deliver, drop the slot's future retries
        await Delivery.updateOne({ _id: delivery._id }, { status: 'dead_letter', lastError: 'carrier_not_found' })
        continue
      }
      await attemptDelivery(delivery, carrier)
      attempted++
    }

    return { attempted }
  } finally {
    sweepInProgress = false
  }
}
