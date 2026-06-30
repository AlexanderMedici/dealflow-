import { useState, useEffect, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import Nav from '@/components/Nav'
import { Search, RefreshCw, Download, Send, CheckCircle, FileDown, Zap } from 'lucide-react'

const API = '/api'

const TIER_COLORS = {
  Hot:  'bg-red-100 text-red-700',
  Warm: 'bg-orange-100 text-orange-700',
  Cold: 'bg-blue-100 text-blue-600',
}

export default function Dashboard() {
  const navigate = useNavigate()
  const [carriers, setCarriers] = useState([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [pages, setPages] = useState(1)
  const [search, setSearch] = useState('')
  const [state, setState] = useState('')
  const [days, setDays] = useState('7')
  const [dateField, setDateField] = useState('addDate')
  const [loading, setLoading] = useState(false)
  const [polling, setPolling] = useState(false)
  const [error, setError] = useState(null)
  const [pipedriveStatus, setPipedriveStatus] = useState(null)
  const [pushing,   setPushing]   = useState({})
  const [enriching, setEnriching] = useState(false)

  const fetchCarriers = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const params = new URLSearchParams({ page, limit: 50, search, state, days, dateField })
      const res = await fetch(`${API}/carriers?${params}`)
      const data = await res.json()
      setCarriers(data.carriers || [])
      setTotal(data.total || 0)
      setPages(data.pages || 1)
    } catch {
      setError('Failed to load carriers. Is the backend running?')
    } finally {
      setLoading(false)
    }
  }, [page, search, state, days, dateField])

  useEffect(() => { fetchCarriers() }, [fetchCarriers])

  useEffect(() => {
    fetch(`${API}/pipedrive/status`)
      .then(r => r.json())
      .then(setPipedriveStatus)
      .catch(() => {})
  }, [])

  async function triggerPoll() {
    setPolling(true)
    try {
      const res = await fetch(`${API}/carriers/poll`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ hours: Number(days) * 24 }),
      })
      const data = await res.json()
      alert(data.message)
      fetchCarriers()
    } catch {
      alert('Poll failed')
    } finally {
      setPolling(false)
    }
  }

  async function pushToPipedrive(dotNumber) {
    setPushing(p => ({ ...p, [dotNumber]: true }))
    try {
      const res = await fetch(`${API}/pipedrive/push/${dotNumber}`, { method: 'POST' })
      const data = await res.json()
      if (data.skipped && data.reason === 'no_api_key') {
        alert('Pipedrive API key not set yet. Add PIPEDRIVE_API_KEY to .env')
      } else if (data.success) {
        fetchCarriers()
      } else {
        alert(data.error || 'Push failed')
      }
    } catch {
      alert('Push failed')
    } finally {
      setPushing(p => ({ ...p, [dotNumber]: false }))
    }
  }

  async function pushAllToPipedrive() {
    try {
      const res = await fetch(`${API}/pipedrive/push`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ limit: 100 }),
      })
      const data = await res.json()
      alert(data.message || `Pushed ${data.pushed || 0} leads`)
      fetchCarriers()
    } catch {
      alert('Push all failed')
    }
  }

  async function enrichAll() {
    setEnriching(true)
    try {
      const res  = await fetch(`${API}/carriers/enrich/batch`, { method: 'POST' })
      const data = await res.json()
      alert(data.message)
      fetchCarriers()
    } catch {
      alert('Enrich failed')
    } finally {
      setEnriching(false)
    }
  }

  function downloadCSV() {
    window.open(`${API}/carriers/export/csv?days=${days}&state=${state}&search=${search}&dateField=${dateField}`, '_blank')
  }

  function downloadPDF() {
    window.open(`${API}/carriers/report/pdf?days=${days}`, '_blank')
  }

  const unsentCount = carriers.filter(c => !c.sentToPipedrive).length

  return (
    <div className="min-h-screen bg-gray-50">
      <Nav />
      <header className="bg-white border-b border-gray-200 px-6 py-4">
        <div className="max-w-7xl mx-auto flex items-center gap-3">
          <div>
            <h1 className="text-xl font-bold text-gray-900">Qualified Leads</h1>
            <p className="text-sm text-gray-500">FMCSA new carrier registrations — active, for-hire, 10+ digit phone</p>
          </div>
          <div className="ml-auto flex items-center gap-3">
            {pipedriveStatus && (
              <div className={`flex items-center gap-1.5 text-xs font-medium px-3 py-1.5 rounded-full ${
                pipedriveStatus.enabled ? 'bg-green-100 text-green-700' : 'bg-yellow-100 text-yellow-700'
              }`}>
                <div className={`w-1.5 h-1.5 rounded-full ${pipedriveStatus.enabled ? 'bg-green-500' : 'bg-yellow-500'}`} />
                {pipedriveStatus.enabled ? 'Pipedrive Connected' : 'Pipedrive Not Connected'}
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
                onChange={e => { setSearch(e.target.value); setPage(1) }}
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
              onChange={e => { setState(e.target.value); setPage(1) }}
              placeholder="e.g. TX"
              maxLength={2}
              className="w-20 px-3 py-2 text-sm border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 uppercase"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">Days back</label>
            <select
              value={days}
              onChange={e => { setDays(e.target.value); setPage(1) }}
              className="px-3 py-2 text-sm border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              <option value="1">1 day</option>
              <option value="3">3 days</option>
              <option value="7">7 days</option>
              <option value="30">30 days</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">Date type</label>
            <select
              value={dateField}
              onChange={e => { setDateField(e.target.value); setPage(1) }}
              className="px-3 py-2 text-sm border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
              title="FMCSA Registration uses their self-reported add date, which lags real time by 1-3 days. Date Discovered uses when we first saved the record."
            >
              <option value="addDate">FMCSA Registration</option>
              <option value="createdAt">Date Discovered</option>
            </select>
          </div>

          <div className="flex gap-2 flex-wrap">
            <Button onClick={triggerPoll} disabled={polling} variant="outline" size="sm">
              <RefreshCw size={14} className={polling ? 'animate-spin' : ''} />
              {polling ? 'Polling...' : 'Poll Now'}
            </Button>
            <Button onClick={enrichAll} disabled={enriching} variant="outline" size="sm" title="Refresh carrier data from FMCSA live database (requires FMCSA_WEB_KEY)">
              <Zap size={14} className={enriching ? 'animate-pulse' : ''} />
              {enriching ? 'Enriching...' : 'Enrich All'}
            </Button>
            <Button onClick={pushAllToPipedrive} variant="outline" size="sm">
              <Send size={14} />
              Push All ({unsentCount})
            </Button>
            <Button onClick={downloadCSV} variant="outline" size="sm">
              <FileDown size={14} />
              CSV
            </Button>
            <Button onClick={downloadPDF} variant="outline" size="sm">
              <Download size={14} />
              PDF
            </Button>
          </div>
        </div>

        {/* Stats */}
        <div className="text-sm text-gray-600">
          {loading ? 'Loading...' : `${total.toLocaleString()} carrier${total !== 1 ? 's' : ''} found`}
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
                  {['DOT #', 'Company', 'Location', 'Phone', 'Trucks', 'Tier', dateField === 'createdAt' ? 'Discovered' : 'Registered', 'Pipedrive', ''].map(h => (
                    <th key={h} className="text-left px-4 py-3 text-xs font-semibold text-gray-600 uppercase tracking-wider">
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
                  <tr><td colSpan={9} className="text-center py-12 text-gray-400">
                    No carriers found. Click "Poll Now" to fetch data from FMCSA.
                  </td></tr>
                )}
                {carriers.map(c => (
                  <tr
                    key={c.dotNumber}
                    className="hover:bg-blue-50 transition-colors cursor-pointer"
                    onClick={() => navigate(`/carrier/${c.dotNumber}`)}
                  >
                    <td className="px-4 py-3 font-mono font-medium text-blue-600">{c.dotNumber}</td>
                    <td className="px-4 py-3">
                      <div className="font-medium text-gray-900">{c.legalName || '—'}</div>
                      {c.dbaName && <div className="text-xs text-gray-500">DBA: {c.dbaName}</div>}
                    </td>
                    <td className="px-4 py-3 text-gray-600">
                      {c.address ? [c.address.city, c.address.state].filter(Boolean).join(', ') || '—' : '—'}
                    </td>
                    <td className="px-4 py-3 text-gray-600">{c.phone || '—'}</td>
                    <td className="px-4 py-3 text-gray-700 font-medium">{c.powerUnits ?? '—'}</td>
                    <td className="px-4 py-3">
                      <span className={`inline-flex px-2 py-0.5 rounded text-xs font-medium ${TIER_COLORS[c.leadTier] || 'bg-gray-100 text-gray-600'}`}>
                        {c.leadTier || 'Unscored'}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-gray-600">
                      {c[dateField] ? new Date(c[dateField]).toLocaleDateString() : '—'}
                    </td>
                    <td className="px-4 py-3">
                      {c.sentToPipedrive
                        ? <span className="flex items-center gap-1 text-xs text-green-600 font-medium"><CheckCircle size={13} /> Sent</span>
                        : <span className="text-xs text-gray-400">Not sent</span>
                      }
                    </td>
                    <td className="px-4 py-3" onClick={e => e.stopPropagation()}>
                      {!c.sentToPipedrive && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={pushing[c.dotNumber]}
                          onClick={() => pushToPipedrive(c.dotNumber)}
                        >
                          <Send size={12} />
                          {pushing[c.dotNumber] ? '...' : 'Push'}
                        </Button>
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
