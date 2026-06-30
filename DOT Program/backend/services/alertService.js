// ============================================================
// alertService.js — Sends email and SMS alerts when new leads arrive
//
// Email: uses Gmail via nodemailer (set ALERT_EMAIL_FROM + ALERT_EMAIL_PASS)
// SMS:   uses Twilio (set TWILIO_ACCOUNT_SID + TWILIO_AUTH_TOKEN + TWILIO_FROM)
//
// To use Gmail, you need an "App Password" (not your regular password):
//   Google Account → Security → 2-Step Verification → App Passwords
//
// Both services are optional — if not configured they silently skip.
// ============================================================

import nodemailer from 'nodemailer'
import twilio from 'twilio'

// Returns true if all required email env vars are set
function emailEnabled() {
  return !!(process.env.ALERT_EMAIL_FROM && process.env.ALERT_EMAIL_PASS && process.env.ALERT_EMAIL_TO)
}

// Returns true if all required Twilio env vars are set
function smsEnabled() {
  return !!(process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN && process.env.TWILIO_FROM && process.env.ALERT_SMS_TO)
}

// Builds an HTML email body with a table of new leads
// Each row shows DOT#, company, city/state, phone, truck count, and tier
function buildEmailHTML(carriers) {
  const rows = carriers.map(c => `
    <tr>
      <td style="padding:8px;border-bottom:1px solid #eee;font-family:monospace">${c.dotNumber}</td>
      <td style="padding:8px;border-bottom:1px solid #eee">${c.legalName}</td>
      <td style="padding:8px;border-bottom:1px solid #eee">${[c.address?.city, c.address?.state].filter(Boolean).join(', ')}</td>
      <td style="padding:8px;border-bottom:1px solid #eee">${c.phone || '—'}</td>
      <td style="padding:8px;border-bottom:1px solid #eee">${c.powerUnits ?? '—'}</td>
      <td style="padding:8px;border-bottom:1px solid #eee;font-weight:bold;color:${
        c.leadTier === 'Hot' ? '#dc2626' : c.leadTier === 'Warm' ? '#ea580c' : '#2563eb'
      }">${c.leadTier}</td>
    </tr>
  `).join('')

  return `
    <div style="font-family:sans-serif;max-width:700px;margin:0 auto">
      <h2 style="color:#1e40af">🚛 ${carriers.length} New DOT Leads</h2>
      <p style="color:#6b7280">Fresh FMCSA registrations — ${new Date().toLocaleDateString()}</p>
      <table style="width:100%;border-collapse:collapse;margin-top:16px">
        <thead>
          <tr style="background:#f3f4f6">
            <th style="padding:8px;text-align:left;font-size:11px;text-transform:uppercase">DOT#</th>
            <th style="padding:8px;text-align:left;font-size:11px;text-transform:uppercase">Company</th>
            <th style="padding:8px;text-align:left;font-size:11px;text-transform:uppercase">Location</th>
            <th style="padding:8px;text-align:left;font-size:11px;text-transform:uppercase">Phone</th>
            <th style="padding:8px;text-align:left;font-size:11px;text-transform:uppercase">Trucks</th>
            <th style="padding:8px;text-align:left;font-size:11px;text-transform:uppercase">Tier</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
      <p style="margin-top:24px;color:#9ca3af;font-size:12px">DOT Carrier Tracker — automated daily alert</p>
    </div>
  `
}

// ── Send Email Alert ──────────────────────────────────────
// Sends an HTML email to ALERT_EMAIL_TO with a table of new leads.
// Subject line includes the count and breakdown of Hot/Warm leads.
export async function sendEmailAlert(carriers) {
  if (!emailEnabled()) {
    console.log('[Alert] Email not configured — skipping (set ALERT_EMAIL_FROM, ALERT_EMAIL_PASS, ALERT_EMAIL_TO in .env)')
    return
  }

  // Connect to Gmail using the app password
  const transporter = nodemailer.createTransport({
    service: 'gmail',
    auth: {
      user: process.env.ALERT_EMAIL_FROM,
      pass: process.env.ALERT_EMAIL_PASS, // This must be a Gmail App Password, not your regular password
    },
  })

  const hot  = carriers.filter(c => c.leadTier === 'Hot').length
  const warm = carriers.filter(c => c.leadTier === 'Warm').length

  await transporter.sendMail({
    from:    `"DOT Tracker" <${process.env.ALERT_EMAIL_FROM}>`,
    to:      process.env.ALERT_EMAIL_TO,
    subject: `🚛 ${carriers.length} New DOT Leads — ${hot} Hot, ${warm} Warm (${new Date().toLocaleDateString()})`,
    html:    buildEmailHTML(carriers),
  })

  console.log(`[Alert] Email sent to ${process.env.ALERT_EMAIL_TO} with ${carriers.length} leads`)
}

// ── Send SMS Alert ────────────────────────────────────────
// Sends a short text message to ALERT_SMS_TO with a lead count summary.
// Full lead details are in the email — SMS is just a heads-up notification.
export async function sendSMSAlert(carriers) {
  if (!smsEnabled()) {
    console.log('[Alert] SMS not configured — skipping (set TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM, ALERT_SMS_TO in .env)')
    return
  }

  const client = twilio(process.env.TWILIO_ACCOUNT_SID, process.env.TWILIO_AUTH_TOKEN)

  const hot  = carriers.filter(c => c.leadTier === 'Hot').length
  const warm = carriers.filter(c => c.leadTier === 'Warm').length

  await client.messages.create({
    body: `DOT Tracker: ${carriers.length} new leads today — ${hot} Hot, ${warm} Warm. Check your dashboard.`,
    from: process.env.TWILIO_FROM,  // Your Twilio phone number
    to:   process.env.ALERT_SMS_TO, // The number to send the alert to
  })

  console.log(`[Alert] SMS sent to ${process.env.ALERT_SMS_TO}`)
}

// ── Send Both Alerts ──────────────────────────────────────
// Convenience function that sends both email and SMS at the same time.
// Either can fail without blocking the other (Promise.allSettled).
// Does nothing if carriers array is empty.
export async function sendAlerts(carriers) {
  if (!carriers.length) return
  await Promise.allSettled([
    sendEmailAlert(carriers),
    sendSMSAlert(carriers),
  ])
}
