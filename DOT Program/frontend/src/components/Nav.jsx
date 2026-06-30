import { Link, useLocation } from 'react-router-dom'
import { Truck, Eye } from 'lucide-react'

export default function Nav() {
  const { pathname } = useLocation()

  return (
    <nav className="bg-white border-b border-gray-200">
      <div className="max-w-7xl mx-auto px-6 flex items-center gap-2 h-14">
        <div className="flex items-center gap-2 font-bold text-gray-900 mr-4">
          <Truck size={20} className="text-blue-600" />
          DOT Tracker
        </div>

        <Link
          to="/"
          className={`flex items-center gap-1.5 text-sm font-medium px-3 py-1.5 rounded-md transition-colors ${
            pathname === '/'
              ? 'bg-blue-50 text-blue-700'
              : 'text-gray-600 hover:bg-gray-100 hover:text-gray-900'
          }`}
        >
          Qualified Leads
        </Link>

        <Link
          to="/raw-leads"
          className={`flex items-center gap-1.5 text-sm font-medium px-3 py-1.5 rounded-md transition-colors ${
            pathname === '/raw-leads'
              ? 'bg-blue-50 text-blue-700'
              : 'text-gray-600 hover:bg-gray-100 hover:text-gray-900'
          }`}
        >
          <Eye size={14} />
          Raw Monitor
        </Link>
      </div>
    </nav>
  )
}
