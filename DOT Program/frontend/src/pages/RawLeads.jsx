import { useState, useEffect, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import Nav from '@/components/Nav'
import { Search, RefreshCw, ArrowUpRight, AlertCircle } from 'lucide-react'

const API = '/api'

// Human-readable labels for each disqualify reason code
const REASON_LABELS = {
  no_phone:    'No Phone',
  no_name:     'No Name',
  inactive:    'Inactive',
  not_for_hire:'Private Carrier',
  no_trucks:   'No Trucks',
  government:  'Government',
}

const REASON_COLORS = {
  no_phone:    'bg-yellow-100 text-yellow-700',
  no_name:     'bg-gray-100 text-gray-600',
  inactive:    'bg-red-100 text-red-600',
  not_for_hire:'bg-purple-100 text-purple-700',
  no_trucks:   'bg-orange-100 text-orange-600',
  government:  'bg-blue-100 text-blue-600',
}

const STATUS_STYLES = {
  A: 'bg-green-100 text-green-700',
  I: 'bg-gray-100 text-gray-500',
  X: 'bg-red-100 text-red-600',
}
const STATUS_LABELS = { A: 'Active', I: 'Inactive', X: 'Revoked' }

// Shorten classdef to a compact label for the Type column
function shortClass(classdef) {
  if (!classdef) return '—'
  if (classdef.includes('FOR HIRE'))  return 'For Hire'
  if (classdef.includes('PRIVATE'))   return 'Private'
  if (classdef.includes('EXEMPT'))    return 'Exempt'
  return classdef.slice(0, 12)
}

export default function RawLeads() {
  const navigate = useNavigate()
  const [carriers, setCarriers] = useState([])
  const [total, setTotal]       = useState(0)
  const [page, setPage]         = useState(1)
  const [pages, setPages]       = useState(1)
  const [stats, setStats]       = useState({ qualifiedCount: 0, changedCount: 0 })

  const [search,    setSearch]    = useState('')
  const [state,     setState]     = useState('')
  const [days,      setDays]      = useState('7')
  const [qualified, setQualified] = useState('all')  // all | yes | no
  const [status,    setStatus]    = useState('all')  // all | active | inactive
  const [changed,   setChanged]   = useState(false)  // only changed records

  const [loading,    setLoading]    = useState(false)
  const [backfilling, setBackfilling] = useState(false)
  const [error,      setError]      = useState(null)

  const fetchCarriers = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const params = new URLSearchParams({
        page,
        limit: 50,
        search,
        state,
        days,
        qualified,
        status,
        changed: changed ? 'true' : 'false',
      })
      const res  = await fetch(`${API}/raw-carriers?${params}`)
      const data = await res.json()
      setCarriers(data.carriers || [])
      setTotal(data.total || 0)
      setPages(data.pages || 1)
      setStats(data.stats || { qualifiedCount: 0, changedCount: 0 })
    } catch {
      setError('Failed to load. Is the backend running?')
    } finally {
      setLoading(false)
    }
  }, [page, search, state, days, qualified, status, changed])

  useEffect(() => { fetchCarriers() }, [fetchCarriers])

  // Reset to page 1 whenever a filter changes
  function resetFilter(fn) {
    return (...args) => { fn(...args); setPage(1) }
  }

  async function runBackfill() {
    setBackfilling(true)
    try {
      const res  = await fetch(`${API}/raw-carriers/backfill`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ hours: Number(days) * 24 }),
      })
      const data = await res.json()
      alert(data.message)
      fetchCarriers()
    } catch {
      alert('Backfill failed')
    } finally {
      setBackfilling(false)
    }
  }

  return (
    <div className="min-h-screen bg-gray-50">
      <Nav />

      <header className="bg-white border-b border-gray-200 px-6 py-4">
        <div className="max-w-7xl mx-auto flex items-center gap-3">
          <div>
            <h1 className="text-xl font-bold text-gray-900">Raw FMCSA Monitor</h1>
            <p className="text-sm text-gray-500">Every DOT registration — unfiltered, tracked for changes</p>
          </div>

          {/* Summary pills */}
          <div className="ml-auto flex items-center gap-3">
            <div className="text-xs font-medium px-3 py-1.5 rounded-full bg-green-100 text-green-700">
              {stats.qualifiedCount.toLocaleString()} Qualified
            </div>
            {stats.changedCount > 0 && (
              <div className="text-xs font-medium px-3 py-1.5 rounded-full bg-amber-100 text-amber-700">
                {stats.changedCount.toLocaleString()} Changed
              </div>
            )}
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-6 py-6 space-y-5">

        {/* Filters */}
        <div className="bg-white rounded-lg border border-gray-200 p-4 flex flex-wrap gap-3 items-end">

          <div className="flex-1 min-w-48">
            <label className="block text-xs font-medium text-gray-600 mb-1">Search</label>
            <div className="relative">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
              <input
                type="text"
                value={search}
                onChange={e => resetFilter(setSearch)(e.target.value)}
                placeholder="DOT# or company name"
                className="w-full pl-8 pr-3 py-2 text-sm border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">State</label>
            <input
              type="text"
              value={state}
              onChange={e => resetFilter(setState)(e.target.value)}
              placeholder="TX"
              maxLength={2}
              className="w-20 px-3 py-2 text-sm border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 uppercase"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">Days back</label>
            <select
              value={days}
              onChange={e => resetFilter(setDays)(e.target.value)}
              className="px-3 py-2 text-sm border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              <option value="1">1 day</option>
              <option value="3">3 days</option>
              <option value="7">7 days</option>
              <option value="30">30 days</option>
              <option value="all">All time</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">Qualified</label>
            <select
              value={qualified}
              onChange={e => resetFilter(setQualified)(e.target.value)}
              className="px-3 py-2 text-sm border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              <option value="all">All</option>
              <option value="yes">Qualified only</option>
              <option value="no">Not qualified</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">Status</label>
            <select
              value={status}
              onChange={e => resetFilter(setStatus)(e.target.value)}
              className="px-3 py-2 text-sm border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              <option value="all">All</option>
              <option value="active">Active</option>
              <option value="inactive">Inactive/Revoked</option>
            </select>
          </div>

          <div className="flex gap-2 items-end flex-wrap">
            {/* Changed filter toggle */}
            <button
              onClick={() => { setChanged(v => !v); setPage(1) }}
              className={`flex items-center gap-1.5 px-3 py-2 text-sm rounded-md border transition-colors ${
                changed
                  ? 'bg-amber-50 border-amber-300 text-amber-700 font-medium'
                  : 'border-gray-300 text-gray-600 hover:bg-gray-50'
              }`}
            >
              <AlertCircle size={13} />
              Changed only
            </button>

            <Button onClick={fetchCarriers} disabled={loading} variant="outline" size="sm">
              <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
              Refresh
            </Button>

            <Button onClick={runBackfill} disabled={backfilling} variant="outline" size="sm">
              {backfilling ? 'Pulling...' : `Pull ${days === 'all' ? '7' : days}d`}
            </Button>
          </div>
        </div>

        {/* Record count */}
        <div className="text-sm text-gray-600">
          {loading ? 'Loading...' : `${total.toLocaleString()} record${total !== 1 ? 's' : ''}`}
        </div>

        {error && (
          <div className="bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-lg text-sm">
            {error}
          </div>
        )}

        {/* Table */}
        <div className="bg-white rounded-lg border border-gray-200 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 border-b border-gray-200">
                <tr>
                  {['DOT #', 'Company', 'Status', 'Type', 'State', 'Trucks', 'Registered', 'Lead Quality', 'Updated'].map(h => (
                    <th key={h} className="text-left px-4 py-3 text-xs font-semibold text-gray-600 uppercase tracking-wider whitespace-nowrap">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {loading && (
                  <tr><td colSpan={9} className="text-center py-12 text-gray-400">Loading...</td></tr>
                )}
                {!loading && carriers.length === 0 && (
                  <tr>
                    <td colSpan={9} className="text-center py-12 text-gray-400">
                      No records found. Click "Pull 7d" to backfill from FMCSA.
                    </td>
                  </tr>
                )}

                {carriers.map(c => (
                  <tr
                    key={c.dotNumber}
                    className={`transition-colors ${c.qualified ? 'hover:bg-blue-50 cursor-pointer' : 'hover:bg-gray-50'}`}
                    onClick={() => c.qualified && navigate(`/carrier/${c.dotNumber}`)}
                  >
                    {/* DOT # */}
                    <td className="px-4 py-3">
                      <span className="font-mono font-medium text-blue-600">{c.dotNumber}</span>
                      {c.qualified && <ArrowUpRight size={12} className="inline ml-1 text-blue-400" />}
                    </td>

                    {/* Company */}
                    <td className="px-4 py-3 max-w-xs">
                      <div className="font-medium text-gray-900 truncate">{c.legalName || '—'}</div>
                      {c.dbaName && <div className="text-xs text-gray-500 truncate">DBA: {c.dbaName}</div>}
                    </td>

                    {/* Status badge */}
                    <td className="px-4 py-3 whitespace-nowrap">
                      <span className={`inline-flex px-2 py-0.5 rounded text-xs font-medium ${STATUS_STYLES[c.statusCode] || 'bg-gray-100 text-gray-500'}`}>
                        {STATUS_LABELS[c.statusCode] || c.statusCode || '—'}
                      </span>
                    </td>

                    {/* Type/classdef */}
                    <td className="px-4 py-3 text-gray-600 whitespace-nowrap text-xs">
                      {shortClass(c.classdef)}
                    </td>

                    {/* State */}
                    <td className="px-4 py-3 text-gray-600 font-medium">
                      {c.address?.state || '—'}
                    </td>

                    {/* Trucks */}
                    <td className="px-4 py-3 text-gray-700 font-medium">
                      {c.powerUnits ?? '—'}
                    </td>

                    {/* Registered date */}
                    <td className="px-4 py-3 text-gray-600 whitespace-nowrap text-xs">
                      {c.addDate ? new Date(c.addDate).toLocaleDateString() : '—'}
                    </td>

                    {/* Lead quality: qualified badge or disqualify reason tags */}
                    <td className="px-4 py-3">
                      {c.qualified ? (
                        <span className={`inline-flex px-2 py-0.5 rounded text-xs font-medium ${
                          c.leadTier === 'Hot'  ? 'bg-red-100 text-red-700'    :
                          c.leadTier === 'Warm' ? 'bg-orange-100 text-orange-700' :
                          'bg-blue-100 text-blue-600'
                        }`}>
                          {c.leadTier}
                        </span>
                      ) : (
                        <div className="flex flex-wrap gap-1">
                          {(c.disqualifyReasons || []).map(r => (
                            <span key={r} className={`inline-flex px-1.5 py-0.5 rounded text-xs font-medium ${REASON_COLORS[r] || 'bg-gray-100 text-gray-500'}`}>
                              {REASON_LABELS[r] || r}
                            </span>
                          ))}
                        </div>
                      )}
                    </td>

                    {/* Changed indicator */}
                    <td className="px-4 py-3 whitespace-nowrap text-xs">
                      {c.changeCount > 0 ? (
                        <div>
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-100 text-amber-700 font-medium">
                            <AlertCircle size={11} />
                            {c.changeCount}×
                          </span>
                          {c.lastChangedAt && (
                            <div className="text-gray-400 mt-0.5">
                              {new Date(c.lastChangedAt).toLocaleDateString()}
                            </div>
                          )}
                        </div>
                      ) : (
                        <span className="text-gray-400">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Pagination */}
        {pages > 1 && (
          <div className="flex items-center justify-center gap-2">
            <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage(p => p - 1)}>Previous</Button>
            <span className="text-sm text-gray-600">Page {page} of {pages}</span>
            <Button variant="outline" size="sm" disabled={page >= pages} onClick={() => setPage(p => p + 1)}>Next</Button>
          </div>
        )}
      </main>
    </div>
  )
}
