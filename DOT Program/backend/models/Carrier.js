// ============================================================
// Carrier.js — MongoDB schema for a single carrier/lead
//
// Each document represents one trucking company registered with FMCSA.
// Data comes from the FMCSA Company Census File (updated daily).
//
// Key fields for lead generation:
//   dotNumber  — unique government ID, used as primary key
//   legalName  — the company name
//   phone      — contact number (verified 10+ digits)
//   leadTier   — Hot / Warm / Cold based on fleet size and driver count
//   leadScore  — numeric score used to rank leads
//   sentToPipedrive — tracks whether this lead was already delivered
// ============================================================

import mongoose from 'mongoose'

const carrierSchema = new mongoose.Schema(
  {
    // ── Identity ──────────────────────────────────────────
    dotNumber:        { type: String, required: true, unique: true, index: true }, // USDOT number — primary identifier
    legalName:        { type: String },   // Official registered company name
    dbaName:          { type: String },   // "Doing Business As" name if different
    statusCode:       { type: String },   // A = Active, I = Inactive, X = Revoked
    classdef:         { type: String },   // e.g. "AUTHORIZED FOR HIRE"
    carrierOperation: { type: String },   // A=For Hire, B=Exempt, C=Private Property, etc.
    carship:          { type: String },   // C = Carrier, S = Shipper, B = Both
    fleetsize:        { type: String },   // Size category code
    hmIndicator:      { type: String },   // Y = Hazmat certified, N = Not certified
    dunBradstreetNo:  { type: String },   // D&B business identifier (if available)
    mcNumber:         { type: String },   // Motor Carrier authority number (MC-XXXXXX)

    // ── Lead Scoring ──────────────────────────────────────
    leadScore:        { type: Number, default: 0 },                              // 0-100 numeric score
    leadTier:         { type: String, enum: ['Hot', 'Warm', 'Cold'], default: 'Cold' }, // Tier label

    // ── Physical Address ──────────────────────────────────
    address: {
      street:  String,
      city:    String,
      state:   String,
      zip:     String,
      country: String,
      county:  String,
    },

    // ── Mailing Address ───────────────────────────────────
    // May differ from physical address — use for correspondence
    mailingAddress: {
      street:  String,
      city:    String,
      state:   String,
      zip:     String,
      country: String,
      county:  String,
    },

    // ── Contact ───────────────────────────────────────────
    phone: { type: String }, // 10+ digit phone number
    email: { type: String }, // Business email (may be Gmail/Yahoo for small carriers)

    // ── Fleet ─────────────────────────────────────────────
    powerUnits: { type: Number }, // Total motorized vehicles (most important fleet metric)
    truckUnits: { type: Number }, // Trucks specifically
    busUnits:   { type: Number }, // Buses specifically

    // ── Drivers ───────────────────────────────────────────
    totalDrivers:           { type: Number },
    totalCdlDrivers:        { type: Number }, // Commercial Driver License holders
    totalIntrastateDrivers: { type: Number }, // Drivers who only operate within one state

    // ── Operating Radius ──────────────────────────────────
    // Whether the carrier operates across state lines and how far
    interstateBeyond100: { type: Number }, // 1 = yes, operates interstate beyond 100 miles
    interstateWithin100: { type: Number },
    intrastateBeyond100: { type: Number },
    intrastateWithin100: { type: Number },

    // ── MCS-150 Mileage ───────────────────────────────────
    // Self-reported annual mileage from the MCS-150 registration form
    mcs150Mileage:     { type: Number },
    mcs150MileageYear: { type: Number },

    // ── Equipment Ownership ───────────────────────────────
    ownsTractors: { type: Boolean }, // true = owns their own tractors
    ownsTrailers: { type: Boolean }, // true = owns their own trailers

    // ── Live FMCSA Data (from QCMobile enrichment) ───────────────
    // Updated by fmcsaEnrichService — queried from FMCSA's live operational database
    allowedToOperate:     { type: String }, // Y/N — currently authorized to haul
    bipdInsuranceOnFile:  { type: String }, // Y/N — bodily injury/property damage insurance on file
    cargoInsuranceOnFile: { type: String }, // Y/N — cargo insurance on file
    mcs150Outdated:       { type: String }, // Y/N — annual filing overdue (Y = potentially dormant)
    ein:                  { type: String }, // Employer Identification Number

    // Safety record (from FMCSA inspections database)
    crashTotal:      { type: Number }, // Total crashes on record
    fatalCrashes:    { type: Number }, // Fatal crashes
    injuryCrashes:   { type: Number }, // Injury crashes
    vehicleOosRate:  { type: Number }, // Vehicle out-of-service rate (% of inspections that failed)
    driverOosRate:   { type: Number }, // Driver out-of-service rate
    safetyRating:    { type: String }, // Satisfactory / Conditional / Unsatisfactory (if rated)
    safetyRatingDate:{ type: Date },

    enrichedAt: { type: Date }, // When we last pulled live data from FMCSA QCMobile

    // ── Dates & Tracking ──────────────────────────────────
    addDate:         { type: Date },    // When this carrier registered with FMCSA
    sentToPipedrive: { type: Boolean, default: false }, // Has this lead been pushed to Pipedrive?
    sentAt:          { type: Date },    // When it was pushed to Pipedrive

    // ── Sequential Probe Detection ─────────────────────────
    // Set when dotProbeService finds this DOT number via QCMobile before
    // it shows up in the daily Socrata census file. QCMobile has no
    // phone/email field, so probe-detected records start with no contact
    // info — the daily Socrata poll fills phone/email in later via the
    // normal upsertCarriers() path (matched by dotNumber).
    detectedAt:      { type: Date },    // When we first confirmed this DOT number exists (any source)
    detectionSource: { type: String, enum: ['socrata', 'probe'], default: 'socrata' },
    probeRawData:    { type: mongoose.Schema.Types.Mixed }, // Raw QCMobile payload from the detecting probe

    rawData: { type: mongoose.Schema.Types.Mixed }, // Full original FMCSA record (for debugging)
  },
  { timestamps: true } // Adds createdAt and updatedAt automatically
)

// ── Indexes for fast queries ──────────────────────────────
// Compound indexes follow the ESR rule (Equality, Sort, Range) to match
// the filters built in routes/carriers.js buildQuery()
carrierSchema.index({ 'address.state': 1, addDate: -1 }) // state filter + date sort
carrierSchema.index({ leadTier: 1, addDate: -1 })         // tier filter + date sort
carrierSchema.index({ addDate: -1 })                      // unfiltered listing, sorted by date

// Same shapes again for createdAt — the "date discovered" filter mode, used
// because FMCSA's addDate lags real-time registration by 1-3 days
carrierSchema.index({ 'address.state': 1, createdAt: -1 })
carrierSchema.index({ leadTier: 1, createdAt: -1 })
carrierSchema.index({ createdAt: -1 })

carrierSchema.index({ legalName: 'text' })                // full text search on company name

export default mongoose.model('Carrier', carrierSchema)
