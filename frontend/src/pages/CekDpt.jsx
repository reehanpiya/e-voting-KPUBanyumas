import { useState, useEffect, useRef, useCallback } from 'react'
import { Link } from 'react-router-dom'
import { QRCodeSVG } from 'qrcode.react'
import Layout from '../components/Layout'
import { useToast } from '../components/Toast'
import { electionApi } from '../services/api'
import {
  validateNisn, validateDob,
  getLockRemainingSeconds, registerFailedAttempt, resetAttempts,
} from '../store/store'

function validateSearchName(value) {
  const clean = value.replace(/\s+/g, ' ').trim()
  if (!clean) return 'Nama pemilih wajib diisi.'
  if (clean.length < 3) return 'Masukkan minimal 3 huruf nama pemilih.'
  return ''
}

export default function CekDpt() {
  const showToast = useToast()

  // Pencarian nama DPT
  const [queryName, setQueryName] = useState('')
  const [nameEdited, setNameEdited] = useState(false)
  const [nameError, setNameError] = useState('')
  const [searching, setSearching] = useState(false)
  const [searchAlert, setSearchAlert] = useState('')
  const [searchResult, setSearchResult] = useState(null)
  const [totalVoters, setTotalVoters] = useState(0)

  // Dialog wajib verifikasi (NISN + DD/MM/YYYY -> QR + Token)
  const dialogRef = useRef(null)
  const searchInputRef = useRef(null)
  const nisnInputRef = useRef(null)
  const dobInputRef = useRef(null)
  const qrContainerRef = useRef(null)
  const lockTimerRef = useRef(null)

  const [selectedVoter, setSelectedVoter] = useState(null)
  const [nisn, setNisn] = useState('')
  const [dob, setDob] = useState('')
  const [nisnEdited, setNisnEdited] = useState(false)
  const [dobEdited, setDobEdited] = useState(false)
  const [nisnError, setNisnError] = useState('')
  const [dobError, setDobError] = useState('')
  const [verifying, setVerifying] = useState(false)
  const [verifyAlert, setVerifyAlert] = useState('')
  const [verifyResult, setVerifyResult] = useState(null)
  const [lockRemaining, setLockRemaining] = useState(() => getLockRemainingSeconds())

  const syncLock = useCallback(() => {
    const remaining = getLockRemainingSeconds()
    setLockRemaining(remaining)
    clearInterval(lockTimerRef.current)
    if (remaining > 0) {
      lockTimerRef.current = setInterval(() => {
        const next = getLockRemainingSeconds()
        setLockRemaining(next)
        if (next <= 0) clearInterval(lockTimerRef.current)
      }, 1000)
    }
  }, [])

  useEffect(() => {
    if (getLockRemainingSeconds() > 0) {
      lockTimerRef.current = setInterval(() => {
        const next = getLockRemainingSeconds()
        setLockRemaining(next)
        if (next <= 0) clearInterval(lockTimerRef.current)
      }, 1000)
    }
    Promise.allSettled([electionApi.turnout()]).then(([turnout]) => {
      if (turnout.status === 'fulfilled') setTotalVoters(Number(turnout.value.total_dpt) || 0)
    })
    return () => clearInterval(lockTimerRef.current)
  }, [])

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog || !selectedVoter) return
    if (!dialog.open) dialog.showModal()
    const st = searchResult?.electionStatus
    if ((st === 'SETUP' || st === 'ACTIVE') && !verifyResult) {
      nisnInputRef.current?.focus()
    }
  }, [selectedVoter, searchResult?.electionStatus, verifyResult])

  function resetVerifyFields() {
    setNisn('')
    setDob('')
    setNisnEdited(false)
    setDobEdited(false)
    setNisnError('')
    setDobError('')
    setVerifyAlert('')
    setVerifyResult(null)
  }

  function openVerifyDialog(voter) {
    resetVerifyFields()
    setSelectedVoter(voter)
  }

  function closeVerifyDialog() {
    const dialog = dialogRef.current
    if (dialog?.open) dialog.close()
  }

  function handleDialogClose() {
    if (dialogRef.current) dialogRef.current.returnValue = ''
    setSelectedVoter(null)
    resetVerifyFields()
    // Reset halaman pencarian sepenuhnya agar tidak ada riwayat antar siswa
    setSearchResult(null)
    setQueryName('')
    setNameEdited(false)
    setNameError('')
    setSearchAlert('')
    setTimeout(() => searchInputRef.current?.focus(), 50)
  }

  function handleNameInput(e) {
    const value = e.target.value
    setQueryName(value)
    setNameEdited(true)
    if (nameError && !validateSearchName(value)) setNameError('')
  }

  async function handleSearchSubmit(e) {
    e.preventDefault()
    const err = validateSearchName(queryName)
    setNameError(err)
    if (err) {
      showToast('Periksa kembali nama yang dimasukkan.', 'warning')
      searchInputRef.current?.focus()
      return
    }

    setSearching(true)
    setSearchAlert('')
    setSearchResult(null)
    try {
      const response = await electionApi.checkDpt(queryName.replace(/\s+/g, ' ').trim())
      const voters = response?.voters || []
      const electionStatus = response?.election?.status || 'READY'
      setSearchResult({
        voters,
        electionStatus,
        schoolName: response?.election?.school_name || '',
      })

      if (voters.length === 1 && !voters[0].has_voted) {
        openVerifyDialog(voters[0])
      }
    } catch (error) {
      setSearchAlert(error.response?.data?.message || error.message || 'Pencarian DPT gagal diproses.')
    } finally {
      setSearching(false)
    }
  }

  function handleNisnInput(e) {
    const v = e.target.value.replace(/\D/g, '').slice(0, 10)
    setNisn(v)
    setNisnEdited(true)
    if (nisnError && !validateNisn(v)) setNisnError('')
  }

  function handleDobInput(e) {
    const digits = e.target.value.replace(/\D/g, '').slice(0, 8)
    const parts = [digits.slice(0, 2), digits.slice(2, 4), digits.slice(4, 8)].filter(Boolean)
    const formatted = parts.join('/')
    setDob(formatted)
    setDobEdited(true)
    if (dobError && !validateDob(formatted)) setDobError('')
  }

  async function handleVerifySubmit(e) {
    e.preventDefault()
    if (!selectedVoter || lockRemaining > 0) return

    const ne = validateNisn(nisn)
    const de = validateDob(dob)
    setNisnError(ne)
    setDobError(de)
    if (ne || de) {
      showToast('Periksa kembali NISN dan tanggal lahir.', 'warning')
      if (ne) nisnInputRef.current?.focus()
      else dobInputRef.current?.focus()
      return
    }

    setVerifying(true)
    setVerifyAlert('')
    try {
      const data = await electionApi.verifyVoter(nisn, dob, selectedVoter.id)
      resetAttempts()
      setVerifyResult({
        name: data.voter?.name || selectedVoter.name,
        classLabel: data.voter?.class || selectedVoter.class,
        token: data.token,
      })
      showToast('Verifikasi berhasil! QR Code & token siap digunakan.', 'success')
    } catch (error) {
      registerFailedAttempt()
      const message = error.response?.data?.message || error.message || 'Data verifikasi tidak sesuai.'
      setVerifyAlert(message)
      if (error.response?.status >= 500) showToast('Layanan verifikasi sedang bermasalah. Coba lagi.', 'error')
    } finally {
      setVerifying(false)
      syncLock()
    }
  }

  function downloadQr() {
    const svg = qrContainerRef.current?.querySelector('svg')
    if (!svg || !verifyResult?.token) {
      showToast('QR Code belum siap untuk diunduh.', 'error')
      return
    }
    try {
      const svgData = new XMLSerializer().serializeToString(svg)
      const svgBlob = new Blob([svgData], { type: 'image/svg+xml;charset=utf-8' })
      const url = URL.createObjectURL(svgBlob)
      const img = new Image()
      img.onload = () => {
        const size = 600
        const pad = 56
        const footerH = 92
        const canvas = document.createElement('canvas')
        canvas.width = size
        canvas.height = size + footerH
        const ctx = canvas.getContext('2d')
        if (!ctx) {
          URL.revokeObjectURL(url)
          showToast('Gagal menyiapkan gambar QR.', 'error')
          return
        }
        ctx.fillStyle = '#FFFFFF'
        ctx.fillRect(0, 0, canvas.width, canvas.height)
        ctx.drawImage(img, pad, pad, size - pad * 2, size - pad * 2)

        ctx.fillStyle = '#3D0808'
        ctx.textAlign = 'center'
        ctx.font = 'bold 26px system-ui, -apple-system, sans-serif'
        ctx.fillText(verifyResult.name, canvas.width / 2, size + 16)
        ctx.fillStyle = '#6B7280'
        ctx.font = '600 22px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'
        ctx.fillText(verifyResult.token, canvas.width / 2, size + 54)

        URL.revokeObjectURL(url)
        const pngUrl = canvas.toDataURL('image/png')
        const a = document.createElement('a')
        const safeName = (verifyResult.name || 'pemilih')
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, '')
        a.href = pngUrl
        a.download = `qr-pemilih-${safeName || 'pemilih'}-${verifyResult.token}.png`
        document.body.appendChild(a)
        a.click()
        document.body.removeChild(a)
        showToast('QR Code berhasil diunduh ke perangkat.', 'success')
      }
      img.onerror = () => {
        URL.revokeObjectURL(url)
        showToast('Gagal mengonversi QR Code ke gambar.', 'error')
      }
      img.src = url
    } catch {
      showToast('Gagal mengunduh QR Code.', 'error')
    }
  }

  const electionStatus = searchResult?.electionStatus || 'READY'
  const canVerify = electionStatus === 'SETUP' || electionStatus === 'ACTIVE'
  const isVotingEnded = ['CLOSED', 'FINALIZED', 'PUBLISHED', 'CLEANUP'].includes(electionStatus)

  return (
    <Layout>
      <nav className="container crumbs" aria-label="Posisi halaman">
        <Link to="/"><i className="fa-solid fa-arrow-left"></i> Beranda</Link>
        <span className="sep">/</span>
        <span aria-current="page">Cek DPT &amp; Verifikasi</span>
      </nav>
      <section className="container page-head reveal">
        <div className="eyebrow"><i className="fa-solid fa-id-card"></i> Daftar Pemilih Tetap</div>
        <h1>Cek Nama di DPT &amp; Verifikasi Pemilih</h1>
        <p>Cari nama Anda terlebih dahulu. Jika terdaftar, lanjutkan verifikasi dengan NISN dan tanggal lahir untuk memperoleh QR Code pemilihan.</p>
      </section>

      <section className="container section" style={{ paddingTop: '12px' }}>
        <div className="two-col">
          <div className="reveal in">
            <div className="form-card glass">
              <h2>Cari Nama Pemilih</h2>
              <p>Masukkan nama lengkap atau sebagian nama sesuai data siswa sekolah.</p>
              {searchAlert && (
                <div className="alert alert-danger" role="alert">
                  <i className="fa-solid fa-circle-exclamation"></i>
                  <span>{searchAlert}</span>
                </div>
              )}
              <search>
                <form onSubmit={handleSearchSubmit} noValidate>
                  <div className="field">
                    <label htmlFor="voterName">Nama Pemilih <span aria-hidden="true">*</span></label>
                    <p id="voterName-hint" className="field-hint" style={{ marginTop: 0, marginBottom: '6px' }}>Minimal 3 huruf nama siswa.</p>
                    <div className="input-wrap">
                      <i className="fa-solid fa-user"></i>
                      <input
                        ref={searchInputRef}
                        id="voterName" name="name" type="search"
                        autoComplete="name" placeholder="Contoh: Ahmad Fauzi"
                        minLength={3} maxLength={100} required
                        value={queryName} onChange={handleNameInput}
                        onBlur={() => { if (nameEdited) setNameError(validateSearchName(queryName)) }}
                        className={nameError ? 'invalid' : ''}
                        aria-invalid={nameError ? 'true' : 'false'}
                        aria-describedby={nameError ? 'voterName-hint voterName-error' : 'voterName-hint'}
                      />
                    </div>
                    {nameError && <p id="voterName-error" className="field-error show" role="alert">{nameError}</p>}
                  </div>
                  <button className="btn btn-primary btn-block" type="submit" disabled={searching}>
                    {searching ? <><span className="spinner"></span> <span>Mencari di DPT...</span></> : <><i className="fa-solid fa-magnifying-glass"></i> <span>Cek Nama di DPT</span></>}
                  </button>
                </form>
              </search>
            </div>

            {searchResult && searchResult.voters.length > 0 && (
              <div className="dpt-matches" aria-live="polite">
                {searchResult.voters.length > 1 && (
                  <div className="alert alert-info" style={{ marginBottom: 0 }}>
                    <i className="fa-solid fa-users"></i>
                    <span>Ditemukan {searchResult.voters.length} nama yang cocok. Pilih nama dan kelas Anda untuk verifikasi.</span>
                  </div>
                )}
                {searchResult.voters.map((voter) => (
                  <article key={voter.id} className="dpt-match-card glass">
                    <div className="dpt-match-info">
                      <strong>{voter.name}</strong>
                      <span>Kelas {voter.class}</span>
                    </div>
                    <div className="dpt-match-actions">
                      {voter.has_voted ? (
                        <span className="badge tone-info"><i className="fa-solid fa-check-double"></i> Sudah Memilih</span>
                      ) : (
                        <>
                          <span className="badge tone-success"><i className="fa-solid fa-circle-check"></i> Terdaftar di DPT</span>
                          <button className="btn btn-primary btn-sm" type="button" onClick={() => openVerifyDialog(voter)}>
                            <i className="fa-solid fa-shield-halved"></i> Verifikasi
                          </button>
                        </>
                      )}
                    </div>
                  </article>
                ))}
              </div>
            )}

            {searchResult && searchResult.voters.length === 0 && (
              <div className="result-card glass" style={{ marginTop: '18px' }}>
                <div className="result-icon no"><i className="fa-solid fa-user-slash"></i></div>
                <h3>Nama Tidak Ditemukan</h3>
                <p>Kami tidak menemukan nama tersebut di dalam Daftar Pemilih Tetap. Periksa kembali ejaan nama Anda atau hubungi panitia sekolah.</p>
                <button
                  className="btn btn-ghost btn-block"
                  type="button"
                  style={{ marginTop: '20px' }}
                  onClick={() => { setSearchResult(null); setQueryName(''); setNameEdited(false); setNameError(''); searchInputRef.current?.focus() }}
                >
                  <i className="fa-solid fa-rotate-left"></i> Cari Nama Lain
                </button>
              </div>
            )}
          </div>

          <aside className="side-card glass reveal in">
            <h3>Alur Cek DPT &amp; Verifikasi</h3>
            <ul>
              <li><i className="fa-solid fa-magnifying-glass"></i><span>Ketik nama Anda untuk mengecek apakah sudah terdaftar di DPT (saat ini menampung <strong>{totalVoters.toLocaleString('id-ID')} siswa</strong>).</span></li>
              <li><i className="fa-solid fa-shield-halved"></i><span>Jika nama ditemukan, wajib verifikasi menggunakan <strong>NISN (10 digit)</strong> dan <strong>Tanggal Lahir (DD/MM/YYYY)</strong>.</span></li>
              <li><i className="fa-solid fa-qrcode"></i><span>Setelah terverifikasi (sebelum maupun saat hari pemungutan), QR Code dan Token langsung diterbitkan untuk dipindai di Kiosk saat bilik suara dibuka.</span></li>
              <li><i className="fa-solid fa-lock"></i><span>Demi keamanan, verifikasi dikunci sementara selama 30 detik setelah 5 kali percobaan gagal.</span></li>
            </ul>
          </aside>
        </div>
      </section>

      <dialog
        ref={dialogRef}
        className="verify-dialog"
        aria-labelledby="verifyDialogTitle"
        onClose={handleDialogClose}
      >
        <button
          className="verify-dialog-close"
          type="button"
          aria-label="Tutup popup verifikasi"
          onClick={closeVerifyDialog}
        >
          <i className="fa-solid fa-xmark"></i>
        </button>

        {selectedVoter && !verifyResult && (
          <>
            <div className="verify-dialog-head">
              <span className="badge tone-success"><i className="fa-solid fa-circle-check"></i> Terdaftar di DPT</span>
              <h1 id="verifyDialogTitle" className="verify-dialog-title">Nama Anda Terdaftar Sebagai Pemilih, Silakan Lakukan Verifikasi</h1>
              <p className="verify-dialog-sub">Masukkan NISN dan tanggal lahir yang sesuai dengan data DPT untuk mendapatkan QR Code dan Token.</p>
            </div>

            <div className="verify-voter-chip">
              <div>
                <strong>{selectedVoter.name}</strong>
                <span>Kelas {selectedVoter.class}</span>
              </div>
              <span className="badge tone-info">Belum Memilih</span>
            </div>

            {lockRemaining > 0 && (
              <div className="alert alert-danger" role="alert">
                <i className="fa-solid fa-lock"></i>
                <span>Terlalu banyak percobaan gagal. Coba lagi dalam {lockRemaining} detik.</span>
              </div>
            )}
            {verifyAlert && (
              <div className="alert alert-danger" role="alert">
                <i className="fa-solid fa-circle-exclamation"></i>
                <span>{verifyAlert}</span>
              </div>
            )}
            {electionStatus === 'SETUP' && (
              <div className="alert alert-info" role="status">
                <i className="fa-solid fa-circle-info"></i>
                <span>Sesi pemungutan suara belum dibuka, namun Anda sudah dapat melakukan verifikasi sekarang untuk mendapatkan QR Code &amp; Token yang akan digunakan di Kiosk saat bilik suara dibuka.</span>
              </div>
            )}
            {!canVerify && (
              <div className="alert alert-warning" role="status">
                <i className="fa-solid fa-hourglass-half"></i>
                <span>{isVotingEnded ? 'Sesi pemungutan suara telah berakhir. Penerbitan QR Code & Token sudah ditutup.' : 'Sesi pemilihan sekolah belum siap untuk verifikasi.'}</span>
              </div>
            )}
            <form onSubmit={handleVerifySubmit} noValidate>
              <div className="verify-form-grid">
                <div className="field">
                  <label htmlFor="verifyNisn">NISN (10 Digit) <span aria-hidden="true">*</span></label>
                  <p id="verifyNisn-hint" className="field-hint">Masukkan tepat 10 digit angka NISN Anda.</p>
                  <div className="input-wrap">
                    <i className="fa-solid fa-hashtag"></i>
                    <input
                      ref={nisnInputRef}
                      id="verifyNisn" name="nisn" type="text" inputMode="numeric"
                      maxLength={10} pattern="\d{10}" required
                      autoComplete="off" autoCorrect="off" autoCapitalize="none" spellCheck={false}
                      enterKeyHint="next" placeholder="10 digit NISN"
                      value={nisn} onChange={handleNisnInput}
                      onBlur={() => { if (nisnEdited) setNisnError(validateNisn(nisn)) }}
                      className={nisnError ? 'invalid' : ''}
                      aria-invalid={nisnError ? 'true' : 'false'}
                      aria-describedby={nisnError ? 'verifyNisn-hint verifyNisn-error' : 'verifyNisn-hint'}
                    />
                  </div>
                  {nisnError && <p id="verifyNisn-error" className="field-error show" role="alert">{nisnError}</p>}
                </div>
                <div className="field">
                  <label htmlFor="verifyDob">Tanggal Lahir <span aria-hidden="true">*</span></label>
                  <p id="verifyDob-hint" className="field-hint">Format: DD/MM/YYYY (contoh: 14/03/2009).</p>
                  <div className="input-wrap">
                    <i className="fa-regular fa-calendar"></i>
                    <input
                      ref={dobInputRef}
                      id="verifyDob" name="dob" type="text" inputMode="numeric"
                      maxLength={10} pattern="\d{2}/\d{2}/\d{4}" required
                      autoComplete="bday" autoCorrect="off" autoCapitalize="none" spellCheck={false}
                      enterKeyHint="done" placeholder="DD/MM/YYYY"
                      value={dob} onChange={handleDobInput}
                      onBlur={() => { if (dobEdited) setDobError(validateDob(dob)) }}
                      className={dobError ? 'invalid' : ''}
                      aria-invalid={dobError ? 'true' : 'false'}
                      aria-describedby={dobError ? 'verifyDob-hint verifyDob-error' : 'verifyDob-hint'}
                    />
                  </div>
                  {dobError && <p id="verifyDob-error" className="field-error show" role="alert">{dobError}</p>}
                </div>
                <div className="verify-form-submit">
                  <button
                    className="btn btn-primary btn-block"
                    type="submit"
                    disabled={verifying || lockRemaining > 0 || !canVerify}
                    title={!canVerify ? (isVotingEnded ? 'Pemungutan suara telah berakhir' : 'Sesi pemilihan belum siap') : ''}
                  >
                    {verifying
                      ? <><span className="spinner"></span> <span>Memverifikasi...</span></>
                      : !canVerify
                        ? <><i className="fa-solid fa-lock"></i> <span>{isVotingEnded ? 'Pemungutan Telah Berakhir' : 'Verifikasi Belum Tersedia'}</span></>
                        : <><i className="fa-solid fa-qrcode"></i> <span>Verifikasi &amp; Dapatkan QR</span></>
                    }
                  </button>
                </div>
              </div>
            </form>
          </>
        )}

        {selectedVoter && verifyResult && (
          <div className="v-result">
            <div className="verify-dialog-head">
              <span className="badge tone-success"><i className="fa-solid fa-circle-check"></i> Verifikasi Berhasil</span>
              <h1 id="verifyDialogTitle" className="verify-dialog-title">Identitas Pemilih Terverifikasi</h1>
              <p className="verify-dialog-sub">Simpan atau gunakan QR Code dan Token di bawah ini pada Kiosk bilik suara.</p>
            </div>

            <div className="verify-result-layout">
              <div className="verify-result-left">
                <div className="qr-frame">
                  <div ref={qrContainerRef} role="img" aria-label="QR Code pemilihan" style={{ display: 'flex', justifyContent: 'center' }}>
                    <QRCodeSVG
                      value={verifyResult.token}
                      size={196}
                      fgColor="#3D0808"
                      level="H"
                    />
                  </div>
                </div>
                <p className="verify-qr-caption">Simpan &amp; pindai QR Code ini pada kamera Kiosk</p>
              </div>

              <div className="verify-result-right">
                <div className="verify-voter-chip">
                  <div>
                    <strong>{verifyResult.name}</strong>
                    <span>Kelas {verifyResult.classLabel}</span>
                  </div>
                  <span className="badge tone-success">Siap Memilih</span>
                </div>

                <div className="token-box">
                  <small>Token Pemilihan (Alternatif Manual)</small>
                  <strong>{verifyResult.token}</strong>
                </div>

                <div className="instructions">
                  <h3><i className="fa-solid fa-laptop"></i> Langkah Selanjutnya</h3>
                  <ol>
                    <li>{electionStatus === 'SETUP'
                      ? 'Simpan QR Code atau catat token ini untuk dipindai di Kiosk saat pemungutan dibuka.'
                      : 'Pindai QR Code atau ketik token ini pada Kiosk bilik suara sekolah.'}</li>
                    <li>Token hanya berlaku <strong>satu kali</strong> pemungutan suara.</li>
                  </ol>
                </div>

                <div className="v-actions">
                  <button className="btn btn-primary" type="button" onClick={downloadQr}>
                    <i className="fa-solid fa-download"></i> Unduh QR
                  </button>
                  <button className="btn btn-ghost" type="button" onClick={closeVerifyDialog}>
                    Selesai &amp; Tutup
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </dialog>
    </Layout>
  )
}
