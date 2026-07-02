// ============================================================
// webhookMock.js — Stand-in CRM endpoint for local testing/demo.
//
// Point CRM_WEBHOOK_URL at this route (e.g. http://localhost:5000/api/webhook-mock)
// before a real CRM endpoint is wired up. It verifies the HMAC signature
// the same way a real receiver should, logs the payload, and returns 200.
// ============================================================

import express from 'express'
import crypto from 'crypto'

const router = express.Router()
const SECRET = process.env.CRM_WEBHOOK_SECRET || ''

// Note: relies on the app-level express.json() in server.js having already
// parsed the body. Signature is verified by re-serializing req.body, which
// works here because both sides use JSON.stringify on the same key order —
// a production-grade verifier on the real CRM side should instead compare
// against the raw request bytes.
router.post('/', (req, res) => {
  const signature = req.get('X-Signature') || ''
  const expected  = `sha256=${crypto.createHmac('sha256', SECRET).update(JSON.stringify(req.body)).digest('hex')}`
  const valid     = signature === expected

  console.log(`[WebhookMock] Received DOT# ${req.body.dot_number} | ${req.body.legal_name} | signature valid: ${valid}`)
  if (!valid) console.warn('[WebhookMock] Signature mismatch — check CRM_WEBHOOK_SECRET matches on both ends')

  res.json({ received: true, signatureValid: valid })
})

export default router
