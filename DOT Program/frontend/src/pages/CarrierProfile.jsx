import { useState, useEffect } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { ArrowLeft, Truck, MapPin, Phone, Package, Users, Route, FileText } from 'lucide-react'
import { Button } from '@/components/ui/button'
import Nav from '@/components/Nav'

const API = '/api'

function Section({ icon: Icon, title, children }) {
  return (
    <div className="bg-white rounded-lg border border-gray-200 overflow-hidden">
      <div className="flex items-center gap-2 px-5 py-3 border-b border-gray-100 bg-gray-50">
        <Icon size={16} className="text-blue-600" />
        <h2 className="text-sm font-semibold text-gray-700 uppercase tracking-wider">{title}</h2>
      </div>
      <div className="p-5">{children}</div>
    </div>
  )
}

function Field({ label, value }) {
  if (!value && value !== 0 && value !== false) return null
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-xs text-gray-500 font-medium">{label}</span>
      <span className="text-sm text-gray-900">{String(value)}</span>
    </div>
  )
}

function Badge({ value, green }) {
  if (!value) return <span className="text-sm text-gray-400">—</span>
  return (
    <span className={`inline-flex px-2 py-0.5 rounded text-xs font-medium ${
      green ? 'bg-green-100 text-green-700' : 'bg-gray-100 text-gray-600'
    }`}>
      {value}
    </span>
  )
}

const STATUS = { A: 'Active', I: 'Inactive', X: 'Revoked' }
const CARRIER_OP = { A: 'Authorized For Hire', B: 'Exempt For Hire', C: 'Private (Property)', D: 'Private (Passenger)', E: 'Migrant', F: 'US Mail', G: 'Federal Government', H: 'State Government', I: 'Local Government', J: 'Indian Tribe', K: 'Other' }

export default function CarrierProfile() {
  const { dotNumber } = useParams()
  const navigate = useNavigate()
  const [carrier, setCarrier] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)

  useEffect(() => {
    fetch(`${API}/carriers/${dotNumber}`)
      .then(r => r.json())
      .then(data => {
        if (data.error) throw new Error(data.error)
        setCarrier(data)
      })
      .catch(e => setError(e.message))
      .finally(() => setLoading(false))
  }, [dotNumber])

  if (loading) return (
    <div className="min-h-screen bg-gray-50 flex items-center justify-center">
      <p className="text-gray-500">Loading carrier profile...</p>
    </div>
  )

  if (error) return (
    <div className="min-h-screen bg-gray-50 flex items-center justify-center">
      <p className="text-red-500">{error}</p>
    </div>
  )

  const addr = carrier.address
  const mail = carrier.mailingAddress
  const fullAddr = addr ? [addr.street, addr.city, addr.state, addr.zip, addr.country].filter(Boolean).join(', ') : '—'
  const fullMail = mail ? [mail.street, mail.city, mail.state, mail.zip, mail.country].filter(Boolean).join(', ') : '—'

  return (
    <div className="min-h-screen bg-gray-50">
      <Nav />
      {/* Header */}
      <header className="bg-white border-b border-gray-200 px-6 py-4">
        <div className="max-w-5xl mx-auto flex items-center gap-4">
          <Button variant="ghost" size="sm" onClick={() => navigate(-1)}>
            <ArrowLeft size={16} />
            Back
          </Button>
          <div className="flex items-center gap-3">
            <Truck className="text-blue-600" size={24} />
            <div>
              <h1 className="text-lg font-bold text-gray-900">{carrier.legalName || 'Unknown Carrier'}</h1>
              <p className="text-sm text-gray-500">DOT# {carrier.dotNumber}</p>
            </div>
          </div>
          <div className="ml-auto">
            <Badge value={STATUS[carrier.statusCode] || carrier.statusCode} green={carrier.statusCode === 'A'} />
          </div>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-6 py-6 grid grid-cols-1 md:grid-cols-2 gap-5">

        {/* Identity */}
        <Section icon={FileText} title="Identity">
          <div className="grid grid-cols-2 gap-4">
            <Field label="DOT Number" value={carrier.dotNumber} />
            <Field label="Legal Name" value={carrier.legalName} />
            <Field label="DBA Name" value={carrier.dbaName} />
            <Field label="Status" value={STATUS[carrier.statusCode] || carrier.statusCode} />
            <Field label="Classification" value={carrier.classdef} />
            <Field label="Carrier Operation" value={CARRIER_OP[carrier.carrierOperation] || carrier.carrierOperation} />
            <Field label="Registered" value={carrier.addDate ? new Date(carrier.addDate).toLocaleDateString() : null} />
            <Field label="D&B Number" value={carrier.dunBradstreetNo !== '0' ? carrier.dunBradstreetNo : null} />
          </div>
        </Section>

        {/* Contact */}
        <Section icon={Phone} title="Contact">
          <div className="grid grid-cols-1 gap-4">
            <Field label="Phone" value={carrier.phone} />
            <Field label="Email" value={carrier.email} />
          </div>
        </Section>

        {/* Physical Address */}
        <Section icon={MapPin} title="Physical Address">
          <div className="grid grid-cols-2 gap-4">
            <div className="col-span-2">
              <Field label="Full Address" value={fullAddr} />
            </div>
            <Field label="City" value={addr?.city} />
            <Field label="State" value={addr?.state} />
            <Field label="ZIP" value={addr?.zip} />
            <Field label="County" value={addr?.county} />
            <Field label="Country" value={addr?.country} />
          </div>
        </Section>

        {/* Mailing Address */}
        <Section icon={MapPin} title="Mailing Address">
          <div className="grid grid-cols-2 gap-4">
            <div className="col-span-2">
              <Field label="Full Address" value={fullMail} />
            </div>
            <Field label="City" value={mail?.city} />
            <Field label="State" value={mail?.state} />
            <Field label="ZIP" value={mail?.zip} />
            <Field label="Country" value={mail?.country} />
          </div>
        </Section>

        {/* Fleet */}
        <Section icon={Truck} title="Fleet">
          <div className="grid grid-cols-3 gap-4">
            <div className="text-center p-3 bg-blue-50 rounded-lg">
              <div className="text-2xl font-bold text-blue-700">{carrier.powerUnits ?? '—'}</div>
              <div className="text-xs text-gray-500 mt-1">Power Units</div>
            </div>
            <div className="text-center p-3 bg-blue-50 rounded-lg">
              <div className="text-2xl font-bold text-blue-700">{carrier.truckUnits ?? '—'}</div>
              <div className="text-xs text-gray-500 mt-1">Trucks</div>
            </div>
            <div className="text-center p-3 bg-blue-50 rounded-lg">
              <div className="text-2xl font-bold text-blue-700">{carrier.busUnits ?? '—'}</div>
              <div className="text-xs text-gray-500 mt-1">Buses</div>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-4 mt-4">
            <Field label="Owns Tractors" value={carrier.ownsTractors ? 'Yes' : 'No'} />
            <Field label="Owns Trailers" value={carrier.ownsTrailers ? 'Yes' : 'No'} />
            <Field label="Fleet Size" value={carrier.fleetsize} />
            <Field label="Hazmat" value={carrier.hmIndicator === 'Y' ? 'Yes' : 'No'} />
          </div>
        </Section>

        {/* Drivers */}
        <Section icon={Users} title="Drivers">
          <div className="grid grid-cols-3 gap-4">
            <div className="text-center p-3 bg-green-50 rounded-lg">
              <div className="text-2xl font-bold text-green-700">{carrier.totalDrivers ?? '—'}</div>
              <div className="text-xs text-gray-500 mt-1">Total Drivers</div>
            </div>
            <div className="text-center p-3 bg-green-50 rounded-lg">
              <div className="text-2xl font-bold text-green-700">{carrier.totalCdlDrivers ?? '—'}</div>
              <div className="text-xs text-gray-500 mt-1">CDL Drivers</div>
            </div>
            <div className="text-center p-3 bg-green-50 rounded-lg">
              <div className="text-2xl font-bold text-green-700">{carrier.totalIntrastateDrivers ?? '—'}</div>
              <div className="text-xs text-gray-500 mt-1">Intrastate</div>
            </div>
          </div>
        </Section>

        {/* Operating Radius */}
        <Section icon={Route} title="Operating Radius">
          <div className="grid grid-cols-2 gap-4">
            <Field label="Interstate Beyond 100mi" value={carrier.interstateBeyond100} />
            <Field label="Interstate Within 100mi" value={carrier.interstateWithin100} />
            <Field label="Intrastate Beyond 100mi" value={carrier.intrastateBeyond100} />
            <Field label="Intrastate Within 100mi" value={carrier.intrastateWithin100} />
          </div>
        </Section>

        {/* Mileage */}
        <Section icon={Package} title="Mileage (MCS-150)">
          <div className="grid grid-cols-2 gap-4">
            <Field label="Reported Mileage" value={carrier.mcs150Mileage?.toLocaleString()} />
            <Field label="Mileage Year" value={carrier.mcs150MileageYear} />
          </div>
        </Section>

      </main>
    </div>
  )
}
