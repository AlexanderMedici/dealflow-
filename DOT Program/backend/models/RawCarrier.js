// ============================================================
// RawCarrier.js — Stores EVERY carrier FMCSA sends us, no filtering.
//
// Unlike the Carrier collection (which only has qualified leads),
// this collection holds the full picture:
//   - Private carriers, inactive registrations, companies with no phone
//   - Tracks changes over time (status change, fleet size change, etc.)
//   - "qualified" flag + "disqualifyReasons" show exactly why a record
//     didn't make the cut as a lead
//
// Use this page to spot patterns, watch inactive carriers go active,
// or verify that the filter is working correctly.
// ============================================================

import mongoose from 'mongoose'

const rawCarrierSchema = new mongoose.Schema(
  {
    dotNumber:        { type: String, required: true, unique: true, index: true },
    legalName:        { type: String },
    dbaName:          { type: String },
    statusCode:       { type: String },   // A=Active, I=Inactive, X=Revoked
    classdef:         { type: String },   // e.g. "AUTHORIZED FOR HIRE", "PRIVATE(NON-HM)"
    carrierOperation: { type: String },   // A=For Hire, B=Exempt, C=Private Property, F/G/H/I=Gov
    phone:            { type: String },
    email:            { type: String },

    powerUnits:      { type: Number },
    totalDrivers:    { type: Number },
    totalCdlDrivers: { type: Number },
    hmIndicator:     { type: String },    // Y = Hazmat certified

    address: {
      street:  String,
      city:    String,
      state:   String,
      zip:     String,
      country: String,
    },

    addDate:       { type: Date },
    lastSyncedAt:  { type: Date },   // When we last pulled this record from FMCSA
    lastChangedAt: { type: Date },   // When a key field last changed (status, fleet, phone)
    changeCount:   { type: Number, default: 0 }, // How many times this record has changed

    // Lead quality assessment
    qualified:         { type: Boolean, default: false }, // Did it pass all lead filters?
    disqualifyReasons: [String],  // Why it didn't qualify: ['no_phone', 'inactive', 'not_for_hire', ...]
    leadScore:         { type: Number, default: 0 },
    leadTier:          { type: String, enum: ['Hot', 'Warm', 'Cold'], default: 'Cold' },

    rawData: { type: mongoose.Schema.Types.Mixed },
  },
  { timestamps: true }
)

// Compound indexes follow the ESR rule (Equality, Sort, Range) to match
// the filters built in routes/rawCarriers.js
rawCarrierSchema.index({ 'address.state': 1, addDate: -1 }) // state filter + date sort
rawCarrierSchema.index({ statusCode: 1, addDate: -1 })       // active/inactive filter + date sort
rawCarrierSchema.index({ qualified: 1, addDate: -1 })        // qualified filter + date sort
rawCarrierSchema.index({ addDate: -1 })                      // unfiltered listing, sorted by date
rawCarrierSchema.index({ lastChangedAt: -1 })
rawCarrierSchema.index({ legalName: 'text' })

export default mongoose.model('RawCarrier', rawCarrierSchema)
