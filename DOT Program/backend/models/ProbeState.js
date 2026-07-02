// ============================================================
// ProbeState.js — Singleton document tracking the sequential DOT
// probe's high-water mark (highest DOT number conclusively resolved,
// found or confirmed not-yet-existing).
//
// One document only (_id: 'singleton'). Advancing this is what lets
// each probe cycle resume where the last one left off.
// ============================================================

import mongoose from 'mongoose'

const probeStateSchema = new mongoose.Schema({
  _id:               { type: String, default: 'singleton' },
  highWaterMark:     { type: Number, required: true }, // highest DOT number conclusively probed
  consecutiveErrors: { type: Number, default: 0 },      // transient-error streak, feeds the circuit breaker
  circuitOpenUntil:  { type: Date, default: null },      // probing paused until this time if set
  updatedAt:         { type: Date, default: Date.now },
})

export default mongoose.model('ProbeState', probeStateSchema)
