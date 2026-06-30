// ============================================================
// Client.js — MongoDB schema for a paying client
//
// Each client represents a business that pays you for leads.
// They each get their own:
//   - Pipedrive account (leads pushed directly to their CRM)
//   - Filter settings (only get leads from specific states, fleet sizes, etc.)
//   - Alert destinations (their own email/phone for notifications)
//
// To add a client via API:
//   POST /api/clients
//   {
//     "name": "ABC Freight Brokers",
//     "email": "owner@abcfreight.com",
//     "pipedriveKey": "their_api_key",
//     "pipedriveDomain": "abcfreight",
//     "filters": { "states": ["TX", "FL"], "minTrucks": 2, "tiers": ["Hot", "Warm"] },
//     "alertEmail": "owner@abcfreight.com",
//     "alertSMS": "+15551234567"
//   }
// ============================================================

import mongoose from 'mongoose'

const clientSchema = new mongoose.Schema(
  {
    // ── Identity ──────────────────────────────────────────
    name:   { type: String, required: true }, // Client's business name
    email:  { type: String },                 // Client's contact email (for your records)
    phone:  { type: String },                 // Client's contact phone (for your records)
    active: { type: Boolean, default: true }, // Set to false to pause delivery without deleting

    // ── Pipedrive Integration ─────────────────────────────
    // Each client has their own Pipedrive account
    pipedriveKey:    { type: String }, // Their Pipedrive API key
    pipedriveDomain: { type: String }, // Their Pipedrive subdomain (e.g. "abcfreight" for abcfreight.pipedrive.com)

    // ── Lead Filters ──────────────────────────────────────
    // Customize what leads this client receives
    filters: {
      states:      [String],  // Only send leads from these states (empty = all states)
      minTrucks:   { type: Number, default: 1 },                        // Minimum fleet size
      tiers:       { type: [String], default: ['Hot', 'Warm', 'Cold'] }, // Which tiers to include
      forHireOnly: { type: Boolean, default: true },                     // Only authorized-for-hire carriers
    },

    // ── Alert Destinations ────────────────────────────────
    // Where to send the daily lead notification for this client
    alertEmail: { type: String }, // Send email alerts to this address
    alertSMS:   { type: String }, // Send SMS alerts to this number (e.g. "+15551234567")

    // ── Delivery Stats ────────────────────────────────────
    leadsDelivered:  { type: Number, default: 0 }, // Total leads delivered to this client (all time)
    lastDeliveredAt: { type: Date },               // When we last delivered leads to them
  },
  { timestamps: true } // Adds createdAt and updatedAt automatically
)

export default mongoose.model('Client', clientSchema)
