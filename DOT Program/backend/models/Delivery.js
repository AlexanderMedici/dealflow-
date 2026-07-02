// ============================================================
// Delivery.js — One row per (carrier, destination endpoint) webhook
// delivery attempt sequence. The unique compound index on
// (dotNumber, endpointUrl) is the hard dedupe guarantee: a lead can
// never be delivered twice to the same CRM endpoint, even across
// concurrent probe cycles or retries.
// ============================================================

import mongoose from 'mongoose'

const deliverySchema = new mongoose.Schema(
  {
    dotNumber:     { type: String, required: true, index: true },
    endpointUrl:   { type: String, required: true },
    status:        { type: String, enum: ['pending', 'delivered', 'dead_letter'], default: 'pending', index: true },
    attempts:      { type: Number, default: 0 },
    lastAttemptAt: { type: Date },
    nextAttemptAt: { type: Date, default: Date.now, index: true },
    deliveredAt:   { type: Date },
    detectedAt:    { type: Date },   // copied from the carrier, for latency reporting
    latencyMs:     { type: Number }, // deliveredAt - detectedAt
    lastError:     { type: String },
    payload:       { type: mongoose.Schema.Types.Mixed }, // snapshot of the last payload sent, for audit/replay
  },
  { timestamps: true }
)

deliverySchema.index({ dotNumber: 1, endpointUrl: 1 }, { unique: true })

export default mongoose.model('Delivery', deliverySchema)
