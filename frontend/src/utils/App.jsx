import { Navigate, Route, Routes } from 'react-router-dom'
import { ToastProvider } from '../components/Toast'
import Beranda from '../pages/Beranda'
import Kandidat from '../pages/Kandidat'
import CekDpt from '../pages/CekDpt'
import Registrasi from '../pages/Registrasi'
import BilikSuara from '../pages/BilikSuara'
import Admin from '../pages/AdminApi'

function NotFoundPage() {
  return (
    <main style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: '100vh' }}>
      <div style={{ textAlign: 'center' }}>
        <h1 style={{ fontSize: '2rem', color: 'var(--navy)' }}>Halaman tidak ditemukan</h1>
        <a href="/" style={{ color: 'var(--primary)', fontWeight: '600', marginTop: '12px', display: 'block' }}>← Kembali ke Beranda</a>
      </div>
    </main>
  )
}

export default function App() {
  return (
    <ToastProvider>
      <Routes>
        <Route path="/" element={<Beranda />} />
        <Route path="/kandidat" element={<Kandidat />} />
        <Route path="/jadwal" element={<Navigate to="/#informasi" replace />} />
        <Route path="/cek-dpt" element={<CekDpt />} />
        <Route path="/registrasi" element={<Registrasi />} />
        <Route path="/verifikasi" element={<Navigate to="/cek-dpt" replace />} />
        <Route path="/booth" element={<BilikSuara />} />
        <Route path="/bilik-suara" element={<Navigate to="/booth" replace />} />
        <Route path="/admin" element={<Admin />} />
        <Route path="*" element={<NotFoundPage />} />
      </Routes>
    </ToastProvider>
  )
}
