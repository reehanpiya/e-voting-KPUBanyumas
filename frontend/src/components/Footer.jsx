import { Link } from 'react-router-dom'

const CURRENT_YEAR = new Date().getFullYear()

export default function Footer() {
  return (
    <footer className="footer">
      <div className="container">
        <div className="footer-grid">
          <div>
            <div className="brand" style={{ marginBottom: '12px' }}>
              <img className="brand-logo" src="/logo-kpu-banyumas.png" alt="Logo KPU Kabupaten Banyumas" width="44" height="44" />
              <span>KPU Kabupaten Banyumas<small>E-VOTING OSIS</small></span>
            </div>
            <p>Platform pemilihan Ketua dan Wakil Ketua OSIS secara digital yang jujur, transparan, dan menjaga kerahasiaan pilihan.</p>
          </div>
          <div>
            <h4>Portal</h4>
            <ul>
              <li><Link to="/registrasi">Registrasi Sekolah</Link></li>
              <li><Link to="/admin">Dashboard Petugas</Link></li>
            </ul>
          </div>
          <div>
            <h4>Informasi</h4>
            <ul>
              <li><i className="fa-solid fa-location-dot" aria-hidden="true"></i><span>Jl. H.M. Bachroen, Berkoh, Kecamatan Purwokerto Selatan, Kabupaten Banyumas, Jawa Tengah 53146</span></li>
              <li><i className="fa-solid fa-envelope" aria-hidden="true"></i><a href="mailto:kpubanyumas@gmail.com">kpubanyumas@gmail.com</a></li>
              <li><i className="fa-solid fa-phone" aria-hidden="true"></i><a href="tel:0895353323000">0895-3533-23000</a></li>
              <li><i className="fa-regular fa-clock" aria-hidden="true"></i><span>Layanan KPU: Senin–Jumat, 08.00–16.00 WIB</span></li>
            </ul>
          </div>
        </div>
        <div className="footer-bottom">
          <span>&copy; {CURRENT_YEAR} KPU Kabupaten Banyumas.</span>
          <span>Platform E-Voting OSIS terintegrasi server KPU Kabupaten Banyumas.</span>
        </div>
      </div>
    </footer>
  )
}
