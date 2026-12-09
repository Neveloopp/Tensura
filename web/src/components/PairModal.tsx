import { useEffect, useRef, useState } from 'react'
import { api, ApiError } from '../lib/api'
import Icon from '../lib/icons'
import { Btn, Field, Input, Modal, Notice, Spinner } from './ui'

type PairingData = { sessionId: string; method: string; status: string; botId: string; qr: string; code: string; error: string }

export default function PairModal({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone?: () => void }) {
  const [method, setMethod] = useState<'qr' | 'code'>('qr')
  const [phone, setPhone] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [data, setData] = useState<PairingData | null>(null)
  const [completed, setCompleted] = useState(false)
  const timer = useRef<number | null>(null)

  const reset = () => {
    setBusy(false)
    setError('')
    setData(null)
    setCompleted(false)
    if (timer.current) window.clearInterval(timer.current)
    timer.current = null
  }

  useEffect(() => {
    if (!open) reset()
    return () => {
      if (timer.current) window.clearInterval(timer.current)
      timer.current = null
    }
  }, [open])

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
          window.setTimeout(() => { onDone?.(); onClose() }, 1400)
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

  const close = async () => {
    if (data?.sessionId && !completed) {
      try { await api.cancelPairing(data.sessionId) } catch {}
    }
    onClose()
  }

  return (
    <Modal open={open} onClose={close} title="Vincular un sub bot" width={560}>
      {!data ? (
        <div className="space-y-4">
          <p className="text-sm text-mute">
            Elige cómo vincular la cuenta de WhatsApp. El QR es la forma más rápida; el código sirve si no puedes escanear.
          </p>
          <div className="grid grid-cols-2 gap-2">
            <button className={'card p-3 text-start transition ' + (method === 'qr' ? 'ring-1 ring-accent bg-soft' : '')} onClick={() => setMethod('qr')}>
              <Icon name="image" size={18} className="mb-2" />
              <p className="text-sm font-semibold">Código QR</p>
              <p className="text-[11px] text-mute mt-1">Escanea desde WhatsApp.</p>
            </button>
            <button className={'card p-3 text-start transition ' + (method === 'code' ? 'ring-1 ring-accent bg-soft' : '')} onClick={() => setMethod('code')}>
              <Icon name="key" size={18} className="mb-2" />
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
        <div className="space-y-4">
          {completed ? (
            <div className="text-center py-5">
              <span className="mx-auto mb-3 w-12 h-12 rounded-full grid place-items-center" style={{ background: 'var(--accent-soft)', color: 'var(--success)' }}><Icon name="check" size={22} /></span>
              <h3 className="font-semibold">Sub bot vinculado</h3>
              <p className="text-sm text-mute mt-1">La cuenta ya está disponible en el panel.</p>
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
              <img src={data.qr} alt="Código QR de vinculación" className="mx-auto rounded-xl bg-white p-2" style={{ width: 280, maxWidth: '100%' }} />
              <p className="text-xs text-mute mt-3 flex items-center justify-center gap-1.5"><Spinner size={13} /> Esperando confirmación…</p>
            </div>
          ) : (
            <div className="text-center py-8 text-sm text-mute flex items-center justify-center gap-2"><Spinner /> Generando código…</div>
          )}
          {error ? <Notice tone="danger">{error}</Notice> : null}
          <div className="flex gap-2">
            <Btn variant="ghost" className="flex-1 justify-center" onClick={close}>Cerrar</Btn>
            {!completed ? <Btn variant="danger" className="flex-1 justify-center" onClick={async () => { try { await api.cancelPairing(data.sessionId) } catch {} reset() }}>Cancelar</Btn> : null}
          </div>
        </div>
      )}
    </Modal>
  )
}
