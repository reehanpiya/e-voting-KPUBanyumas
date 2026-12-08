import { Link, useLocation } from 'react-router-dom'

export default function Navbar() {
  const location = useLocation()
  const isRegActive = location.pathname === '/registrasi'

  return (
    <header className="nav">
      <div className="container nav-inner">
        <Link className="brand" to="/" aria-label="KPU Kabupaten Banyumas - Beranda">
          <img className="brand-logo" src="/logo-kpu-banyumas.png" alt="Logo KPU Kabupaten Banyumas" width="44" height="44" />
          <span>KPU Kabupaten Banyumas<small>E-VOTING OSIS</small></span>
        </Link>

        <nav aria-label="Navigasi utama">
          <ul className="nav-links">
            <li>
              <Link
                to="/registrasi"
                className={`nav-pill${isRegActive ? ' active' : ''}`}
                aria-current={isRegActive ? 'page' : undefined}
              >
                <i className="fa-solid fa-school" aria-hidden="true"></i>
                <span>Registrasi Sekolah</span>
              </Link>
            </li>
          </ul>
        </nav>
      </div>
    </header>
  )
}
