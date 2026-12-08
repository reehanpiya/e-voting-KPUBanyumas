import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { QRCodeSVG } from 'qrcode.react'
import { ADMIN_TOKEN_KEY, adminApi } from '../services/api'
import { STORAGE_KEYS, writeSession } from '../store/store'

const SCHOOL_VIEWS = [
  ['overview', 'Ringkasan', 'fa-gauge-high'],
  ['status', 'Status Pemilihan', 'fa-sliders'],
  ['voters', 'Daftar Pemilih', 'fa-id-card'],
  ['candidates', 'Kandidat', 'fa-users'],
  ['schedule', 'Jadwal', 'fa-calendar-days'],
  ['results', 'Rekapitulasi', 'fa-chart-simple'],
]
const SUPER_VIEWS = [
  ['overview', 'Monitoring', 'fa-gauge-high'],
  ['registrations', 'Pendaftaran Sekolah', 'fa-school'],
  ['cleanup', 'Pembersihan Data', 'fa-broom'],
]
const STATUS_OPTIONS = ['SETUP', 'ACTIVE', 'CLOSED', 'FINALIZED', 'PUBLISHED']

const STATUS_GUIDE = [
  { status: 'SETUP', icon: 'fa-screwdriver-wrench', label: 'Persiapan', desc: 'Panitia mengimpor DPT dan mendaftarkan kandidat. Kunci DPT dan Kandidat sebelum lanjut ke tahap berikutnya.' },
  { status: 'ACTIVE', icon: 'fa-bolt', label: 'Pemungutan Berlangsung', desc: 'Bilik suara KIOSK aktif. Siswa memindai QR Code dan memberikan suara.' },
  { status: 'CLOSED', icon: 'fa-lock', label: 'Pemungutan Selesai', desc: 'Waktu pemungutan habis. Tidak ada suara baru yang diterima.' },
  { status: 'FINALIZED', icon: 'fa-clipboard-check', label: 'Hasil Dikunci', desc: 'Rekapitulasi suara selesai dan diverifikasi. Siap untuk dipublikasikan ke halaman publik.' },
  { status: 'PUBLISHED', icon: 'fa-bullhorn', label: 'Hasil Diumumkan', desc: 'Hasil resmi telah dipublikasikan. Unduh laporan CSV dan PDF untuk arsip panitia.' },
]

function isPrimary(user) {
  const value = user?.is_primary
  return value === true || value === 1 || value === '1' || (typeof value === 'string' && ['t', 'true'].includes(value.toLowerCase()))
}

function ErrorNotice({ children }) {
  return children ? <div className="alert alert-danger" role="alert" style={{ whiteSpace: 'pre-line' }}>{children}</div> : null
}

function formatApiError(error, fallback) {
  const payload = error.response?.data
  const details = payload?.errors?.details
  if (Array.isArray(details) && details.length) {
    const rows = details.slice(0, 8).map((item) => {
      const messages = item.errors || [item.error || 'Data tidak valid.']
      return `Baris ${item.row}${item.nisn ? ` (NISN ${item.nisn})` : ''}: ${messages.join(' ')}`
    })
    const remaining = details.length > rows.length ? `\nDan ${details.length - rows.length} baris lainnya.` : ''
    return [payload.message, payload.errors.summary, ...rows, remaining].filter(Boolean).join('\n')
  }
  return payload?.message || error.message || fallback
}

async function readableApiError(error, fallback) {
  const payload = error.response?.data
  if (payload instanceof Blob) {
    try {
      const parsed = JSON.parse(await payload.text())
      return parsed?.message || fallback
    } catch { return fallback }
  }
  return formatApiError(error, fallback)
}

function Notice({ children }) {
  return children ? <div className="alert alert-info" role="status">{children}</div> : null
}

function LoginScreen({ onLogin }) {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function submit(event) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try { await onLogin(username.trim(), password) }
    catch (err) { setError(err.response?.data?.message || err.message || 'Login gagal.') }
    finally { setBusy(false) }
  }
  return (
    <div className="login-wrap"><div className="login-card glass">
      <div className="login-brand"><img src="/logo-kpu-banyumas.png" alt="Logo KPU" width="52" height="52" /><div><strong>KPU Kabupaten Banyumas</strong><small>DASHBOARD PETUGAS</small></div></div>
      <h1>Masuk Petugas</h1><p>Gunakan akun admin yang diterbitkan backend.</p>
      <ErrorNotice>{error}</ErrorNotice>
      <form onSubmit={submit}>
        <div className="field"><label htmlFor="api-admin-username">Nama pengguna</label><div className="input-wrap"><i className="fa-solid fa-user"></i><input id="api-admin-username" autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} required /></div></div>
        <div className="field"><label htmlFor="api-admin-password">Kata sandi</label><div className="input-wrap"><i className="fa-solid fa-key"></i><input id="api-admin-password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required /></div></div>
        <button className="btn btn-primary btn-block" disabled={busy}>{busy ? 'Memeriksa akun...' : 'Masuk ke Dashboard'}</button>
      </form>
      <Link className="login-back" to="/">Kembali ke portal pemilih</Link>
    </div></div>
  )
}

function DataTable({ headers, children }) {
  return <div className="tbl-wrap"><table className="tbl"><thead><tr>{headers.map((header) => <th key={header}>{header}</th>)}</tr></thead><tbody>{children}</tbody></table></div>
}

export default function AdminApi() {
  const [user, setUser] = useState(null)
  const [sessionReady, setSessionReady] = useState(false)
  const [view, setView] = useState('overview')
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [data, setData] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [loadedAt, setLoadedAt] = useState(null)
  const [voterSearch, setVoterSearch] = useState('')
  const [voterSearchBy, setVoterSearchBy] = useState('all')
  const [voterPage, setVoterPage] = useState(1)
  const [csvFile, setCsvFile] = useState(null)
  const [candidateForm, setCandidateForm] = useState(null)
  const [candidateEditorOpen, setCandidateEditorOpen] = useState(false)
  const [scheduleForm, setScheduleForm] = useState({ start_time: '', end_time: '' })
  const [nextStatus, setNextStatus] = useState('')
  const [cleanupCode, setCleanupCode] = useState('')

  const role = user?.role
  const primary = isPrimary(user)
  const views = useMemo(() => role === 'super_admin' ? SUPER_VIEWS : SCHOOL_VIEWS, [role])

  const load = useCallback(async () => {
    if (!user) return
    setBusy(true)
    setError('')
    try {
      let next
      if (role === 'super_admin') {
        const [progress, registrations] = await Promise.all([
          adminApi.progress(),
          adminApi.registrations(),
        ])
        next = {
          ...progress,
          ...registrations,
          pending_registrations: registrations.total ?? registrations.registrations?.length ?? 0,
        }
      } else {
        if (view === 'voters') next = await adminApi.voters({ page: voterPage, per_page: 50, search: voterSearch || undefined, search_by: voterSearch ? voterSearchBy : undefined })
        else if (view === 'candidates') next = await adminApi.candidates()
        else if (view === 'schedule') next = await adminApi.schedule()
        else if (view === 'results') next = await adminApi.results()
        else next = await adminApi.schoolStatus()
      }
      setData(next)
      setLoadedAt(new Date())
      if (view === 'schedule') {
        setScheduleForm({ start_time: toDatetimeLocal(next.start_time), end_time: toDatetimeLocal(next.end_time) })
      }
      if (view === 'status') setNextStatus(next.status || '')
    } catch (err) {
      setError(err.response?.data?.message || err.message || 'Data dashboard gagal dimuat.')
      setData(null)
    } finally { setBusy(false) }
  }, [user, role, view, voterSearch, voterSearchBy, voterPage])

  useEffect(() => {
    const token = sessionStorage.getItem(ADMIN_TOKEN_KEY)
    if (!token) { setSessionReady(true); return }
    adminApi.me().then((response) => {
      setUser(response.user)
      writeSession(STORAGE_KEYS.ADMIN_SESSION, {
        username: response.user.username,
        role: response.user.role,
        isPrimary: isPrimary(response.user),
        name: response.user.name,
        roleLabel: response.user.role === 'super_admin' ? 'Super Admin (KPU)' : 'Admin Sekolah',
      })
    }).catch(() => {
      sessionStorage.removeItem(ADMIN_TOKEN_KEY)
      sessionStorage.removeItem(STORAGE_KEYS.ADMIN_SESSION)
    }).finally(() => setSessionReady(true))
  }, [])

  useEffect(() => { load() }, [load])

  useEffect(() => {
    if (role !== 'super_admin' || view !== 'overview') return undefined
    const timer = window.setInterval(load, 30_000)
    return () => window.clearInterval(timer)
  }, [role, view, load])

  useEffect(() => { setVoterPage(1) }, [voterSearch, voterSearchBy])

  async function login(username, password) {
    const response = await adminApi.login({ username, password })
    if (response?.user?.role === 'booth') {
      throw new Error('Akun KIOSK hanya dapat digunakan pada halaman Bilik Suara (/booth).')
    }
    sessionStorage.setItem(ADMIN_TOKEN_KEY, response.token)
    setUser(response.user)
    writeSession(STORAGE_KEYS.ADMIN_SESSION, {
      username: response.user.username,
      role: response.user.role,
      isPrimary: isPrimary(response.user),
      name: response.user.name,
      roleLabel: response.user.role === 'super_admin' ? 'Super Admin (KPU)' : 'Admin Sekolah',
    })
    setView('overview')
  }

  async function logout() {
    try { await adminApi.logout() } catch { /* Clear local session even if API is unreachable. */ }
    sessionStorage.removeItem(ADMIN_TOKEN_KEY)
    sessionStorage.removeItem(STORAGE_KEYS.ADMIN_SESSION)
    setUser(null)
    setData(null)
  }

  async function perform(action, successMessage) {
    setBusy(true)
    setError('')
    setNotice('')
    try { await action(); setNotice(successMessage); await load() }
    catch (err) { setError(await readableApiError(err, 'Aksi gagal diproses.')) }
    finally { setBusy(false) }
  }

  if (!sessionReady) return <div className="login-wrap"><div className="spinner" aria-label="Memulihkan sesi" /></div>
  if (!user) return <LoginScreen onLogin={login} />

  const title = views.find(([id]) => id === view)?.[1] || 'Dashboard'
  return (
    <div className="adm">
      <div className={`scrim${sidebarOpen ? ' show' : ''}`} onClick={() => setSidebarOpen(false)} aria-hidden="true" />
      <aside className={`side${sidebarOpen ? ' open' : ''}`}>
        <Link className="brand" to="/"><img className="brand-logo" src="/logo-kpu-banyumas.png" alt="Logo KPU" width="44" height="44" /><span>KPU Banyumas<small>{role === 'super_admin' ? 'SUPER ADMIN KPU' : primary ? 'ADMIN UTAMA' : 'ADMIN PENDUKUNG'}</small></span></Link>
        <nav className="side-nav" aria-label="Navigasi dashboard">
          <div className="side-label">Menu Dashboard</div>
          {views.map(([id, label, icon]) => <a href="#" key={id} className={view === id ? 'active' : ''} onClick={(event) => { event.preventDefault(); setView(id); setNotice(''); setSidebarOpen(false) }}><i className={`fa-solid ${icon}`}></i>{label}</a>)}
        </nav>
        <div className="side-foot">
          <button type="button" onClick={logout}><i className="fa-solid fa-right-from-bracket"></i>Keluar</button>
        </div>
      </aside>
      <div className="content">
        <header className="topbar"><button className="menu-btn" type="button" aria-label={sidebarOpen ? 'Tutup navigasi' : 'Buka navigasi'} aria-expanded={sidebarOpen} onClick={() => setSidebarOpen((open) => !open)}><i className={`fa-solid ${sidebarOpen ? 'fa-xmark' : 'fa-bars'}`} /></button><h1>{title}</h1><div className="who"><div className="txt"><strong>{user.name}</strong><span className="badge tone-info">{role === 'super_admin' ? 'Super Admin KPU' : primary ? 'Admin Utama Sekolah' : 'Admin Pendukung Sekolah'}</span></div><div className="avatar">{String(user.name || 'A').slice(0, 1)}</div></div></header>
        <main className="view">
          <ErrorNotice>{error}</ErrorNotice><Notice>{notice}</Notice>
          {busy && <p role="status">Memuat atau menyimpan data...</p>}
          {role === 'super_admin' && <SuperAdminView view={view} data={data} busy={busy} primary={primary} cleanupCode={cleanupCode} setCleanupCode={setCleanupCode} perform={perform} reload={load} loadedAt={loadedAt} />}
          {role === 'admin_sekolah' && <SchoolAdminView view={view} data={data} busy={busy} primary={primary} voterSearch={voterSearch} setVoterSearch={setVoterSearch} voterSearchBy={voterSearchBy} setVoterSearchBy={setVoterSearchBy} voterPage={voterPage} setVoterPage={setVoterPage} csvFile={csvFile} setCsvFile={setCsvFile} candidateForm={candidateForm} setCandidateForm={setCandidateForm} candidateEditorOpen={candidateEditorOpen} setCandidateEditorOpen={setCandidateEditorOpen} scheduleForm={scheduleForm} setScheduleForm={setScheduleForm} nextStatus={nextStatus} setNextStatus={setNextStatus} perform={perform} reload={load} />}
        </main>
      </div>
    </div>
  )
}

function IssuedAccountsPanel({ accounts, title, schoolName }) {
  const [copied, setCopied] = useState(false)
  const [pdfBusy, setPdfBusy] = useState(false)
  if (!accounts?.length) return null
  const panitia = accounts.filter((a) => a.role === 'admin_sekolah')
  const kiosks = accounts.filter((a) => a.role === 'booth')

  function roleText(a) {
    if (a.role === 'booth') return 'KIOSK Bilik'
    return a.is_primary ? 'Panitia Utama' : 'Panitia Pembantu'
  }

  async function handleDownloadPdf() {
    setPdfBusy(true)
    try {
      const [{ jsPDF }, { default: autoTable }] = await Promise.all([
        import('jspdf'),
        import('jspdf-autotable'),
      ])
      const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' })

      doc.setFont('helvetica', 'bold')
      doc.setFontSize(14)
      doc.setTextColor(61, 8, 8)
      doc.text('KPU KABUPATEN BANYUMAS', 14, 18)

      doc.setFontSize(11)
      doc.setTextColor(37, 35, 35)
      doc.text('Daftar Kredensial Akun Panitia & KIOSK Bilik Suara', 14, 25)

      doc.setFont('helvetica', 'normal')
      doc.setFontSize(9.5)
      doc.setTextColor(107, 100, 96)
      const subtitle = [
        schoolName ? `Sekolah: ${schoolName}` : null,
        `Dicetak: ${new Date().toLocaleString('id-ID')}`,
      ].filter(Boolean).join('  |  ')
      doc.text(subtitle, 14, 31)
      doc.text('Dokumen rahasia: simpan dan serahkan secara aman kepada panitia sekolah.', 14, 36)

      let nextY = 43

      if (panitia.length > 0) {
        doc.setFont('helvetica', 'bold')
        doc.setFontSize(10.5)
        doc.setTextColor(61, 8, 8)
        doc.text(`Akun Panitia Sekolah (${panitia.length} Akun)`, 14, nextY)
        autoTable(doc, {
          startY: nextY + 3,
          head: [['Nama', 'Peran', 'Username', 'Password']],
          body: panitia.map((a) => [a.name, roleText(a), a.username, a.plain_password]),
          styles: { fontSize: 9, cellPadding: 2.8 },
          headStyles: { fillColor: [128, 0, 32], textColor: 255, fontStyle: 'bold' },
          columnStyles: { 2: { font: 'courier', fontStyle: 'bold' }, 3: { font: 'courier', fontStyle: 'bold' } },
          margin: { left: 14, right: 14 },
        })
        nextY = doc.lastAutoTable.finalY + 10
      }

      if (kiosks.length > 0) {
        doc.setFont('helvetica', 'bold')
        doc.setFontSize(10.5)
        doc.setTextColor(61, 8, 8)
        doc.text(`Akun KIOSK Bilik Suara (${kiosks.length} Akun)`, 14, nextY)
        autoTable(doc, {
          startY: nextY + 3,
          head: [['Perangkat', 'Peran', 'Username', 'Password']],
          body: kiosks.map((a) => [a.name, roleText(a), a.username, a.plain_password]),
          styles: { fontSize: 9, cellPadding: 2.8 },
          headStyles: { fillColor: [128, 0, 32], textColor: 255, fontStyle: 'bold' },
          columnStyles: { 2: { font: 'courier', fontStyle: 'bold' }, 3: { font: 'courier', fontStyle: 'bold' } },
          margin: { left: 14, right: 14 },
        })
      }

      doc.save('kredensial-panitia-kiosk.pdf')
    } finally {
      setPdfBusy(false)
    }
  }

  async function handleCopyAll() {
    const lines = accounts.map((a) => `[${roleText(a)}] ${a.name} | Username: ${a.username} | Password: ${a.plain_password}`)
    try {
      await navigator.clipboard.writeText(lines.join('\n'))
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2500)
    } catch {
      // Abaikan jika clipboard ditolak browser
    }
  }

  return (
    <section className="panel glass">
      <div className="toolbar">
        <div>
          <h2>{title}</h2>
          <p className="sub">Simpan informasi ini dan serahkan secara aman. Kata sandi hanya ditampilkan sekali pada respons ini.</p>
        </div>
        <div className="btn-row">
          <button className="btn btn-ghost btn-sm" type="button" onClick={handleCopyAll}>
            <i className={`fa-solid ${copied ? 'fa-check' : 'fa-copy'}`} /> {copied ? 'Tersalin!' : 'Salin Semua'}
          </button>
          <button className="btn btn-primary btn-sm" type="button" disabled={pdfBusy} onClick={handleDownloadPdf}>
            <i className="fa-solid fa-file-pdf" /> {pdfBusy ? 'Menyiapkan PDF...' : 'Unduh PDF'}
          </button>
        </div>
      </div>
      {panitia.length > 0 && (
        <>
          <h3 style={{ marginTop: '14px', marginBottom: '8px', fontSize: '15px' }}>Akun Panitia Sekolah ({panitia.length} Akun)</h3>
          <DataTable headers={['Nama', 'Peran', 'Username', 'Password']}>
            {panitia.map((account) => <tr key={account.username}><td>{account.name}</td><td>{account.is_primary ? 'Panitia Utama' : 'Panitia Pembantu'}</td><td><code>{account.username}</code></td><td><code>{account.plain_password}</code></td></tr>)}
          </DataTable>
        </>
      )}
      {kiosks.length > 0 && (
        <>
          <h3 style={{ marginTop: '18px', marginBottom: '8px', fontSize: '15px' }}>Akun KIOSK Bilik Suara ({kiosks.length} Akun)</h3>
          <DataTable headers={['Perangkat', 'Peran', 'Username', 'Password']}>
            {kiosks.map((account) => <tr key={account.username}><td>{account.name}</td><td>KIOSK Bilik</td><td><code>{account.username}</code></td><td><code>{account.plain_password}</code></td></tr>)}
          </DataTable>
        </>
      )}
    </section>
  )
}

function SuperAdminView({ view, data, busy, cleanupCode, setCleanupCode, perform, reload, loadedAt }) {
  const [issuedAccounts, setIssuedAccounts] = useState([])
  const [rejectTarget, setRejectTarget] = useState(null)
  const [rejectReason, setRejectReason] = useState('')

  if (view === 'registrations') {
    const canToggleReg = data?.status === 'READY'
    return (
      <>
        <section className="panel glass">
          <div className="toolbar">
            <div>
              <h2>Portal Pendaftaran Sekolah</h2>
              <p className="sub">
                Status pendaftaran saat ini:{' '}
                <strong>{data?.is_registration_open ? 'Dibuka' : 'Ditutup'}</strong>
              </p>
            </div>
            <button
              className={`btn ${data?.is_registration_open ? 'btn-ghost' : 'btn-primary'}`}
              disabled={busy || !canToggleReg}
              onClick={() => perform(() => adminApi.toggleRegistration(!data?.is_registration_open), 'Pengaturan pendaftaran berhasil diperbarui.')}
            >
              {data?.is_registration_open ? 'Tutup Pendaftaran' : 'Buka Pendaftaran'}
            </button>
          </div>
          {!canToggleReg && (
            <p className="sub" style={{ marginTop: '8px' }}>
              Pengaturan buka/tutup pendaftaran hanya tersedia saat sistem berstatus <code>READY</code>
              {data?.school_name ? ` (saat ini sedang aktif: ${data.school_name} · ${data.status}).` : '.'}
            </p>
          )}
        </section>

        <section className="panel glass">
          <div className="toolbar">
            <h2>Permohonan Sekolah</h2>
            <button className="btn btn-ghost btn-sm" onClick={reload}>Muat ulang</button>
          </div>
          <p className="sub">{data?.total ?? 0} permohonan menunggu proses.</p>
          <DataTable headers={['Sekolah', 'NPSN', 'Penanggung Jawab', 'Kontak', 'Aksi']}>
            {(data?.registrations || []).map((item) => (
              <tr key={item.id}>
                <td><strong>{item.school_name || '-'}</strong></td>
                <td><code>{item.npsn || '-'}</code></td>
                <td>{item.contact_name || '-'}</td>
                <td>
                  <div>{item.contact_phone || '-'}</div>
                  <small className="muted">{item.contact_email || '-'}</small>
                </td>
                <td>
                  <div className="btn-row">
                    <button
                      className="btn btn-primary btn-xs"
                      disabled={busy}
                      onClick={() => perform(async () => {
                        const result = await adminApi.approveRegistration(item.id)
                        setIssuedAccounts(result.accounts || [])
                      }, 'Sekolah disetujui. 3 akun panitia & 10 akun KIOSK dibuat.')}
                    >
                      Setujui
                    </button>
                    <button
                      className="btn btn-danger btn-xs"
                      disabled={busy}
                      onClick={() => { setRejectTarget(item); setRejectReason('') }}
                    >
                      Tolak
                    </button>
                  </div>
                </td>
              </tr>
            ))}
            {!data?.registrations?.length && <tr><td colSpan="5">Tidak ada permohonan menunggu.</td></tr>}
          </DataTable>
        </section>

        <IssuedAccountsPanel accounts={issuedAccounts} title="Akun Panitia & KIOSK Sekolah Baru" />

        {rejectTarget && (
          <div className="confirm-dlg-back" role="dialog" aria-modal="true" aria-labelledby="rejectDlgTitle">
            <div className="confirm-dlg" style={{ maxWidth: '460px', textAlign: 'left' }}>
              <h3 id="rejectDlgTitle">Tolak Permohonan Sekolah?</h3>
              <p className="muted" style={{ fontSize: '14px', marginBottom: '14px' }}>
                Permohonan <strong>{rejectTarget.school_name}</strong> (NPSN: <code>{rejectTarget.npsn}</code>) akan ditolak dan status sistem dikembalikan ke <code>READY</code>.
              </p>
              <div className="field">
                <label htmlFor="reject-reason">Alasan Penolakan (opsional)</label>
                <input
                  id="reject-reason"
                  type="text"
                  placeholder="Contoh: NPSN tidak valid atau data duplikat"
                  value={rejectReason}
                  onChange={(e) => setRejectReason(e.target.value)}
                />
              </div>
              <div className="btn-row" style={{ marginTop: '18px', justifyContent: 'flex-end' }}>
                <button className="btn btn-ghost" type="button" disabled={busy} onClick={() => setRejectTarget(null)}>Batal</button>
                <button
                  className="btn btn-danger"
                  type="button"
                  disabled={busy}
                  onClick={() => perform(async () => {
                    await adminApi.rejectRegistration(rejectTarget.id, rejectReason)
                    setRejectTarget(null)
                    setRejectReason('')
                  }, 'Permohonan sekolah berhasil ditolak.')}
                >
                  Ya, Tolak Permohonan
                </button>
              </div>
            </div>
          </div>
        )}
      </>
    )
  }

  if (view === 'cleanup') {
    const isPublished = data?.status === 'PUBLISHED'
    const isReportReady = Boolean(data?.report_downloaded)
    const cleanupReady = isPublished && isReportReady

    return (
      <section className="panel glass">
        <h2>Pembersihan Data Operasional</h2>
        <p className="sub">Aksi ini menghapus seluruh data pemilu aktif (DPT, kandidat, token, suara, serta akun panitia &amp; KIOSK) dan mereset sistem ke <code>READY</code>.</p>

        <div className="panel" style={{ background: 'rgba(250,248,243,0.9)', padding: '16px', borderRadius: '14px', border: '1px solid var(--glass-border)', margin: '14px 0 18px' }}>
          <h3 style={{ fontSize: '14.5px', margin: '0 0 10px', color: 'var(--navy)' }}>Prasyarat Pembersihan Data</h3>
          <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'grid', gap: '8px', fontSize: '14px' }}>
            <li>
              <i className={`fa-solid ${isPublished ? 'fa-circle-check' : 'fa-clock'}`} style={{ color: isPublished ? 'var(--success)' : 'var(--warning)', marginRight: '8px' }} />
              Status pemilihan harus <strong>PUBLISHED</strong>{' '}
              <span className="muted">(Saat ini: <code>{data?.status || '-'}</code>)</span>
            </li>
            <li>
              <i className={`fa-solid ${isReportReady ? 'fa-circle-check' : 'fa-clock'}`} style={{ color: isReportReady ? 'var(--success)' : 'var(--warning)', marginRight: '8px' }} />
              Laporan resmi sudah diunduh panitia sekolah{' '}
              <span className="muted">({isReportReady ? 'Sudah diunduh' : 'Belum diunduh'})</span>
            </li>
          </ul>
        </div>

        {!cleanupReady && (
          <div className="alert alert-warning" role="status" style={{ marginBottom: '16px' }}>
            <i className="fa-solid fa-triangle-exclamation" />
            <span>Pembersihan data belum dapat dijalankan sebelum kedua prasyarat di atas terpenuhi.</span>
          </div>
        )}

        <div className="field">
          <label htmlFor="cleanup-code">Ketik HAPUS DATA untuk konfirmasi</label>
          <input
            className="cleanup-input"
            id="cleanup-code"
            type="text"
            autoComplete="off"
            placeholder="HAPUS DATA"
            disabled={!cleanupReady || busy}
            value={cleanupCode}
            onChange={(e) => setCleanupCode(e.target.value)}
          />
        </div>
        <button
          className="btn btn-danger"
          disabled={busy || !cleanupReady || cleanupCode !== 'HAPUS DATA'}
          onClick={() => perform(() => adminApi.cleanup(cleanupCode), 'Data operasional telah dibersihkan.')}
        >
          Bersihkan Data
        </button>
      </section>
    )
  }

  return (
    <>
      <div className="view-head toolbar">
        <div>
          <h2>Monitoring Sekolah Aktif</h2>
          <p>Pantau sekolah yang sedang berjalan dan progres tahapan pemungutan suara.</p>
          <p className="sub">{loadedAt ? `Pembaruan terakhir ${loadedAt.toLocaleTimeString('id-ID')}. Otomatis setiap 30 detik.` : 'Menunggu data backend...'}</p>
        </div>
        <button className="btn btn-ghost btn-sm" disabled={busy} onClick={reload}>Muat ulang</button>
      </div>

      <div className="grid-stats">
        <Stat label="Tahapan" value={data?.phase_name || 'Memuat'} />
        <Stat label="Status" value={data?.status || '-'} />
        <Stat label="Progres tahapan" value={`${Number(data?.percentage) || 0}%`} />
        <Stat label="Permohonan menunggu" value={data?.pending_registrations ?? '-'} />
      </div>

      <section className="panel glass">
        <h2>{data?.school_name || 'Belum ada sekolah aktif'}</h2>
        {data?.school_name ? (
          <>
            <p className="sub">
              {data?.npsn ? <>NPSN: <code>{data.npsn}</code></> : null}
              {data?.contact_name ? ` · Penanggung Jawab: ${data.contact_name}` : ''}
            </p>
            <p className="sub">
              DPT: {data?.dpt_locked ? 'terkunci' : 'belum terkunci'} · Kandidat: {data?.candidates_locked ? 'terkunci' : 'belum terkunci'} · Laporan resmi: {data?.report_downloaded ? 'sudah diunduh' : 'belum diunduh'}
            </p>
          </>
        ) : (
          <p className="sub">Sistem dalam keadaan kosong (<code>READY</code>). Buka atau setujui permohonan sekolah melalui tab <strong>Pendaftaran Sekolah</strong>.</p>
        )}
      </section>

      {data?.election_id && data?.school_name && (
        <div className="grid-stats">
          <Stat label="Total DPT" value={data?.total_voters ?? 0} />
          <Stat label="Jumlah Kandidat" value={data?.total_candidates ?? 0} />
          <Stat label="Suara Masuk" value={data?.total_votes_cast ?? 0} />
          <Stat label="Partisipasi" value={`${Number(data?.turnout_percentage) || 0}%`} />
        </div>
      )}

      {data?.election_id && data?.school_name && !['READY', 'PENDING'].includes(data.status) && (
        <section className="panel glass">
          <h2>Kredensial Panitia &amp; KIOSK</h2>
          <p className="sub">Terbitkan password baru untuk 3 akun panitia dan 10 akun KIOSK jika kredensial sebelumnya hilang. Password lama langsung tidak berlaku.</p>
          <button
            className="btn btn-ghost"
            disabled={busy}
            onClick={() => {
              if (window.confirm(`Terbitkan ulang password semua akun panitia & KIOSK untuk ${data.school_name}? Password lama tidak berlaku lagi.`)) {
                perform(async () => {
                  const result = await adminApi.reissueCredentials(data.election_id)
                  setIssuedAccounts(result.accounts || [])
                }, 'Kredensial baru berhasil diterbitkan.')
              }
            }}
          >
            Terbitkan Ulang Kredensial
          </button>
        </section>
      )}

      <IssuedAccountsPanel accounts={issuedAccounts} title="Kredensial Baru — Catat Sekarang" schoolName={data?.school_name} />

      <section className="panel glass">
        <h2>Aktivitas Terbaru</h2>
        <p className="sub">Catatan aktivitas operasional terakhir dari log audit backend.</p>
        <DataTable headers={['Waktu', 'Aktivitas']}>
          {(data?.recent_logs || []).map((log) => (
            <tr key={log.id}>
              <td style={{ whiteSpace: 'nowrap' }}>{log.created_at || '-'}</td>
              <td>{log.action}</td>
            </tr>
          ))}
          {!data?.recent_logs?.length && <tr><td colSpan="2">Belum ada catatan aktivitas.</td></tr>}
        </DataTable>
      </section>
    </>
  )
}

function SchoolAdminView({ view, data, busy, primary, voterSearch, setVoterSearch, voterSearchBy, setVoterSearchBy, voterPage, setVoterPage, csvFile, setCsvFile, candidateForm, setCandidateForm, candidateEditorOpen, setCandidateEditorOpen, scheduleForm, setScheduleForm, nextStatus, setNextStatus, perform, reload }) {
  const [voterTokenModal, setVoterTokenModal] = useState(null)
  const [voterTokenConfirm, setVoterTokenConfirm] = useState(null)
  const [tokenBusyId, setTokenBusyId] = useState(null)
  const [tokenError, setTokenError] = useState('')

  const dptLocked = truthy(data?.election?.is_locked)
  const canIssueToken = primary && ['SETUP', 'ACTIVE'].includes(data?.election?.status)
  const dptDisabledReason = !primary
    ? 'Hanya Admin Utama yang dapat mengimpor, mengunci DPT, atau menerbitkan token darurat.'
    : dptLocked
      ? 'DPT sudah dikunci dan tidak dapat diubah.'
      : data?.election?.status !== 'SETUP'
        ? 'Impor DPT hanya tersedia saat status pemilihan SETUP.'
        : ''

  const searchPlaceholder = voterSearchBy === 'name'
    ? 'Cari nama pemilih...'
    : voterSearchBy === 'nisn'
      ? 'Cari 10 digit NISN...'
      : voterSearchBy === 'class'
        ? 'Cari kelas (mis. X-IPA-1)...'
        : 'Cari nama, NISN, atau kelas'

  async function handleIssueVoterToken(voter) {
    setTokenBusyId(voter.id)
    setTokenError('')
    try {
      const result = await adminApi.issueVoterToken(voter.id)
      setVoterTokenConfirm(null)
      setVoterTokenModal(result)
      if (!result.is_existing) reload()
    } catch (err) {
      setVoterTokenConfirm(null)
      setTokenError(formatApiError(err, 'Gagal memuat token pemilih.'))
    } finally {
      setTokenBusyId(null)
    }
  }

  if (view === 'voters') return (
    <>
      <section className="panel glass">
        <div className="toolbar">
          <div>
            <h2>Daftar Pemilih Tetap</h2>
            <p className="sub">Total {data?.total ?? 0} pemilih. {dptLocked ? 'DPT terkunci.' : 'DPT terbuka.'}</p>
          </div>
          <button className="btn btn-ghost btn-sm" onClick={reload}>Muat ulang</button>
        </div>
        <div className="dpt-toolbar">
          <div style={{ display: 'flex', gap: '8px', flex: '1 1 320px', flexWrap: 'wrap', alignItems: 'center' }}>
            <select
              aria-label="Filter pencarian berdasarkan"
              value={voterSearchBy}
              onChange={(e) => setVoterSearchBy(e.target.value)}
              style={{
                height: '40px', borderRadius: '10px', padding: '0 12px',
                border: '1px solid var(--glass-border)', background: 'rgba(255,255,255,0.85)',
                fontSize: '13.5px', fontWeight: 600, color: 'var(--navy)', cursor: 'pointer',
              }}
            >
              <option value="all">Semua</option>
              <option value="name">Nama</option>
              <option value="nisn">NISN</option>
              <option value="class">Kelas</option>
            </select>
            <input className="dpt-search" style={{ flex: '1 1 200px' }} aria-label="Cari pemilih" placeholder={searchPlaceholder} value={voterSearch} onChange={(e) => setVoterSearch(e.target.value)} />
          </div>
          <div className="dpt-import">
            <div className="file-picker">
              <input className="file-picker-native" id="dpt-csv-file" aria-label="Pilih file CSV DPT" type="file" accept=".csv,text/csv" onChange={(e) => setCsvFile(e.target.files?.[0] || null)} />
              <label className="file-picker-label" htmlFor="dpt-csv-file"><i className="fa-solid fa-file-arrow-up" /><span>{csvFile?.name || 'Pilih File CSV'}</span></label>
            </div>
            <button className="btn btn-primary btn-sm" disabled={!csvFile || busy || Boolean(dptDisabledReason)} onClick={() => perform(() => adminApi.importVoters(csvFile), 'Impor DPT berhasil.')}>Impor CSV</button>
            <button
              className="btn btn-danger btn-sm"
              disabled={busy || Boolean(dptDisabledReason)}
              onClick={() => {
                if (window.confirm('Kunci DPT? Data pemilih tidak dapat diubah setelah dikunci.')) {
                  perform(() => adminApi.lockVoters(), 'DPT berhasil dikunci.')
                }
              }}
            >Kunci DPT</button>
          </div>
        </div>
        <p className="field-hint dpt-hint">Urutan kolom: NISN, nama, kelas, tanggal lahir (DDMMYYYY atau DD/MM/YYYY). Pemisah koma dan titik koma didukung.</p>
        {dptDisabledReason ? <p className="alert alert-warning dpt-hint" role="status">{dptDisabledReason}</p> : !csvFile && <p className="field-hint dpt-hint">Pilih file CSV terlebih dahulu untuk mengaktifkan impor.</p>}
        <ErrorNotice>{tokenError}</ErrorNotice>
        <DataTable headers={primary ? ['Nama', 'NISN', 'Kelas', 'Verifikasi', 'Hak Pilih', 'Aksi'] : ['Nama', 'NISN', 'Kelas', 'Verifikasi', 'Hak Pilih']}>
          {(data?.voters || []).map((voter) => {
            const voted = truthy(voter.has_voted)
            const verified = truthy(voter.is_verified) || voted
            const allowed = canIssueToken && !voted
            return (
              <tr key={voter.id}>
                <td>{voter.name}</td>
                <td>{voter.nisn}</td>
                <td>{voter.class}</td>
                <td>
                  <span className={`badge ${verified ? 'tone-success' : 'tone-warning'}`}>
                    {verified ? 'Sudah verifikasi' : 'Belum verifikasi'}
                  </span>
                </td>
                <td>{voted ? 'Sudah memilih' : 'Belum memilih'}</td>
                {primary && (
                  <td>
                    {allowed ? (
                      <button
                        type="button"
                        className="btn btn-ghost btn-xs"
                        disabled={busy || tokenBusyId === voter.id}
                        onClick={() => setVoterTokenConfirm({ voter, verified })}
                      >
                        <i className="fa-solid fa-qrcode" style={{ marginRight: '5px' }} />
                        {tokenBusyId === voter.id ? 'Memuat...' : 'Lihat/Terbitkan Token'}
                      </button>
                    ) : (
                      <span className="muted" style={{ fontSize: '12px' }}>—</span>
                    )}
                  </td>
                )}
              </tr>
            )
          })}
          {!data?.voters?.length && <tr><td colSpan={primary ? 6 : 5}>Belum ada data pemilih.</td></tr>}
        </DataTable>
        {data?.total_pages > 1 && (
          <div className="btn-row" style={{ marginTop: '14px', justifyContent: 'center' }}>
            <button className="btn btn-ghost btn-sm" disabled={voterPage <= 1} onClick={() => setVoterPage((p) => p - 1)}>← Sebelumnya</button>
            <span className="muted" style={{ fontSize: '13px', padding: '0 8px' }}>Halaman {voterPage} dari {data.total_pages} ({data.total} pemilih)</span>
            <button className="btn btn-ghost btn-sm" disabled={voterPage >= data.total_pages} onClick={() => setVoterPage((p) => p + 1)}>Berikutnya →</button>
          </div>
        )}
      </section>

      {voterTokenConfirm && (
        <div className="confirm-dlg-back" role="dialog" aria-modal="true" aria-labelledby="voterTokenConfirmTitle">
          <div className="confirm-dlg" style={{ maxWidth: '440px', textAlign: 'left' }}>
            <h3 id="voterTokenConfirmTitle" style={{ marginBottom: '6px' }}>
              {voterTokenConfirm.verified ? 'Tampilkan Ulang QR Pemilih?' : 'Terbitkan Token Darurat?'}
            </h3>
            <div style={{ background: 'rgba(128,0,32,0.05)', borderRadius: '10px', padding: '10px 12px', marginBottom: '12px', fontSize: '13.5px' }}>
              <div><strong>{voterTokenConfirm.voter?.name}</strong></div>
              <div className="muted">Kelas: {voterTokenConfirm.voter?.class} · NISN: <code>{voterTokenConfirm.voter?.nisn}</code></div>
            </div>
            {voterTokenConfirm.verified ? (
              <div className="alert alert-info" style={{ fontSize: '13px', marginBottom: '16px' }}>
                <i className="fa-solid fa-circle-info" />
                <span>Pemilih ini sudah memiliki token aktif. Melanjutkan hanya akan menampilkan kembali QR &amp; kode token yang sudah terdaftar.</span>
              </div>
            ) : (
              <div className="alert alert-warning" style={{ fontSize: '13px', marginBottom: '16px' }}>
                <i className="fa-solid fa-triangle-exclamation" />
                <span>
                  <strong>Langkah Darurat:</strong> Dengan melanjutkan, sistem akan langsung menerbitkan token aktif dan mengubah status pemilih menjadi <strong>Sudah verifikasi</strong>. Pastikan fisik kartu pelajar sudah diperiksa.
                </span>
              </div>
            )}
            <div className="btn-row" style={{ justifyContent: 'flex-end' }}>
              <button
                className="btn btn-ghost"
                type="button"
                disabled={tokenBusyId !== null}
                onClick={() => setVoterTokenConfirm(null)}
              >
                Batal
              </button>
              <button
                className="btn btn-primary"
                type="button"
                disabled={tokenBusyId !== null}
                onClick={() => handleIssueVoterToken(voterTokenConfirm.voter)}
              >
                <i className="fa-solid fa-qrcode" style={{ marginRight: '6px' }} />
                {tokenBusyId !== null ? 'Memproses...' : 'Ya, Tampilkan QR'}
              </button>
            </div>
          </div>
        </div>
      )}

      {voterTokenModal && (
        <div className="confirm-dlg-back" role="dialog" aria-modal="true" aria-labelledby="voterTokenDlgTitle">
          <div className="confirm-dlg" style={{ maxWidth: '420px', textAlign: 'center' }}>
            <h3 id="voterTokenDlgTitle" style={{ marginBottom: '4px' }}>Kredensial Pemilih</h3>
            <p className="muted" style={{ fontSize: '13.5px', marginBottom: '14px' }}>
              Verifikasi fisik kartu pelajar sebelum menyerahkan QR/Token.
            </p>
            <div style={{ background: 'rgba(128,0,32,0.05)', borderRadius: '10px', padding: '10px 12px', marginBottom: '14px', textAlign: 'left', fontSize: '13.5px' }}>
              <div><strong>{voterTokenModal.voter?.name}</strong></div>
              <div className="muted">Kelas: {voterTokenModal.voter?.class} · NISN: <code>{voterTokenModal.voter?.nisn}</code></div>
            </div>
            <div style={{ display: 'inline-block', background: '#fff', padding: '14px', borderRadius: '12px', border: '1px solid var(--glass-border)', marginBottom: '12px' }}>
              <QRCodeSVG value={voterTokenModal.qr_data || voterTokenModal.token} size={180} level="M" />
            </div>
            <div style={{ marginBottom: '14px' }}>
              <div className="muted" style={{ fontSize: '11.5px', textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: '4px' }}>Kode Token Manual</div>
              <div style={{ fontSize: '22px', fontWeight: 800, fontFamily: 'monospace', letterSpacing: '0.12em', color: 'var(--primary)' }}>
                {voterTokenModal.token_code || voterTokenModal.token}
              </div>
              <small className="muted">{voterTokenModal.is_existing ? 'Token aktif yang sudah terdaftar sebelumnya' : 'Token baru berhasil diterbitkan'}</small>
            </div>
            <button className="btn btn-primary btn-block" type="button" onClick={() => setVoterTokenModal(null)}>
              Tutup
            </button>
          </div>
        </div>
      )}
    </>
  )

  if (view === 'candidates') return (
    <>
      <section className="panel glass">
        <div className="toolbar">
          <div>
            <h2>Kandidat</h2>
            <p className="sub">{data?.election?.is_locked ? 'Data kandidat terkunci.' : 'Kelola data pasangan calon.'}</p>
            {!primary && <p className="sub" style={{ marginTop: '6px', color: 'var(--muted)' }}><i className="fa-solid fa-circle-info" style={{ marginRight: '6px' }} />Hanya Admin Utama yang dapat mengunci data kandidat.</p>}
          </div>
          <div className="btn-row">
            <button className="btn btn-primary btn-sm" disabled={busy || data?.election?.is_locked} onClick={() => { setCandidateForm(null); setCandidateEditorOpen(true) }}><i className="fa-solid fa-plus" /> Tambah Kandidat</button>
            <button
              className="btn btn-danger btn-sm"
              disabled={busy || !primary || data?.election?.is_locked}
              onClick={() => {
                if (window.confirm('Kunci data kandidat? Data tidak dapat diubah setelah dikunci.')) {
                  perform(() => adminApi.lockCandidates(), 'Kandidat berhasil dikunci.')
                }
              }}
            >Kunci Kandidat</button>
          </div>
        </div>
        <DataTable headers={['Foto', 'Nomor', 'Nama', 'Visi', 'Aksi']}>
          {(data?.candidates || []).map((candidate) => <tr key={candidate.id}><td>{candidate.photo_url ? <img className="candidate-thumb" src={candidate.photo_url} alt={`Foto ${candidate.name}`} /> : <span className="candidate-thumb-empty"><i className="fa-solid fa-image" /></span>}</td><td>{candidate.number}</td><td>{candidate.name}</td><td>{candidate.vision || '-'}</td><td><button className="btn btn-ghost btn-xs" disabled={busy || data?.election?.is_locked} onClick={() => { setCandidateForm(candidate); setCandidateEditorOpen(true) }}>Ubah</button> <button className="btn btn-danger btn-xs" disabled={busy || data?.election?.is_locked} onClick={() => perform(() => adminApi.deleteCandidate(candidate.id), 'Kandidat dihapus.')}>Hapus</button></td></tr>)}
          {!data?.candidates?.length && <tr><td colSpan="5">Belum ada kandidat.</td></tr>}
        </DataTable>
      </section>
      {candidateEditorOpen && <CandidateEditor initial={candidateForm} busy={busy || data?.election?.is_locked} onCancel={() => { setCandidateForm(null); setCandidateEditorOpen(false) }} onSave={(values) => perform(async () => { if (candidateForm?.id) await adminApi.updateCandidate(candidateForm.id, values); else await adminApi.createCandidate(values); setCandidateForm(null); setCandidateEditorOpen(false) }, 'Data kandidat berhasil disimpan.')} />}
    </>
  )

  if (view === 'schedule') return <section className="panel glass"><h2>Jadwal Pemungutan</h2><p className="sub">Waktu mulai dan selesai dari backend.</p><form onSubmit={(event) => { event.preventDefault(); perform(() => adminApi.saveSchedule({ start_time: scheduleForm.start_time, end_time: scheduleForm.end_time }), 'Jadwal berhasil disimpan.') }}><div className="two"><div className="field"><label htmlFor="start-time">Mulai</label><input id="start-time" type="datetime-local" value={scheduleForm.start_time} onChange={(e) => setScheduleForm({ ...scheduleForm, start_time: e.target.value })} required /></div><div className="field"><label htmlFor="end-time">Selesai</label><input id="end-time" type="datetime-local" value={scheduleForm.end_time} onChange={(e) => setScheduleForm({ ...scheduleForm, end_time: e.target.value })} required /></div></div><button className="btn btn-primary" disabled={busy || !primary}>Simpan Jadwal</button>{!primary && <p className="sub">Hanya Admin Utama yang dapat mengubah jadwal.</p>}</form></section>

  if (view === 'results') {
    const reportReady = data?.election?.status === 'PUBLISHED'
    const downloadReport = (format) => perform(async () => {
      const response = await adminApi.downloadReport(format)
      const url = URL.createObjectURL(response.data)
      const link = document.createElement('a')
      link.href = url
      link.download = `laporan-pemilu.${format}`
      link.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    }, `Laporan ${format.toUpperCase()} berhasil diunduh.`)
    return <><div className="grid-stats"><Stat label="Total DPT" value={data?.results?.total_dpt ?? '-'} /><Stat label="Suara Sah" value={data?.results?.total_valid_votes ?? '-'} /><Stat label="Partisipasi" value={`${Number(data?.results?.turnout_percentage) || 0}%`} /></div><section className="panel glass"><div className="toolbar"><div><h2>Rekapitulasi dan Integritas</h2><p className="sub">Unduh laporan resmi untuk arsip panitia dan memenuhi syarat pembersihan data.</p></div><div className="btn-row"><button className="btn btn-ghost btn-sm" disabled={busy || !reportReady} onClick={() => downloadReport('csv')}>Unduh CSV</button><button className="btn btn-primary btn-sm" disabled={busy || !reportReady} onClick={() => downloadReport('pdf')}>Unduh PDF Resmi</button></div></div>{!reportReady && <p className="sub">Laporan resmi dapat diunduh setelah hasil berstatus PUBLISHED.</p>}<p className="sub">{data?.integrity?.message || 'Rekap belum tersedia.'}</p><DataTable headers={['Nomor', 'Pasangan Calon', 'Suara', 'Persentase']}>
    {(data?.results?.candidates || []).map((candidate) => <tr key={candidate.id}><td>{candidate.number}</td><td>{candidate.name}</td><td>{candidate.votes}</td><td>{candidate.percentage}%</td></tr>)}
  </DataTable></section></>
  }

  if (view === 'status') {
    const currentStatus = data?.status || ''
    const selectedGuide = STATUS_GUIDE.find((g) => g.status === nextStatus)
    return (
      <section className="panel glass">
        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px', marginBottom: '4px' }}>
          <div>
            <h2 style={{ margin: 0 }}>Status Tahapan Pemilihan</h2>
            <p className="sub" style={{ margin: '4px 0 0' }}>Panduan alur pemilihan dari persiapan hingga pengumuman hasil.</p>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <span className="badge tone-info" style={{ fontSize: '12px' }}>{data?.school_name || '-'}</span>
          </div>
        </div>

        {/* Selectbox dekorasi di atas cards */}
        {primary ? (
          <div style={{
            margin: '18px 0 20px',
            background: 'linear-gradient(135deg, rgba(128,0,32,0.07) 0%, rgba(255,215,0,0.06) 100%)',
            border: '1.5px solid rgba(128,0,32,0.18)',
            borderRadius: '14px',
            padding: '16px 18px',
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '12px' }}>
              <div style={{
                width: '28px', height: '28px', borderRadius: '8px', flexShrink: 0,
                background: 'var(--primary)', display: 'flex', alignItems: 'center', justifyContent: 'center',
              }}>
                <i className="fa-solid fa-sliders" style={{ color: '#fff', fontSize: '12px' }} />
              </div>
              <span style={{ fontWeight: 700, fontSize: '13.5px', color: 'var(--navy)' }}>Ubah Tahapan Pemilihan</span>
            </div>
            <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'flex-end' }}>
              <div style={{ flex: '1 1 220px' }}>
                <label htmlFor="election-status" style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: 'var(--muted)', marginBottom: '6px', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                  Pilih Tahapan Tujuan
                </label>
                <div style={{ position: 'relative' }}>
                  <div style={{
                    position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)',
                    pointerEvents: 'none', display: 'flex', alignItems: 'center', gap: '8px', zIndex: 1,
                  }}>
                    <i className={`fa-solid ${selectedGuide?.icon || 'fa-circle'}`} style={{ color: 'var(--primary)', fontSize: '14px', width: '16px', textAlign: 'center' }} />
                  </div>
                  <select
                    id="election-status"
                    value={nextStatus}
                    onChange={(e) => setNextStatus(e.target.value)}
                    style={{
                      width: '100%', paddingLeft: '36px', paddingRight: '14px',
                      height: '42px', borderRadius: '10px', fontSize: '14px', fontWeight: 600,
                      border: '1.5px solid rgba(128,0,32,0.25)',
                      background: 'rgba(255,255,255,0.85)',
                      color: 'var(--navy)',
                      cursor: 'pointer',
                      appearance: 'none',
                      backgroundImage: `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='16' viewBox='0 0 24 24' fill='none' stroke='%23800020' stroke-width='2.5'%3E%3Cpath d='M6 9l6 6 6-6'/%3E%3C/svg%3E")`,
                      backgroundRepeat: 'no-repeat',
                      backgroundPosition: 'right 12px center',
                    }}
                  >
                    {STATUS_OPTIONS.map((status) => {
                      const g = STATUS_GUIDE.find((x) => x.status === status)
                      return (
                        <option key={status} value={status}>
                          {g ? `${g.label}` : status}
                        </option>
                      )
                    })}
                  </select>
                </div>
                {selectedGuide && nextStatus !== currentStatus && (
                  <p style={{ fontSize: '12px', color: 'var(--primary)', marginTop: '6px', marginBottom: 0, fontStyle: 'italic' }}>
                    <i className="fa-solid fa-arrow-right" style={{ marginRight: '5px' }} />{selectedGuide.desc}
                  </p>
                )}
              </div>
              <button
                className="btn btn-primary"
                disabled={busy || nextStatus === currentStatus}
                style={{ height: '42px', flexShrink: 0, paddingInline: '20px' }}
                onClick={() => perform(() => adminApi.updateStatus(nextStatus), 'Status pemilihan berhasil diperbarui.')}
              >
                <i className="fa-solid fa-floppy-disk" style={{ marginRight: '7px' }} />
                Simpan Tahapan
              </button>
            </div>
            {nextStatus === currentStatus && (
              <p style={{ fontSize: '12px', color: 'var(--muted)', marginTop: '8px', marginBottom: 0 }}>
                <i className="fa-solid fa-info-circle" style={{ marginRight: '5px' }} />Tahapan sudah sesuai dengan status saat ini.
              </p>
            )}
          </div>
        ) : (
          <div style={{
            margin: '18px 0 20px',
            background: 'rgba(240,240,240,0.5)',
            border: '1px solid var(--glass-border)',
            borderRadius: '12px',
            padding: '14px 16px',
            display: 'flex', alignItems: 'center', gap: '10px',
          }}>
            <i className="fa-solid fa-lock" style={{ color: 'var(--muted)', fontSize: '15px' }} />
            <p style={{ margin: 0, fontSize: '13.5px', color: 'var(--muted)' }}>Hanya Admin Utama yang dapat mengubah tahapan pemilihan.</p>
          </div>
        )}

        {/* Cards 2 kolom */}
        <div className="two" style={{ gap: '12px', alignItems: 'stretch' }}>
          {STATUS_GUIDE.map((step, idx) => {
            const isCurrent = step.status === currentStatus
            const isPast = STATUS_GUIDE.findIndex((g) => g.status === currentStatus) > idx
            return (
              <div
                key={step.status}
                style={{
                  display: 'flex', alignItems: 'flex-start', gap: '12px', padding: '14px 15px',
                  borderRadius: '13px',
                  border: `2px solid ${isCurrent ? 'var(--primary)' : isPast ? 'var(--success)' : 'var(--glass-border)'}`,
                  background: isCurrent
                    ? 'linear-gradient(135deg, rgba(128,0,32,0.07) 0%, rgba(255,215,0,0.05) 100%)'
                    : isPast
                      ? 'rgba(34,139,34,0.05)'
                      : 'rgba(255,255,255,0.45)',
                  boxShadow: isCurrent ? '0 2px 12px rgba(128,0,32,0.10)' : 'none',
                  transition: 'all 0.2s',
                  position: 'relative',
                }}
              >
                {/* Nomor urut kecil */}
                <span style={{
                  position: 'absolute', top: '8px', right: '10px',
                  fontSize: '11px', fontWeight: 700, color: isCurrent ? 'var(--primary)' : isPast ? 'var(--success)' : 'var(--muted)',
                  opacity: 0.7,
                }}>
                  {idx + 1}/{STATUS_GUIDE.length}
                </span>

                <div style={{
                  width: '38px', height: '38px', borderRadius: '10px', flexShrink: 0,
                  display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '16px',
                  background: isCurrent
                    ? 'var(--primary)'
                    : isPast
                      ? 'var(--success)'
                      : 'rgba(180,180,180,0.25)',
                  color: isCurrent || isPast ? '#fff' : 'var(--muted)',
                  boxShadow: isCurrent ? '0 3px 10px rgba(128,0,32,0.25)' : isPast ? '0 2px 8px rgba(34,139,34,0.2)' : 'none',
                }}>
                  {isPast && !isCurrent
                    ? <i className="fa-solid fa-check" />
                    : <i className={`fa-solid ${step.icon}`} />
                  }
                </div>

                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '7px', marginBottom: '5px', flexWrap: 'wrap' }}>
                    <strong style={{ fontSize: '14px', color: isCurrent ? 'var(--primary)' : 'var(--navy)', lineHeight: 1.2 }}>{step.label}</strong>
                    {isCurrent && (
                      <span style={{
                        fontSize: '10px', fontWeight: 700, background: 'var(--primary)', color: '#fff',
                        padding: '2px 7px', borderRadius: '20px', letterSpacing: '0.03em',
                      }}>AKTIF</span>
                    )}
                    {isPast && !isCurrent && (
                      <span style={{
                        fontSize: '10px', fontWeight: 700, background: 'var(--success)', color: '#fff',
                        padding: '2px 7px', borderRadius: '20px',
                      }}>✓</span>
                    )}
                  </div>
                  <p style={{ fontSize: '12.5px', color: 'var(--muted)', margin: 0, lineHeight: 1.5 }}>{step.desc}</p>
                </div>
              </div>
            )
          })}
        </div>
      </section>
    )
  }

  // Ringkasan / overview
  const hasVoters = (data?.election?.total_voters ?? data?.total ?? 0) > 0
  const dptLockedOverview = truthy(data?.election?.is_locked)
  const hasCandidates = (data?.candidates_count ?? 0) > 0 || (data?.total_candidates ?? 0) > 0
  const hasSchedule = Boolean(data?.start_time)
  const checkItems = [
    { label: 'DPT sudah diimpor', done: hasVoters, hint: 'Pergi ke menu Daftar Pemilih dan impor file CSV.' },
    { label: 'DPT sudah dikunci', done: dptLockedOverview, hint: 'Kunci DPT di menu Daftar Pemilih agar data tidak berubah.' },
    { label: 'Kandidat sudah didaftarkan', done: hasCandidates, hint: 'Tambahkan pasangan calon di menu Kandidat.' },
    { label: 'Jadwal pemungutan sudah diisi', done: hasSchedule, hint: 'Isi waktu mulai dan selesai di menu Jadwal.' },
  ]
  const doneCount = checkItems.filter((c) => c.done).length
  const allReady = doneCount === checkItems.length
  return (
    <>
      <div className="view-head">
        <h2>Dashboard Admin Sekolah</h2>
        <p>Ringkasan kesiapan pemilihan {data?.school_name || ''}.</p>
      </div>
      <div className="grid-stats" style={{ marginBottom: '20px' }}>
        <Stat label="Status Tahapan" value={STATUS_GUIDE.find((g) => g.status === data?.status)?.label || data?.status || 'Memuat'} />
        <Stat label="Sekolah" value={data?.school_name || '-'} />
        <Stat label="NPSN" value={data?.npsn || '-'} />
        <Stat label="Kesiapan" value={`${doneCount} / ${checkItems.length}`} />
      </div>
      <section className="panel glass">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '14px' }}>
          <h2 style={{ margin: 0 }}>Daftar Periksa Kesiapan Panitia</h2>
          {allReady
            ? <span className="badge tone-success"><i className="fa-solid fa-circle-check" style={{ marginRight: '5px' }} />Semua siap</span>
            : <span className="badge tone-warning"><i className="fa-solid fa-triangle-exclamation" style={{ marginRight: '5px' }} />{checkItems.length - doneCount} belum selesai</span>
          }
        </div>
        <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'grid', gap: '10px' }}>
          {checkItems.map((item) => (
            <li key={item.label} style={{
              display: 'flex', alignItems: 'flex-start', gap: '12px', padding: '12px 14px',
              borderRadius: '10px', background: item.done ? 'rgba(34,139,34,0.06)' : 'rgba(255,193,7,0.06)',
              border: `1px solid ${item.done ? 'rgba(34,139,34,0.2)' : 'rgba(255,193,7,0.3)'}`,
            }}>
              <i className={`fa-solid ${item.done ? 'fa-circle-check' : 'fa-circle-xmark'}`}
                style={{ color: item.done ? 'var(--success)' : 'var(--warning)', fontSize: '18px', marginTop: '1px', flexShrink: 0 }} />
              <div>
                <strong style={{ fontSize: '14px', color: 'var(--navy)' }}>{item.label}</strong>
                {!item.done && <p className="muted" style={{ fontSize: '13px', margin: '3px 0 0' }}>{item.hint}</p>}
              </div>
            </li>
          ))}
        </ul>
      </section>
    </>
  )
}

function CandidateEditor({ initial, busy, onCancel, onSave }) {
  const [values, setValues] = useState({ number: '', name: '', vision: '', mission: '', program: '' })
  const [photoFile, setPhotoFile] = useState(null)
  const [photoPreview, setPhotoPreview] = useState(initial?.photo_url || '')
  const previewUrlRef = useRef(null)

  useEffect(() => {
    setValues({ number: initial?.number ?? '', name: initial?.name ?? '', vision: initial?.vision ?? '', mission: initial?.mission ?? '', program: initial?.program ?? '' })
    setPhotoFile(null)
    if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current)
    previewUrlRef.current = null
    setPhotoPreview(initial?.photo_url || '')
  }, [initial])
  useEffect(() => () => { if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current) }, [])

  function choosePhoto(event) {
    const file = event.target.files?.[0] || null
    if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current)
    previewUrlRef.current = file ? URL.createObjectURL(file) : null
    setPhotoFile(file)
    setPhotoPreview(previewUrlRef.current || initial?.photo_url || '')
  }

  return <section className="panel glass candidate-editor"><h2>{initial ? 'Ubah Kandidat' : 'Tambah Kandidat'}</h2><form onSubmit={(event) => { event.preventDefault(); onSave({ ...values, number: Number(values.number), photo: photoFile }) }}><div className="two"><div className="field"><label htmlFor="candidate-number">Nomor urut</label><input className="candidate-input candidate-number-input" id="candidate-number" type="number" min="1" step="1" placeholder="Contoh: 1" value={values.number} onChange={(e) => setValues({ ...values, number: e.target.value })} required /></div><div className="field"><label htmlFor="candidate-name">Nama pasangan</label><input className="candidate-input" id="candidate-name" type="text" maxLength="150" placeholder="Nama pasangan calon" value={values.name} onChange={(e) => setValues({ ...values, name: e.target.value })} required /></div></div><div className="field"><label htmlFor="candidate-photo">Foto pasangan calon</label><div className="candidate-photo-control"><input className="candidate-photo-input" id="candidate-photo" type="file" accept="image/jpeg,image/png,image/webp" onChange={choosePhoto} /><p className="field-hint">JPG, PNG, atau WEBP. Maksimal 1 MB.</p>{photoPreview && <img className="candidate-photo-preview" src={photoPreview} alt="Pratinjau foto kandidat" />}</div></div><div className="field"><label>Visi</label><textarea value={values.vision} onChange={(e) => setValues({ ...values, vision: e.target.value })} /></div><div className="field"><label>Misi (satu per baris)</label><textarea value={values.mission} onChange={(e) => setValues({ ...values, mission: e.target.value })} /></div><div className="field"><label>Program unggulan (satu per baris)</label><textarea value={values.program} onChange={(e) => setValues({ ...values, program: e.target.value })} /></div><button className="btn btn-primary" disabled={busy}>Simpan Kandidat</button>{initial && <button className="btn btn-ghost" type="button" onClick={onCancel}>Batal</button>}</form></section>
}

function Stat({ label, value }) { return <article className="stat glass"><div className="k">{label}</div><div className="v">{value}</div></article> }
function truthy(value) { return value === true || value === 1 || value === '1' || value === 't' || value === 'true' }
function toDatetimeLocal(value) { if (!value) return ''; const date = new Date(value); if (Number.isNaN(date.getTime())) return ''; const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000); return local.toISOString().slice(0, 16) }
