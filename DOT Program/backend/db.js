// ============================================================
// db.js — MongoDB connection
//
// Connects to MongoDB using the MONGO_URI from .env.
// Exits the process if the connection fails — the app cannot
// run without a database, so there's no point continuing.
//
// MONGO_URI examples:
//   Local:  mongodb://localhost:27017/dot-tracker
//   Atlas:  mongodb://user:pass@host1,host2,host3/dot-tracker?authSource=admin&tls=true
// ============================================================

import mongoose from 'mongoose'

export async function connectDB() {
  try {
    await mongoose.connect(process.env.MONGO_URI)
    console.log('MongoDB connected')
  } catch (err) {
    console.error('MongoDB connection error:', err.message)
    process.exit(1) // Kill the server — nothing works without the database
  }
}
