// ============================================================
// PendingProbe.js — DOT numbers that returned "not found" on first
// probe. FMCSA sometimes activates numbers non-contiguously, so we
// keep re-probing these for up to PROBE_PENDING_MAX_HOURS (default 72h)
// before marking them dead.
// ============================================================

import mongoose from 'mongoose'

const pendingProbeSchema = new mongoose.Schema({
  dotNumber:     { type: Number, required: true, unique: true, index: true },
  firstProbedAt: { type: Date, required: true },
  lastProbedAt:  { type: Date, required: true },
  attempts:      { type: Number, default: 1 },
  status:        { type: String, enum: ['pending', 'dead'], default: 'pending', index: true },
})

export default mongoose.model('PendingProbe', pendingProbeSchema)
