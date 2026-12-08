import { useState, useEffect, useRef, useCallback } from 'react'
import { useToast } from '../components/Toast'
import { electionApi, adminApi, normalizeCandidate, ADMIN_TOKEN_KEY } from '../services/api'
import { readSession, writeSession, STORAGE_KEYS, formatDate, candidatePhoto } from '../store/store'

const KIOSK_SESSION_KEY = STORAGE_KEYS.ADMIN_SESSION

export default function BilikSuara() {
  const showToast = useToast()

  // Sesi Petugas Kiosk
  const [session, setSession] = useState(() => readSession(KIOSK_SESSION_KEY, null))
  const [loginForm, setLoginForm] = useState({ username: '', password: '' })
  const [loginLoading, setLoginLoading] = useState(false)
  const [loginError, setLoginError] = useState('')

  // State Pemilu & Bilik
  const [status, setStatus] = useState('READY')
  const [schoolName, setSchoolName] = useState('')
  const [schedule, setSchedule] = useState({})
  const [statusLoading, setStatusLoading] = useState(true)

  // Alur Pemilih: 'scan' | 'manual' | 'ballot' | 'success'
  const [boothStep, setBoothStep] = useState('scan')
  const [tokenInput, setTokenInput] = useState('')
  const [tokenAlert, setTokenAlert] = useState('')
  const [validatingToken, setValidatingToken] = useState(false)
  const [activeToken, setActiveToken] = useState(null)
  const [candidates, setCandidates] = useState([])

  // Modal Pilihan & Detail
  const [selectedCand, setSelectedCand] = useState(null)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [votingBusy, setVotingBusy] = useState(false)
  const [candDetailOpen, setCandDetailOpen] = useState(null)

  // Auto-reset Countdown setelah memilih
  const [countdown, setCountdown] = useState(5)
  const resetTimerRef = useRef(null)

  // Kamera QR Scanner
  const [cameraActive, setCameraActive] = useState(false)
  const [cameraError, setCameraError] = useState('')
  const [scanRestartKey, setScanRestartKey] = useState(0)
  const scannerRef = useRef(null)
  const readerRef = useRef(null)
  const scanRestartTimerRef = useRef(null)

  // 1. Cek Sesi Kiosk & Sinkronisasi
  const isKioskLoggedIn = session?.role === 'booth' && Boolean(sessionStorage.getItem(ADMIN_TOKEN_KEY))

  const loadElectionStatus = useCallback(async () => {
    try {
      const [state, calendar] = await Promise.all([electionApi.status(), electionApi.schedule()])
      setStatus(state.status || 'READY')
      setSchoolName(state.school_name || '')
      setSchedule(calendar || {})
    } catch {
      // Abaikan error jaringan sementara
    } finally {
      setStatusLoading(false)
    }
  }, [])

  useEffect(() => {
    loadElectionStatus()
    const timer = setInterval(loadElectionStatus, 15000)
    return () => clearInterval(timer)
  }, [loadElectionStatus])

  // 2. Handler Login Kiosk
  async function handleKioskLogin(e) {
    e.preventDefault()
    setLoginError('')
    if (!loginForm.username.trim() || !loginForm.password) {
      setLoginError('Username dan password KIOSK wajib diisi.')
      return
    }

    setLoginLoading(true)
    try {
      const res = await adminApi.login({
        username: loginForm.username.trim(),
        password: loginForm.password,
      })

      if (res?.user?.role !== 'booth') {
        throw new Error('Akun ini bukan akun KIOSK Bilik Suara. Harap masuk menggunakan akun booth.')
      }

      sessionStorage.setItem(ADMIN_TOKEN_KEY, res.token)
      const userSession = {
        username: res.user.username,
        role: res.user.role,
        name: res.user.name,
        electionId: res.user.election_id,
      }
      writeSession(KIOSK_SESSION_KEY, userSession)
      setSession(userSession)
      showToast('KIOSK Bilik Suara berhasil diaktifkan.', 'success')
      loadElectionStatus()
    } catch (err) {
      setLoginError(err.response?.data?.message || err.message || 'Login KIOSK gagal.')
    } finally {
      setLoginLoading(false)
    }
  }

  // 3. Reset Siklus Bilik Suara ke Pemilih Baru
  const resetToNextVoter = useCallback(() => {
    clearInterval(resetTimerRef.current)
    clearTimeout(scanRestartTimerRef.current)
    setActiveToken(null)
    setSelectedCand(null)
    setConfirmOpen(false)
    setCandDetailOpen(null)
    setTokenInput('')
    setTokenAlert('')
    setVotingBusy(false)
    setCountdown(5)
    setBoothStep('scan')
    setScanRestartKey((k) => k + 1)
  }, [])

  // 4. Validasi Token / QR
  const handleValidateToken = useCallback(async (rawToken, fromScanner = false) => {
    let clean = String(rawToken || '').trim().toUpperCase()
    if (!clean) {
      setTokenAlert('Token pemilihan wajib diisi.')
      if (fromScanner) {
        clearTimeout(scanRestartTimerRef.current)
        scanRestartTimerRef.current = setTimeout(() => setScanRestartKey((k) => k + 1), 1500)
      }
      return
    }
    if (!clean.startsWith('TKN-')) {
      clean = 'TKN-' + clean
    }

    setTokenAlert('')
    setValidatingToken(true)

    try {
      const data = await electionApi.validateToken(clean)
      setActiveToken(data)
      setCandidates((data.candidates || []).map(normalizeCandidate))
      setBoothStep('ballot')
      showToast('Token terverifikasi. Silakan tentukan pilihan Anda.', 'success')
    } catch (err) {
      const msg = err.response?.data?.message || err.message || 'Token pemilihan tidak valid atau sudah digunakan.'
      setTokenAlert(msg)
      showToast(msg, 'error')
      if (fromScanner) {
        clearTimeout(scanRestartTimerRef.current)
        scanRestartTimerRef.current = setTimeout(() => {
          setScanRestartKey((k) => k + 1)
        }, 1500)
      }
    } finally {
      setValidatingToken(false)
    }
  }, [showToast])

  // 5. Inisialisasi Scanner Kamera saat di step 'scan'
  useEffect(() => {
    if (!isKioskLoggedIn || status !== 'ACTIVE' || boothStep !== 'scan') {
      setCameraActive(false)
      return undefined
    }

    let isSubscribed = true

    async function initScanner() {
      try {
        const { Html5Qrcode } = await import('html5-qrcode')
        if (!isSubscribed || !readerRef.current) return

        readerRef.current.innerHTML = ''
        const scanner = new Html5Qrcode(readerRef.current.id)
        scannerRef.current = scanner

        await scanner.start(
          { facingMode: 'environment' },
          { fps: 12, qrbox: { width: 280, height: 280 } },
          (decodedText) => {
            if (!isSubscribed) return
            isSubscribed = false
            const activeScanner = scannerRef.current
            scannerRef.current = null
            setCameraActive(false)
            Promise.resolve(activeScanner?.stop())
              .then(() => activeScanner?.clear())
              .catch(() => {})
              .finally(() => {
                handleValidateToken(decodedText, true)
              })
          },
          () => {} // scan failure frame - ignore
        )

        if (isSubscribed) {
          setCameraActive(true)
          setCameraError('')
        }
      } catch {
        if (isSubscribed) {
          setCameraActive(false)
          setCameraError('Kamera tidak dapat diakses atau izin ditolak. Silakan gunakan input token manual di bawah.')
        }
      }
    }

    initScanner()

    return () => {
      isSubscribed = false
      clearTimeout(scanRestartTimerRef.current)
      if (scannerRef.current) {
        const activeScanner = scannerRef.current
        scannerRef.current = null
        Promise.resolve(activeScanner.stop())
          .then(() => activeScanner.clear())
          .catch(() => {})
      }
    }
  }, [isKioskLoggedIn, status, boothStep, scanRestartKey, handleValidateToken])

  // 6. Eksekusi Pencoblosan
  async function handleVote() {
    if (!activeToken || !selectedCand || votingBusy) return

    setVotingBusy(true)
    try {
      await electionApi.castVote(activeToken.token, selectedCand)
      setConfirmOpen(false)
      setBoothStep('success')
      showToast('Hak suara berhasil dicatat secara sah & rahasia!', 'success')

      // Hitung mundur otomatis 5 detik untuk looping pemilih berikutnya
      let currentSec = 5
      setCountdown(5)
      clearInterval(resetTimerRef.current)
      resetTimerRef.current = setInterval(() => {
        currentSec -= 1
        setCountdown(currentSec)
        if (currentSec <= 0) {
          clearInterval(resetTimerRef.current)
          resetToNextVoter()
        }
      }, 1000)
    } catch (err) {
      showToast(err.response?.data?.message || err.message || 'Gagal mengirim suara.', 'error')
    } finally {
      setVotingBusy(false)
    }
  }

  // --- TAMPILAN 1: GATE LOGIN KIOSK ---
  if (!isKioskLoggedIn) {
    return (
      <div className="kiosk-wrapper">
        <header className="kiosk-topbar">
          <div className="kiosk-brand">
            <img src="/logo-kpu-banyumas.png" alt="Logo KPU" width="40" height="40" />
            <div>
              <strong>KIOSK Bilik Suara</strong>
              <span>KPU Kabupaten Banyumas</span>
            </div>
          </div>
        </header>

        <main className="kiosk-container">
          <div className="kiosk-card glass" style={{ maxWidth: '440px', margin: '40px auto' }}>
            <div style={{ textAlign: 'center', marginBottom: '20px' }}>
              <div className="state-icon" style={{ margin: '0 auto 12px', background: 'rgba(128,0,32,0.1)', color: 'var(--primary)', width: '60px', height: '60px', borderRadius: '50%', display: 'grid', placeItems: 'center', fontSize: '24px' }}>
                <i className="fa-solid fa-lock"></i>
              </div>
              <h1 style={{ fontSize: '22px', margin: '0 0 6px', color: 'var(--navy)' }}>Aktivasi Bilik Suara</h1>
              <p className="muted" style={{ fontSize: '14px', margin: 0 }}>
                Masukkan akun KIOSK (<code>booth1_{'{npsn}'}</code> s.d. <code>booth10_{'{npsn}'}</code>) untuk membuka perangkat bilik ini.
              </p>
            </div>

            {loginError && (
              <div className="alert alert-danger" role="alert" style={{ marginBottom: '16px' }}>
                <i className="fa-solid fa-circle-exclamation"></i>
                <span>{loginError}</span>
              </div>
            )}

            <form onSubmit={handleKioskLogin} noValidate>
              <div className="field">
                <label htmlFor="kiosk-user">Username KIOSK</label>
                <div className="input-wrap">
                  <i className="fa-solid fa-desktop"></i>
                  <input
                    id="kiosk-user"
                    type="text"
                    placeholder="Contoh: booth1_20301122"
                    value={loginForm.username}
                    onChange={(e) => setLoginForm({ ...loginForm, username: e.target.value })}
                    required
                  />
                </div>
              </div>

              <div className="field">
                <label htmlFor="kiosk-pass">Kata Sandi</label>
                <div className="input-wrap">
                  <i className="fa-solid fa-key"></i>
                  <input
                    id="kiosk-pass"
                    type="password"
                    placeholder="Masukkan password KIOSK"
                    value={loginForm.password}
                    onChange={(e) => setLoginForm({ ...loginForm, password: e.target.value })}
                    required
                  />
                </div>
              </div>

              <button className="btn btn-primary btn-block" type="submit" disabled={loginLoading} style={{ marginTop: '20px' }}>
                {loginLoading ? (
                  <><span className="spinner"></span> <span>Mengaktifkan KIOSK...</span></>
                ) : (
                  <><i className="fa-solid fa-power-off"></i> <span>Aktifkan Bilik Suara</span></>
                )}
              </button>
            </form>
          </div>
        </main>
      </div>
    )
  }

  // --- TAMPILAN 2: STATUS PEMILU BUKAN ACTIVE ---
  if (status !== 'ACTIVE') {
    return (
      <div className="kiosk-wrapper">
        <header className="kiosk-topbar">
          <div className="kiosk-brand">
            <img src="/logo-kpu-banyumas.png" alt="Logo KPU" width="40" height="40" />
            <div>
              <strong>{session.name || 'KIOSK Bilik Suara'}</strong>
              <span>{schoolName ? `${schoolName} · KPU Kab. Banyumas` : 'KPU Kabupaten Banyumas'}</span>
            </div>
          </div>
        </header>

        <main className="kiosk-container" style={{ display: 'grid', placeItems: 'center', minHeight: 'calc(100vh - 120px)' }}>
          <div className="kiosk-card glass" style={{ maxWidth: '600px', textAlign: 'center', padding: '40px 32px' }}>
            <div style={{ width: '70px', height: '70px', borderRadius: '50%', background: 'rgba(201,162,74,0.18)', color: 'var(--gold)', margin: '0 auto 16px', display: 'grid', placeItems: 'center', fontSize: '32px' }}>
              <i className="fa-solid fa-hourglass-half"></i>
            </div>
            <h1 style={{ fontSize: '24px', margin: '0 0 10px', color: 'var(--navy)' }}>Menunggu Sesi Pemungutan Suara</h1>
            <p className="muted" style={{ fontSize: '15px', lineHeight: 1.5, marginBottom: '24px' }}>
              Status pemilihan saat ini: <strong>{status}</strong>.<br />
              Bilik Suara akan otomatis aktif setelah panitia membuka sesi pemungutan suara (status <strong>ACTIVE</strong>).
            </p>
            {schedule.start_time && (
              <div className="alert alert-info" style={{ display: 'inline-flex', textAlign: 'left' }}>
                <i className="fa-solid fa-calendar-days"></i>
                <span>Jadwal Pemungutan: {formatDate(schedule.start_time)} {schedule.end_time ? `s.d. ${formatDate(schedule.end_time)}` : ''}</span>
              </div>
            )}
            <div style={{ marginTop: '24px' }}>
              <button className="btn btn-ghost" type="button" onClick={loadElectionStatus} disabled={statusLoading}>
                <i className="fa-solid fa-rotate"></i> Periksa Status Sekarang
              </button>
            </div>
          </div>
        </main>
      </div>
    )
  }

  // --- TAMPILAN 3: KIOSK AKTIF (LOOPING CYCLE) ---
  return (
    <div className="kiosk-wrapper">
      {/* Topbar Bersih Khusus Kiosk */}
      <header className="kiosk-topbar">
        <div className="kiosk-brand">
          <img src="/logo-kpu-banyumas.png" alt="Logo KPU" width="40" height="40" />
          <div>
            <strong>{session.name || 'KIOSK Bilik Suara'}</strong>
            <span>{schoolName || 'Pemilihan Ketua OSIS'} · KPU Kab. Banyumas</span>
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <span className="badge tone-success">
            <i className="fa-solid fa-circle-dot"></i> BILIK AKTIF
          </span>
        </div>
      </header>

      <main className="kiosk-container">
        {/* STEP A: SCANNER KAMERA OTOMATIS */}
        {boothStep === 'scan' && (
          <div className="kiosk-scan-view">
            <div className="kiosk-scan-card glass">
              <div className="kiosk-scan-header">
                <h2>Arahkan QR Code Pemilih ke Kamera</h2>
                <p>Tunjukkan QR Code hasil verifikasi dari layar ponsel atau cetakan Anda ke arah kamera.</p>
              </div>

              {tokenAlert && (
                <div className="alert alert-danger" role="alert" style={{ marginBottom: '16px' }}>
                  <i className="fa-solid fa-circle-exclamation"></i>
                  <span>{tokenAlert}</span>
                </div>
              )}

              {/* Viewport Kamera */}
              <div className="kiosk-camera-box">
                <div id="kiosk-qr-reader" ref={readerRef} className="kiosk-camera-viewport"></div>
                {!cameraActive && !cameraError && (
                  <div className="kiosk-camera-status">
                    <span className="spinner"></span>
                    <span>{validatingToken ? 'Memeriksa token...' : 'Menyiapkan kamera...'}</span>
                  </div>
                )}
                {cameraActive && (
                  <div className="kiosk-scan-overlay">
                    <div className="kiosk-scan-target">
                      <span className="t-tl"></span>
                      <span className="t-tr"></span>
                      <span className="t-bl"></span>
                      <span className="t-br"></span>
                      <div className="kiosk-scan-laser"></div>
                    </div>
                  </div>
                )}
              </div>

              {cameraError && (
                <div className="alert alert-warning" style={{ marginTop: '14px', fontSize: '13.5px' }}>
                  <i className="fa-solid fa-triangle-exclamation"></i>
                  <span>{cameraError}</span>
                </div>
              )}

              {/* Preventif: Tombol Input Token Manual */}
              <div className="kiosk-preventive-action">
                <button
                  className="btn btn-ghost btn-block"
                  type="button"
                  onClick={() => {
                    setBoothStep('manual')
                    setTokenAlert('')
                  }}
                >
                  <i className="fa-solid fa-keyboard"></i> Kamera Terkendala? Masukkan Kode Token Manual
                </button>
              </div>
            </div>
          </div>
        )}

        {/* STEP B: INPUT TOKEN MANUAL (FALLBACK PREVENTIF) */}
        {boothStep === 'manual' && (
          <div className="kiosk-manual-view">
            <div className="kiosk-card glass" style={{ maxWidth: '520px', margin: '20px auto' }}>
              <div style={{ textAlign: 'center', marginBottom: '18px' }}>
                <h2 style={{ fontSize: '22px', margin: '0 0 6px', color: 'var(--navy)' }}>Input Token Manual</h2>
                <p className="muted" style={{ fontSize: '14px', margin: 0 }}>
                  Ketik 6 karakter kode token pemilihan yang Anda peroleh saat verifikasi.
                </p>
              </div>

              {tokenAlert && (
                <div className="alert alert-danger" role="alert" style={{ marginBottom: '16px' }}>
                  <i className="fa-solid fa-circle-exclamation"></i>
                  <span>{tokenAlert}</span>
                </div>
              )}

              <form onSubmit={(e) => { e.preventDefault(); handleValidateToken(tokenInput) }} noValidate>
                <div className="field">
                  <label htmlFor="manual-token">Kode Token</label>
                  <div className="input-wrap">
                    <i className="fa-solid fa-key"></i>
                    <input
                      id="manual-token"
                      type="text"
                      autoFocus
                      placeholder="TKN-XXXXXX"
                      maxLength={10}
                      spellCheck={false}
                      style={{ textTransform: 'uppercase', fontFamily: 'monospace', fontWeight: 800, letterSpacing: '0.12em', fontSize: '20px', textAlign: 'center' }}
                      value={tokenInput}
                      onChange={(e) => setTokenInput(e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 10))}
                    />
                  </div>
                  <p className="field-hint">Contoh: <code>TKN-A2B3C4</code> atau cukup ketik <code>A2B3C4</code>.</p>
                </div>

                <div className="btn-row" style={{ marginTop: '20px' }}>
                  <button
                    className="btn btn-ghost"
                    type="button"
                    onClick={() => {
                      setBoothStep('scan')
                      setTokenAlert('')
                    }}
                  >
                    <i className="fa-solid fa-camera"></i> Kembali ke Kamera
                  </button>
                  <button className="btn btn-primary" type="submit" disabled={validatingToken}>
                    {validatingToken ? (
                      <><span className="spinner"></span> <span>Memeriksa...</span></>
                    ) : (
                      <><i className="fa-solid fa-arrow-right"></i> <span>Buka Surat Suara</span></>
                    )}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* STEP C: SURAT SUARA ELEKTRONIK */}
        {boothStep === 'ballot' && activeToken && (
          <div className="kiosk-ballot-view">
            <div className="ballot-container">
              <div className="ballot-header">
                <div className="ballot-title">
                  <h2>Surat Suara Elektronik</h2>
                  <p>Sentuh tombol <strong>PILIH PASLON</strong> pada pasangan calon pilihan Anda.</p>
                </div>
                <div className="voter-badge-chip">
                  <small className="muted">Pemilih Terverifikasi</small>
                  <strong>{activeToken.voterName || 'Pemilih'}</strong>
                  <span className="muted" style={{ fontSize: '12px' }}>Kelas {activeToken.classLabel || '-'}</span>
                </div>
              </div>

              <div className="ballot-grid">
                {candidates.map((c) => (
                  <article key={c.number} className="ballot-card">
                    <div className="ballot-card-top">
                      <img src={c.photo_url || candidatePhoto(c)} alt={`Foto Paslon ${c.number}`} width="400" height="400" loading="lazy" />
                      <span className="ballot-no">{String(c.number).padStart(2, '0')}</span>
                    </div>
                    <div className="ballot-card-body">
                      <div className="ballot-pair">
                        <div>
                          <span className="ballot-pair-role">Calon Ketua</span>
                          <div className="ballot-pair-name">{c.chair}</div>
                          <div className="ballot-pair-class">Kelas {c.chairClass}</div>
                        </div>
                        <div>
                          <span className="ballot-pair-role">Calon Wakil Ketua</span>
                          <div className="ballot-pair-name">{c.viceChair}</div>
                          <div className="ballot-pair-class">Kelas {c.viceClass}</div>
                        </div>
                      </div>
                      <p className="ballot-vision"><strong>Visi:</strong> {c.vision}</p>
                      <button className="btn btn-ghost btn-sm" type="button" onClick={() => setCandDetailOpen(c)}>
                        <i className="fa-solid fa-file-lines"></i> Visi &amp; Misi Lengkap
                      </button>
                      <button
                        className="btn-vote btn"
                        type="button"
                        onClick={() => {
                          setSelectedCand(c.id)
                          setConfirmOpen(true)
                        }}
                      >
                        <i className="fa-solid fa-check-to-slot"></i> PILIH PASLON {String(c.number).padStart(2, '0')}
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* STEP D: LAYAR SUKSES SINGKAT & AUTO LOOPING */}
        {boothStep === 'success' && (
          <div className="kiosk-success-view">
            <div className="kiosk-card glass" style={{ maxWidth: '580px', margin: '40px auto', textAlign: 'center', padding: '48px 36px' }}>
              <div style={{ width: '84px', height: '84px', borderRadius: '50%', background: 'rgba(22,163,106,0.15)', color: 'var(--success)', margin: '0 auto 18px', display: 'grid', placeItems: 'center', fontSize: '42px', animation: 'pop 0.4s ease' }}>
                <i className="fa-solid fa-check"></i>
              </div>
              <h1 style={{ fontSize: '28px', margin: '0 0 10px', color: 'var(--navy)' }}>Suara Anda Berhasil Disimpan!</h1>
              <p className="muted" style={{ fontSize: '16px', lineHeight: 1.5, margin: '0 0 24px' }}>
                Terima kasih atas partisipasi Anda dalam pemilihan digital yang <strong>LUBERJURDIL</strong>. Kerahasiaan pilihan Anda terjamin aman.
              </p>

              <div className="kiosk-loop-timer">
                <span>Bilik suara akan siap untuk pemilih berikutnya dalam</span>
                <strong className="kiosk-countdown-number">{countdown}</strong>
                <span>detik</span>
              </div>

              <div style={{ marginTop: '24px' }}>
                <button className="btn btn-primary" type="button" onClick={resetToNextVoter}>
                  <i className="fa-solid fa-forward"></i> Lanjut Sekarang (Pemilih Berikutnya)
                </button>
              </div>
            </div>
          </div>
        )}
      </main>

      {/* Modal Konfirmasi Pilihan Paslon */}
      {confirmOpen && selectedCand && (() => {
        const cand = candidates.find((c) => c.id === selectedCand)
        if (!cand) return null
        return (
          <div className="confirm-dlg-back" role="dialog" aria-modal="true" aria-labelledby="confirmKioskTitle">
            <div className="confirm-dlg" style={{ maxWidth: '500px' }}>
              <span className="c-badge">Paslon Nomor {String(cand.number).padStart(2, '0')}</span>
              <h2 id="confirmKioskTitle" style={{ fontSize: '22px', margin: '12px 0 6px', color: 'var(--navy)' }}>Konfirmasi Pilihan Anda</h2>
              <p className="muted" style={{ fontSize: '14.5px', marginBottom: '16px' }}>
                Pastikan pilihan Anda sudah benar sebelum dikirimkan ke kotak suara digital.
              </p>
              <div className="confirm-cand-info" style={{ textAlign: 'left', marginBottom: '16px' }}>
                <strong style={{ fontSize: '17px', color: 'var(--navy)', display: 'block' }}>{cand.chair} &amp; {cand.viceChair}</strong>
                <span className="muted" style={{ fontSize: '13px' }}>Ketua: Kelas {cand.chairClass} • Wakil: Kelas {cand.viceClass}</span>
              </div>
              <div className="alert alert-warning" style={{ fontSize: '13px', textAlign: 'left', marginBottom: '20px' }}>
                <i className="fa-solid fa-triangle-exclamation"></i>
                <span>Pilihan bersifat <strong>final</strong> dan tidak dapat diubah kembali setelah dikirimkan.</span>
              </div>
              <div className="btn-row">
                <button className="btn btn-ghost" type="button" disabled={votingBusy} onClick={() => { setConfirmOpen(false); setSelectedCand(null) }}>
                  Batal / Ganti
                </button>
                <button className="btn btn-primary" type="button" disabled={votingBusy} onClick={handleVote}>
                  {votingBusy ? (
                    <><span className="spinner"></span> <span>Mengirim...</span></>
                  ) : (
                    <><i className="fa-solid fa-check-to-slot"></i> <span>Ya, Masukkan Suara</span></>
                  )}
                </button>
              </div>
            </div>
          </div>
        )
      })()}

      {/* Modal Detail Visi Misi Kandidat */}
      {candDetailOpen && (
        <div className="modal-backdrop open" onClick={(e) => { if (e.target === e.currentTarget) setCandDetailOpen(null) }}>
          <div className="modal" role="dialog" aria-modal="true" style={{ maxWidth: '640px', padding: '28px', position: 'relative', maxHeight: '90vh', overflowY: 'auto', borderRadius: '24px', background: '#fff' }}>
            <button style={{ position: 'absolute', top: '16px', right: '16px', width: '38px', height: '38px', borderRadius: '10px', border: '0', background: 'rgba(61,8,8,.08)', cursor: 'pointer' }} onClick={() => setCandDetailOpen(null)}>
              <i className="fa-solid fa-xmark"></i>
            </button>
            <div style={{ textAlign: 'center', marginBottom: '16px' }}>
              <span className="badge tone-info" style={{ fontSize: '14px', padding: '6px 14px' }}>Nomor Urut {String(candDetailOpen.number).padStart(2, '0')}</span>
              <h2 style={{ margin: '10px 0 4px', fontSize: '22px', color: 'var(--navy)' }}>{candDetailOpen.chair} &amp; {candDetailOpen.viceChair}</h2>
              <p className="muted" style={{ fontSize: '14px' }}>Kelas {candDetailOpen.chairClass} &amp; Kelas {candDetailOpen.viceClass}</p>
            </div>
            <div style={{ marginBottom: '14px' }}>
              <h3 style={{ fontSize: '16px', marginBottom: '4px' }}><i className="fa-solid fa-eye" style={{ color: 'var(--primary)' }}></i> Visi</h3>
              <p style={{ fontSize: '14.5px', color: '#333' }}>{candDetailOpen.vision}</p>
            </div>
            <div style={{ marginBottom: '14px' }}>
              <h3 style={{ fontSize: '16px', marginBottom: '6px' }}><i className="fa-solid fa-bullseye" style={{ color: 'var(--primary)' }}></i> Misi</h3>
              <ol style={{ paddingLeft: '1.2em', fontSize: '14px', color: '#333' }}>
                {candDetailOpen.missions.map((m, i) => <li key={i} style={{ marginBottom: '5px' }}>{m}</li>)}
              </ol>
            </div>
            <div style={{ marginBottom: '20px' }}>
              <h3 style={{ fontSize: '16px', marginBottom: '6px' }}><i className="fa-solid fa-list-check" style={{ color: 'var(--primary)' }}></i> Program Unggulan</h3>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                {(candDetailOpen.programs || []).map((p, i) => <span key={i} className="badge tone-warning">{p}</span>)}
              </div>
            </div>
            <button
              className="btn btn-primary btn-block"
              type="button"
              onClick={() => {
                const id = candDetailOpen.id
                setCandDetailOpen(null)
                setSelectedCand(id)
                setConfirmOpen(true)
              }}
            >
              <i className="fa-solid fa-check-to-slot"></i> Pilih Pasangan Calon Ini
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
