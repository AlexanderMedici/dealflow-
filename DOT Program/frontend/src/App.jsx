import { BrowserRouter, Routes, Route } from 'react-router-dom'
import Dashboard from './pages/Dashboard'
import CarrierProfile from './pages/CarrierProfile'
import RawLeads from './pages/RawLeads'

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<Dashboard />} />
        <Route path="/carrier/:dotNumber" element={<CarrierProfile />} />
        <Route path="/raw-leads" element={<RawLeads />} />
      </Routes>
    </BrowserRouter>
  )
}
