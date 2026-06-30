// ============================================================
// fmcsaMonitor.js — Watches the FMCSA dataset for updates
//
// How it works:
//   1. On startup, fetch the dataset metadata and save the current
//      "rowsUpdatedAt" timestamp as the baseline.
//   2. Every 15 minutes (scheduled in server.js), call checkForUpdate().
//   3. If the timestamp changed → FMCSA pushed new data → return true.
//   4. server.js then triggers the full daily delivery pipeline.
//
// Why this approach:
//   FMCSA says they update at noon ET but actually updates around 2-3 AM ET.
//   Instead of guessing the time, we watch the actual timestamp and react
//   the moment new data appears (within 15 minutes of it going live).
// ============================================================

import fetch from 'node-fetch'

// The metadata endpoint returns info about the dataset including last update time
const METADATA_URL = 'https://data.transportation.gov/api/views/az4n-8mr2.json'

// Stores the last known update timestamp — null until first check
let lastUpdatedAt = null

// Fetches the dataset metadata and returns the Unix timestamp of the last update
export async function getDatasetLastUpdated() {
  const res  = await fetch(METADATA_URL)
  const data = await res.json()
  return data.rowsUpdatedAt // Unix timestamp (seconds since epoch)
}

// Checks if FMCSA has pushed new data since our last check.
// Returns true if an update was detected, false if nothing changed.
// On first call, just sets the baseline and returns false.
export async function checkForUpdate() {
  const updatedAt   = await getDatasetLastUpdated()
  const updatedDate = new Date(updatedAt * 1000)

  // First run — record the current timestamp as baseline
  if (lastUpdatedAt === null) {
    lastUpdatedAt = updatedAt
    console.log(`[Monitor] Baseline set — FMCSA last updated: ${updatedDate.toLocaleString()}`)
    return false
  }

  // Compare current timestamp to the last known one
  if (updatedAt > lastUpdatedAt) {
    const prev = new Date(lastUpdatedAt * 1000)
    console.log(`[Monitor] FMCSA updated! Previous: ${prev.toLocaleString()} → Now: ${updatedDate.toLocaleString()}`)
    lastUpdatedAt = updatedAt // Save the new timestamp
    return true // Signal server.js to run the delivery pipeline
  }

  console.log(`[Monitor] No update yet. Last updated: ${updatedDate.toLocaleString()}`)
  return false
}
