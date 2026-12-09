import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { api, ApiError } from '../lib/api'
import Icon from '../lib/icons'
import { Btn, Field, Input, Notice, PageHeader, Panel, Spinner } from '../components/ui'

type PairingData = { sessionId: string; method: string; status: string; botId: string; qr: string; code: string; error: string }

export default function PairPage() {
  const navigate = useNavigate()
  const [method, setMethod] = useState<'qr' | 'code'>('qr')
  const [phone, setPhone] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [data, setData] = useState<PairingData | null>(null)
  const [completed, setCompleted] = useState(false)
  const timer = useRef<number | null>(null)
  const latest = useRef({ sessionId: '', completed: false })

  useEffect(() => {
    latest.current = { sessionId: data?.sessionId || '', completed }
  }, [data?.sessionId, completed])

  useEffect(() => {
    return () => {
      if (timer.current) window.clearInterval(timer.current)
      timer.current = null
      const current = latest.current
      if (current.sessionId && !current.completed) void api.cancelPairing(current.sessionId).catch(() => undefined)
    }
  }, [])

  useEffect(() => {
    if (!data?.sessionId || completed) return
    if (timer.current) window.clearInterval(timer.current)
    timer.current = window.setInterval(async () => {
      try {
        const next = await api.pairing(data.sessionId)
        setData(next)
        if (next.status === 'completed') {
          setCompleted(true)
          if (timer.current) window.clearInterval(timer.current)
          timer.current = null
        }
        if (next.status === 'error') {
          setError(next.error || 'No se pudo completar la vinculación.')
          if (timer.current) window.clearInterval(timer.current)
          timer.current = null
        }
      } catch {}
    }, 2600)
    return () => {
      if (timer.current) window.clearInterval(timer.current)
      timer.current = null
    }
  }, [data?.sessionId, completed])

  const start = async () => {
    setBusy(true)
    setError('')
    try {
      const next = await api.pair({ method, phone: phone.replace(/\D/g, '') })
      setData(next)
    } catch (err: any) {
      setError(err instanceof ApiError ? err.message : String(err?.message || err))
    } finally {
      setBusy(false)
    }
  }

  const reset = async () => {
    if (data?.sessionId && !completed) {
      try { await api.cancelPairing(data.sessionId) } catch {}
    }
    if (timer.current) window.clearInterval(timer.current)
    timer.current = null
    setBusy(false)
    setError('')
    setData(null)
    setCompleted(false)
  }

  return (
    <div>
      <PageHeader
        kicker="Sub bots"
        title="Vincular un sub bot"
        subtitle="Esta página queda abierta mientras escaneas el QR o ingresas el código. Al terminar, el sub bot aparecerá en tu lista."
        actions={<Link to="/bots" className="btn btn-ghost btn-sm"><Icon name="arrowLeft" size={14} /> Volver a sub bots</Link>}
      />

      <Panel className="p-5 max-w-2xl">
        {!data ? (
          <div className="space-y-5">
            <p className="text-sm text-mute">
              Elige cómo vincular la cuenta de WhatsApp. El QR es la forma más rápida; el código sirve si no puedes escanear.
            </p>
            <div className="grid sm:grid-cols-2 gap-2">
              <button className={'card p-4 text-start transition ' + (method === 'qr' ? 'ring-1 ring-accent bg-soft' : '')} onClick={() => setMethod('qr')}>
                <Icon name="image" size={20} className="mb-2" />
                <p className="text-sm font-semibold">Código QR</p>
                <p className="text-[11px] text-mute mt-1">Escanea desde WhatsApp.</p>
              </button>
              <button className={'card p-4 text-start transition ' + (method === 'code' ? 'ring-1 ring-accent bg-soft' : '')} onClick={() => setMethod('code')}>
                <Icon name="key" size={20} className="mb-2" />
                <p className="text-sm font-semibold">Código de 8 dígitos</p>
                <p className="text-[11px] text-mute mt-1">Úsalo sin cámara.</p>
              </button>
            </div>
            {method === 'code' ? (
              <Field label="Número de WhatsApp" hint="Incluye el código de país, sin + ni espacios.">
                <Input value={phone} onChange={(event: any) => setPhone(event.target.value)} placeholder="521234567890" inputMode="numeric" />
              </Field>
            ) : null}
            {error ? <Notice tone="danger">{error}</Notice> : null}
            <Btn variant="primary" className="w-full justify-center" disabled={busy || (method === 'code' && phone.replace(/\D/g, '').length < 8)} onClick={start}>
              {busy ? <Spinner /> : <Icon name="plus" size={16} />} Generar {method === 'qr' ? 'QR' : 'código'}
            </Btn>
          </div>
        ) : (
          <div className="space-y-5">
            {completed ? (
              <div className="text-center py-6">
                <span className="mx-auto mb-3 w-14 h-14 rounded-full grid place-items-center" style={{ background: 'var(--accent-soft)', color: 'var(--success)' }}><Icon name="check" size={24} /></span>
                <h3 className="font-semibold text-lg">Sub bot vinculado</h3>
                <p className="text-sm text-mute mt-1">La cuenta ya está disponible en el panel.</p>
                <div className="flex flex-wrap justify-center gap-2 mt-5">
                  <Btn variant="primary" onClick={() => navigate('/bots')}><Icon name="robot" size={15} /> Ver sub bots</Btn>
                  <Btn variant="ghost" onClick={() => navigate('/')}>Ir al inicio</Btn>
                </div>
              </div>
            ) : data.status === 'error' ? (
              <Notice tone="danger">{data.error || error || 'La vinculación falló.'}</Notice>
            ) : data.method === 'code' || data.code ? (
              <div className="text-center">
                <p className="text-sm text-mute mb-3">Abre WhatsApp → Dispositivos vinculados → Vincular con número de teléfono e ingresa:</p>
                <p className="mono text-3xl font-bold tracking-[.22em] py-4 rounded-xl" style={{ background: 'var(--surface-variant)', border: '1px solid var(--border)' }}>{data.code || '······'}</p>
                <p className="text-xs text-mute mt-3 flex items-center justify-center gap-1.5"><Spinner size={13} /> Esperando confirmación…</p>
              </div>
            ) : data.qr ? (
              <div className="text-center">
                <p className="text-sm text-mute mb-3">Escanea este código desde WhatsApp → Dispositivos vinculados.</p>
                <img src={data.qr} alt="Código QR de vinculación" className="mx-auto rounded-xl bg-white p-2" style={{ width: 300, maxWidth: '100%' }} />
                <p className="text-xs text-mute mt-3 flex items-center justify-center gap-1.5"><Spinner size={13} /> Esperando confirmación…</p>
              </div>
            ) : (
              <div className="text-center py-10 text-sm text-mute flex items-center justify-center gap-2"><Spinner /> Generando código…</div>
            )}
            {error ? <Notice tone="danger">{error}</Notice> : null}
            {!completed ? (
              <div className="flex gap-2">
                <Btn variant="ghost" className="flex-1 justify-center" onClick={() => navigate('/bots')}>Volver</Btn>
                <Btn variant="danger" className="flex-1 justify-center" onClick={reset}>Cancelar vinculación</Btn>
              </div>
            ) : null}
          </div>
        )}
      </Panel>
    </div>
  )
}
