import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import Layout from '../components/Layout'
import { useToast } from '../components/Toast'
import { formatDate } from '../store/store'
import { registrationApi } from '../services/api'

const PHONE_PATTERN = /^(?:\+62|62|0)8[1-9]\d{6,10}$/
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/

function validateField(id, value) {
  switch (id) {
    case 'schoolName':
      if (!value) return 'Nama sekolah wajib diisi.'
      return value.length < 5 ? 'Nama sekolah minimal 5 karakter.' : ''
    case 'npsn':
      if (!value) return 'NPSN wajib diisi.'
      if (!/^\d+$/.test(value)) return 'NPSN hanya boleh berisi angka.'
      if (value.length !== 8) return 'NPSN harus terdiri dari 8 digit.'
      return ''
    case 'picName':
      if (!value) return 'Nama penanggung jawab wajib diisi.'
      if (value.length < 3) return 'Nama minimal 3 karakter.'
      return /^[\p{L}\s.,'-]+$/u.test(value) ? '' : 'Nama hanya boleh berisi huruf dan tanda baca.'
    case 'phone':
      if (!value) return 'Nomor telepon wajib diisi.'
      return PHONE_PATTERN.test(value.replace(/[\s-]/g, '')) ? '' : 'Gunakan nomor seluler Indonesia yang valid.'
    case 'email':
      if (!value) return 'Email wajib diisi.'
      return EMAIL_PATTERN.test(value) ? '' : 'Format email tidak valid.'
    default: return ''
  }
}

export default function Registrasi() {
  const showToast = useToast()
  const [form, setForm] = useState({ schoolName: '', npsn: '', picName: '', phone: '', email: '' })
  const [errors, setErrors] = useState({})
  const [loading, setLoading] = useState(false)
  const [submitted, setSubmitted] = useState(null)
  const [checkInput, setCheckInput] = useState('')
  const [checkResult, setCheckResult] = useState(null)
  const [regOpen, setRegOpen] = useState(false)
  const [configLoaded, setConfigLoaded] = useState(false)

  useEffect(() => {
    let active = true
    let firstLoad = true
    const syncConfig = () => {
      registrationApi.config()
        .then((config) => {
          if (!active) return
          const open = config.is_open === true
          setRegOpen(open)
          if (open) setSubmitted(null)
        })
        .catch(() => {
          if (active && firstLoad) showToast('Status pendaftaran gagal dimuat dari server.', 'error')
        })
        .finally(() => {
          firstLoad = false
          if (active) setConfigLoaded(true)
        })
    }

    syncConfig()
    const timer = window.setInterval(syncConfig, 15_000)
    const onFocus = () => syncConfig()
    window.addEventListener('focus', onFocus)
    return () => {
      active = false
      window.clearInterval(timer)
      window.removeEventListener('focus', onFocus)
    }
  }, [showToast])

  function handleChange(e) {
    const { name, value } = e.target
    let v = value
    if (name === 'npsn') v = value.replace(/\D/g, '').slice(0, 8)
    if (name === 'phone') v = value.replace(/[^\d+\s-]/g, '')
    setForm(prev => ({ ...prev, [name]: v }))
  }

  function handleBlur(e) {
    const { name, value } = e.target
    if (value) setErrors(prev => ({ ...prev, [name]: validateField(name, value.trim()) }))
  }

  async function handleSubmit(e) {
    e.preventDefault()
    if (!regOpen || !configLoaded) return
    const newErrors = {}
    let allValid = true
    for (const field of ['schoolName', 'npsn', 'picName', 'phone', 'email']) {
      const err = validateField(field, form[field].trim())
      newErrors[field] = err
      if (err) allValid = false
    }
    setErrors(newErrors)
    if (!allValid) { showToast('Periksa kembali kolom isian yang belum sesuai.', 'warning'); return }

    setLoading(true)
    try {
      const result = await registrationApi.submit({
        school_name: form.schoolName.trim(),
        npsn: form.npsn.trim(),
        contact_name: form.picName.trim(),
        contact_phone: form.phone.trim(),
        contact_email: form.email.trim(),
      })
      const item = {
        id: `REG-${new Date().getFullYear()}-${String(result.id).padStart(5, '0')}`,
        schoolName: result.school_name,
        npsn: result.npsn,
        picName: result.contact_name,
        phone: result.contact_phone,
        email: result.contact_email,
        status: 'pending',
        submittedAt: result.submitted_at,
      }
      showToast('Pengajuan sekolah berhasil dikirim ke server.', 'success')
      setRegOpen(false)
      setSubmitted(item)
      setCheckResult({ ...item })
    } catch (error) {
      showToast(error.response?.data?.message || error.message || 'Pengajuan sekolah gagal dikirim.', 'error')
    } finally {
      setLoading(false)
    }
  }

  async function handleCheck() {
    const q = checkInput.trim()
    if (!q) { setCheckResult('empty'); return }
    try {
      const result = await registrationApi.check(q)
      setCheckResult({
        id: `REG-${new Date().getFullYear()}-${String(result.id).padStart(5, '0')}`,
        schoolName: result.school_name,
        npsn: result.npsn,
        status: result.status,
        rejectionReason: result.rejection_reason || '',
        submittedAt: result.submitted_at,
      })
      if (result.status === 'rejected') {
        const cfg = await registrationApi.config().catch(() => null)
        if (cfg?.is_open === true) {
          setRegOpen(true)
          setSubmitted(null)
          showToast('Pengajuan ditolak. Formulir pendaftaran dibuka kembali untuk pengajuan ulang.', 'info')
        }
      }
    } catch (error) {
      setCheckResult(error.response?.status === 404 ? 'not_found' : 'error')
      if (error.response?.status !== 404) showToast(error.response?.data?.message || 'Status pengajuan gagal diperiksa.', 'error')
    }
  }

  const statusMeta = {
    pending: { label: 'Menunggu Persetujuan', tone: 'warning', icon: 'fa-hourglass-half' },
    approved: { label: 'Disetujui KPU', tone: 'success', icon: 'fa-circle-check' },
    rejected: { label: 'Ditolak', tone: 'danger', icon: 'fa-circle-xmark' }
  }

  return (
    <Layout>
      <nav className="container crumbs" aria-label="Posisi halaman">
        <Link to="/"><i className="fa-solid fa-arrow-left"></i> Beranda</Link>
        <span className="sep">/</span>
        <span aria-current="page">Registrasi Sekolah</span>
      </nav>
      <section className="container page-head reveal">
        <div className="eyebrow"><i className="fa-solid fa-school"></i> Registrasi Sekolah</div>
        <h1>Daftarkan Sekolah Anda</h1>
        <p>Ajukan partisipasi sekolah Anda dalam pemilihan Ketua OSIS digital yang dikelola oleh KPU Kabupaten Banyumas.</p>
      </section>

      <section className="container section" style={{ paddingTop: '12px' }}>
        <div className="two-col">
          <div className="reveal in">
            {!submitted ? (
              <div className="form-card glass">
                {/* Status badge inline — satu kali, cukup jelas */}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px', marginBottom: '14px' }}>
                  <h2 style={{ margin: 0 }}>Formulir Pengajuan</h2>
                  <span className={`badge tone-${regOpen ? 'success' : 'danger'}`}>
                    <i className={`fa-solid ${regOpen ? 'fa-lock-open' : 'fa-lock'}`}></i> {regOpen ? 'Dibuka' : 'Ditutup'}
                  </span>
                </div>

                {!regOpen && (
                  <div className="alert alert-warning" style={{ marginBottom: '16px' }}>
                    <i className="fa-solid fa-lock"></i>
                    <span>Pendaftaran sekolah saat ini ditutup oleh KPU atau sedang ada sesi sekolah yang berjalan. Anda tetap dapat memeriksa status pengajuan di panel samping.</span>
                  </div>
                )}

                <form onSubmit={handleSubmit} noValidate>
                  <fieldset disabled={!regOpen} style={{ border: 0, minWidth: 0 }}>
                    {/* Nama Sekolah — full width */}
                    <div className="field">
                      <label htmlFor="schoolName">Nama Sekolah</label>
                      <div className="input-wrap">
                        <i className="fa-solid fa-school"></i>
                        <input id="schoolName" name="schoolName" type="text" maxLength={100}
                          placeholder="Contoh: SMA Negeri 1 Purwokerto"
                          value={form.schoolName} onChange={handleChange} onBlur={handleBlur}
                          className={errors.schoolName ? 'invalid' : ''} />
                      </div>
                      {errors.schoolName && <p className="field-error show" role="alert">{errors.schoolName}</p>}
                    </div>

                    {/* NPSN + Nama PJ — 2 kolom */}
                    <div className="reg-form-row">
                      <div className="field">
                        <label htmlFor="npsn">NPSN (8 Digit)</label>
                        <div className="input-wrap">
                          <i className="fa-solid fa-hashtag"></i>
                          <input id="npsn" name="npsn" type="text" inputMode="numeric" maxLength={8}
                            placeholder="8 digit NPSN"
                            value={form.npsn} onChange={handleChange} onBlur={handleBlur}
                            className={errors.npsn ? 'invalid' : ''} />
                        </div>
                        {errors.npsn && <p className="field-error show" role="alert">{errors.npsn}</p>}
                      </div>
                      <div className="field">
                        <label htmlFor="picName">Penanggung Jawab / Pembina</label>
                        <div className="input-wrap">
                          <i className="fa-solid fa-user"></i>
                          <input id="picName" name="picName" type="text" maxLength={80}
                            placeholder="Nama lengkap dan gelar"
                            value={form.picName} onChange={handleChange} onBlur={handleBlur}
                            className={errors.picName ? 'invalid' : ''} />
                        </div>
                        {errors.picName && <p className="field-error show" role="alert">{errors.picName}</p>}
                      </div>
                    </div>

                    {/* Telepon + Email — 2 kolom */}
                    <div className="reg-form-row">
                      <div className="field">
                        <label htmlFor="phone">No. WhatsApp / Seluler</label>
                        <div className="input-wrap">
                          <i className="fa-solid fa-phone"></i>
                          <input id="phone" name="phone" type="tel" inputMode="tel" maxLength={16}
                            placeholder="08xxxxxxxxxx"
                            value={form.phone} onChange={handleChange} onBlur={handleBlur}
                            className={errors.phone ? 'invalid' : ''} />
                        </div>
                        {errors.phone && <p className="field-error show" role="alert">{errors.phone}</p>}
                      </div>
                      <div className="field">
                        <label htmlFor="email">Email Resmi Sekolah</label>
                        <div className="input-wrap">
                          <i className="fa-solid fa-envelope"></i>
                          <input id="email" name="email" type="email" inputMode="email" maxLength={100}
                            placeholder="admin@sekolah.sch.id"
                            value={form.email} onChange={handleChange} onBlur={handleBlur}
                            className={errors.email ? 'invalid' : ''} />
                        </div>
                        {errors.email && <p className="field-error show" role="alert">{errors.email}</p>}
                      </div>
                    </div>

                    <button className="btn btn-primary btn-block" type="submit" disabled={loading || !configLoaded}>
                      {loading ? <><span className="spinner"></span> <span>Mengirim...</span></> : <><i className="fa-solid fa-paper-plane"></i> <span>Ajukan Pendaftaran</span></>}
                    </button>
                  </fieldset>
                </form>
              </div>
            ) : (
              <div className="summary glass" style={{ padding: '28px' }}>
                <div className="tick"><i className="fa-solid fa-circle-check"></i></div>
                <h2>Pengajuan Berhasil Dikirim</h2>
                <p>KPU Kabupaten Banyumas akan meninjau pengajuan Anda melalui Dashboard Petugas.</p>
                <div className="result-list">
                  <div><span>No. Pengajuan</span><strong style={{ fontFamily: 'monospace' }}>{submitted.id}</strong></div>
                  <div><span>Sekolah</span><strong>{submitted.schoolName}</strong></div>
                  <div><span>NPSN</span><strong>{submitted.npsn}</strong></div>
                  <div><span>Penanggung Jawab</span><strong>{submitted.picName}</strong></div>
                  <div><span>Status</span><strong><span className="badge tone-warning">Menunggu persetujuan</span></strong></div>
                </div>
                <div className="btn-row" style={{ flexDirection: 'column', gap: '10px' }}>
                  <Link className="btn btn-primary btn-block" to="/"><i className="fa-solid fa-house"></i> Kembali ke Beranda</Link>
                </div>
              </div>
            )}
          </div>

          <aside className="reveal in" style={{ order: -1 }}>
            {/* Alur singkat */}
            <div className="side-card glass">
              <h3>Alur Pendaftaran</h3>
              <ol className="reg-steps">
                <li><strong>Isi formulir</strong><span>Lengkapi data identitas sekolah dan kontak penanggung jawab.</span></li>
                <li><strong>Ditinjau KPU</strong><span>KPU Kab. Banyumas memeriksa dan menyetujui di Dashboard Petugas.</span></li>
                <li><strong>Persiapan Pemilihan</strong><span>Panitia sekolah mengunci DPT, finalisasi paslon, dan buka bilik suara.</span></li>
              </ol>
            </div>

            {/* Cek Status — dipindah ke sidebar agar selalu terlihat */}
            <div className="side-card glass" style={{ marginTop: '16px' }}>
              <h3><i className="fa-solid fa-magnifying-glass"></i> Cek Status Pengajuan</h3>
              <p className="muted" style={{ fontSize: '13.5px', marginBottom: '12px' }}>Masukkan No. Pengajuan atau NPSN untuk melihat status.</p>
              <div className="input-wrap" style={{ marginBottom: '10px' }}>
                <i className="fa-solid fa-receipt"></i>
                <input type="text" placeholder="Nomor Pengajuan atau NPSN" value={checkInput}
                  onChange={e => setCheckInput(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); handleCheck() } }}
                />
              </div>
              <button className="btn btn-ghost btn-block btn-sm" type="button" onClick={handleCheck}>Cek Status</button>
              {checkResult && checkResult !== 'empty' && (
                <div style={{ marginTop: '12px' }}>
                  {checkResult === 'not_found' ? (
                    <div className="alert alert-warning" style={{ fontSize: '13px' }}>
                      <i className="fa-solid fa-circle-exclamation"></i>
                      <span>Pengajuan tidak ditemukan.</span>
                    </div>
                  ) : checkResult === 'error' ? (
                    <div className="alert alert-danger" style={{ fontSize: '13px' }}>Status pengajuan belum dapat dimuat. Coba lagi.</div>
                  ) : (
                    <div style={{ padding: '14px', borderRadius: '14px', background: 'rgba(255,255,255,.9)', border: '1px solid rgba(61,8,8,.1)', fontSize: '13.5px' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                        <strong style={{ fontFamily: 'monospace' }}>{checkResult.id}</strong>
                        {(() => {
                          const st = statusMeta[checkResult.status || 'pending']
                          return <span className={`badge tone-${st.tone}`}><i className={`fa-solid ${st.icon}`}></i> {st.label}</span>
                        })()}
                      </div>
                      <div><strong>{checkResult.schoolName}</strong> (NPSN: {checkResult.npsn})</div>
                      {checkResult.status === 'rejected' && (
                        <div className="alert alert-danger" style={{ fontSize: '12.5px', marginTop: '8px', padding: '8px 10px' }}>
                          <i className="fa-solid fa-circle-info"></i>
                          <span>
                            <strong>Alasan penolakan:</strong>{' '}
                            {checkResult.rejectionReason || 'Tidak ada keterangan tambahan dari KPU. Silakan perbaiki data dan ajukan ulang.'}
                          </span>
                        </div>
                      )}
                      <div className="muted" style={{ fontSize: '12px', marginTop: '6px' }}>
                        {checkResult.status === 'rejected' ? 'Ditolak' : 'Diajukan'}: {formatDate(checkResult.submittedAt)}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </aside>
        </div>
      </section>
    </Layout>
  )
}
