import { useEffect, useMemo, useRef, useState } from 'react'
import { api, type StickerRequest } from '../lib/api'
import { isOwner, useAuth } from '../lib/auth'
import Icon from '../lib/icons'
import { Badge, Btn, Empty, ErrorBox, Field, Input, Modal, Notice, PageHeader, Panel, Select, Skel, Textarea } from '../components/ui'

const ACCEPT = 'image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm,video/quicktime'
const MAX_BYTES = 16 * 1024 * 1024

export default function Stickers() {
  const { session } = useAuth()
  const owner = isOwner(session)
  const [tab, setTab] = useState<'mine' | 'review'>('mine')
  const [mine, setMine] = useState<StickerRequest[] | null>(null)
  const [all, setAll] = useState<StickerRequest[] | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [kind, setKind] = useState<'normal' | 'audio'>('normal')
  const [note, setNote] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [rejecting, setRejecting] = useState<StickerRequest | null>(null)
  const [reason, setReason] = useState('')
  const [busyId, setBusyId] = useState('')
  const inputRef = useRef<HTMLInputElement | null>(null)

  const load = async () => {
    setLoading(true)
    setError('')
    try {
      const [own, admin] = await Promise.all([api.stickerRequests(), owner ? api.adminStickerRequests() : Promise.resolve([])])
      setMine(own)
      setAll(admin)
    } catch (err: any) {
      setError(String(err?.message || err))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { void load() }, [])

  const pending = useMemo(() => (all || []).filter(request => request.status === 'pending' || request.status === 'failed'), [all])

  const submit = async () => {
    if (!file) return
    if (file.size > MAX_BYTES) { setError('El archivo supera el límite de 16 MB.'); return }
    if (kind === 'audio' && !file.type.startsWith('video/')) { setError('Para stickers con audio selecciona un video MP4, MOV o WEBM.'); return }
    setSubmitting(true)
    setError('')
    setNotice('')
    try {
      const data = await fileToBase64(file)
      await api.createStickerRequest({ kind, mime: file.type, filename: file.name, note: note.trim(), data })
      setFile(null)
      setNote('')
      if (inputRef.current) inputRef.current.value = ''
      setNotice('Solicitud enviada. Un administrador la revisará pronto.')
      await load()
    } catch (err: any) {
      setError(String(err?.message || err))
    } finally {
      setSubmitting(false)
    }
  }

  const review = async (request: StickerRequest, action: 'approve' | 'reject', rejection = '') => {
    setBusyId(request.id)
    setError('')
    setNotice('')
    try {
      await api.reviewSticker(request.id, action, rejection)
      setNotice(action === 'approve' ? 'Solicitud aprobada. El sticker se está generando y aparecerá como listo al terminar.' : 'Solicitud rechazada.')
      setRejecting(null)
      setReason('')
      await load()
    } catch (err: any) {
      setError(String(err?.message || err))
    } finally {
      setBusyId('')
    }
  }

  return (
    <div>
      <PageHeader
        kicker="Personalización"
        title="Stickers"
        subtitle="Envía stickers para el bot o, si eres owner, revisa las solicitudes de todos los usuarios."
        actions={<Btn variant="ghost" onClick={load}><Icon name="refresh" size={15} /> Actualizar</Btn>}
      />

      {owner ? (
        <div className="flex items-center gap-1 mb-4 p-1 rounded-xl w-fit" style={{ background: 'var(--surface-variant)', border: '1px solid var(--border)' }}>
          <button className={'btn btn-sm ' + (tab === 'mine' ? 'btn-primary' : 'btn-ghost')} onClick={() => setTab('mine')}><Icon name="upload" size={14} /> Mis solicitudes</button>
          <button className={'btn btn-sm ' + (tab === 'review' ? 'btn-primary' : 'btn-ghost')} onClick={() => setTab('review')}>
            <Icon name="shield" size={14} /> Revisar
            {pending.length ? <span className="badge badge-warn ms-1">{pending.length}</span> : null}
          </button>
        </div>
      ) : null}

      {error ? <div className="mb-4"><ErrorBox message={error} onRetry={load} /></div> : null}
      {notice ? <div className="mb-4"><Notice tone="ok">{notice}</Notice></div> : null}

      {tab === 'mine' ? (
        <div className="grid lg:grid-cols-[.95fr_1.05fr] gap-4 items-start">
          <Panel className="p-5">
            <div className="flex items-center gap-2 mb-4">
              <Icon name="upload" size={18} />
              <h2 className="font-semibold">Nueva solicitud</h2>
            </div>
            <div className="space-y-4">
              <Field label="Tipo de sticker">
                <Select value={kind} onChange={(event: any) => setKind(event.target.value)}>
                  <option value="normal">Sticker normal (imagen o video)</option>
                  <option value="audio">Sticker con audio (video)</option>
                </Select>
              </Field>
              <Field label="Archivo" hint="JPG, PNG, WEBP, GIF, MP4, MOV o WEBM. Máximo 16 MB.">
                <input
                  ref={inputRef}
                  type="file"
                  accept={ACCEPT}
                  className="input file:me-3 file:rounded-lg file:border-0 file:px-3 file:py-1.5 file:text-sm"
                  onChange={(event: any) => { setFile(event.target.files?.[0] || null); setError('') }}
                />
              </Field>
              {file ? (
                <div className="card p-3 flex items-center gap-3">
                  <Icon name={file.type.startsWith('video/') ? 'video' : 'image'} size={18} className="text-mute" />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium truncate">{file.name}</p>
                    <p className="text-[11px] text-mute">{file.type} · {formatBytes(file.size)}</p>
                  </div>
                  <Btn variant="ghost" size="sm" onClick={() => { setFile(null); if (inputRef.current) inputRef.current.value = '' }}><Icon name="x" size={14} /></Btn>
                </div>
              ) : null}
              <Field label="Nota para el administrador" hint="Opcional. Explica qué sticker quieres o para qué grupo.">
                <Textarea value={note} maxLength={600} onChange={(event: any) => setNote(event.target.value)} placeholder="Ej. Sticker de bienvenida para el grupo de soporte…" />
              </Field>
              <Btn variant="primary" className="w-full justify-center" disabled={!file || submitting} onClick={submit}>
                <Icon name={submitting ? 'refresh' : 'upload'} size={15} /> {submitting ? 'Enviando…' : 'Enviar solicitud'}
              </Btn>
            </div>
          </Panel>

          <Panel>
            <div className="p-4 border-b border-line flex items-center justify-between gap-2">
              <h2 className="font-semibold">Tus solicitudes</h2>
              <Badge tone="plain">{mine?.length || 0}</Badge>
            </div>
            {loading && !mine ? (
              <div className="p-4 space-y-2"><Skel height={64} /><Skel height={64} /></div>
            ) : mine?.length ? (
              <div className="divide-y divide-line">
                {mine.map(request => <RequestRow key={request.id} request={request} />)}
              </div>
            ) : (
              <Empty text="Todavía no has enviado stickers." />
            )}
          </Panel>
        </div>
      ) : (
        <Panel>
          <div className="p-4 border-b border-line flex items-center justify-between gap-2">
            <div>
              <h2 className="font-semibold">Solicitudes de usuarios</h2>
              <p className="text-xs text-mute mt-0.5">Aprueba para agregar el sticker al bot o rechaza indicando el motivo.</p>
            </div>
            <Badge tone={pending.length ? 'warn' : 'plain'}>{pending.length} pendiente(s)</Badge>
          </div>
          {loading && !all ? (
            <div className="p-4 space-y-2"><Skel height={72} /><Skel height={72} /><Skel height={72} /></div>
          ) : all?.length ? (
            <div className="divide-y divide-line">
              {[...all].sort((a, b) => (a.status === 'pending' ? -1 : 0) - (b.status === 'pending' ? -1 : 0)).map(request => (
                <div key={request.id} className="p-4 flex items-start gap-3 flex-wrap">
                  <MediaThumb request={request} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <p className="text-sm font-semibold truncate">{request.accountLabel || request.accountId}</p>
                      <StatusPill status={request.status} />
                      <Badge tone="plain">{request.kind === 'audio' ? 'Con audio' : 'Normal'}</Badge>
                    </div>
                    <p className="text-[11px] text-mute mt-0.5">{request.filename || request.mime} · {formatDate(request.createdAt)}</p>
                    {request.note ? <p className="text-xs text-mute mt-1.5 line-clamp-2">{request.note}</p> : null}
                    {request.reason ? <p className="text-xs text-danger mt-1.5">Motivo: {request.reason}</p> : null}
                    {request.error ? <p className="text-xs text-danger mt-1.5">Error: {request.error}</p> : null}
                  </div>
                  {['pending', 'failed'].includes(request.status) ? (
                    <div className="flex gap-1.5 ms-auto">
                      <Btn variant="primary" size="sm" disabled={busyId === request.id} onClick={() => review(request, 'approve')}><Icon name="check" size={14} /> Aprobar</Btn>
                      <Btn variant="ghost" size="sm" disabled={busyId === request.id} onClick={() => { setRejecting(request); setReason('') }}><Icon name="x" size={14} /> Rechazar</Btn>
                    </div>
                  ) : null}
                </div>
              ))}
            </div>
          ) : (
            <Empty text="No hay solicitudes de stickers todavía." />
          )}
        </Panel>
      )}

      <Modal open={Boolean(rejecting)} onClose={() => setRejecting(null)} title="Rechazar solicitud" width={460}>
        <p className="text-sm text-mute">Indica el motivo para que el usuario sepa qué corregir.</p>
        <div className="mt-3">
          <Field label="Motivo">
            <Textarea value={reason} maxLength={300} onChange={(event: any) => setReason(event.target.value)} placeholder="Ej. el archivo está borroso o no cumple el formato…" />
          </Field>
        </div>
        <div className="flex gap-2 mt-5">
          <Btn variant="ghost" className="flex-1 justify-center" onClick={() => setRejecting(null)}>Cancelar</Btn>
          <Btn variant="danger" className="flex-1 justify-center" disabled={busyId === rejecting?.id} onClick={() => rejecting && review(rejecting, 'reject', reason.trim())}>Rechazar</Btn>
        </div>
      </Modal>
    </div>
  )
}

function RequestRow({ request }: { request: StickerRequest }) {
  return (
    <div className="p-4 flex items-start gap-3">
      <MediaThumb request={request} />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2 flex-wrap">
          <StatusPill status={request.status} />
          <Badge tone="plain">{request.kind === 'audio' ? 'Con audio' : 'Normal'}</Badge>
        </div>
        <p className="text-xs text-mute mt-1 truncate">{request.filename || request.mime}</p>
        {request.note ? <p className="text-xs text-mute mt-1 line-clamp-2">{request.note}</p> : null}
        {request.reason ? <p className="text-xs text-danger mt-1">Motivo: {request.reason}</p> : null}
        {request.error ? <p className="text-xs text-danger mt-1">Error: {request.error}</p> : null}
        <p className="text-[11px] text-mute mt-1.5">{formatDate(request.createdAt)}</p>
      </div>
    </div>
  )
}

function MediaThumb({ request }: { request: StickerRequest }) {
  const src = `/api/stickers/requests/${encodeURIComponent(request.id)}/media`
  if (request.mime.startsWith('video/')) {
    return <video src={src} className="w-14 h-14 rounded-xl object-cover flex-none" style={{ border: '1px solid var(--border)' }} muted playsInline preload="metadata" />
  }
  return <img src={src} alt="Sticker" className="w-14 h-14 rounded-xl object-cover flex-none" style={{ border: '1px solid var(--border)' }} />
}

function StatusPill({ status }: { status: string }) {
  const tone =
    status === 'done' || status === 'approved'
      ? 'ok'
      : status === 'rejected' || status === 'failed'
        ? 'danger'
        : status === 'pending' || status === 'processing'
          ? 'warn'
          : 'plain'
  const label =
    status === 'done' || status === 'approved'
      ? 'Listo'
      : status === 'rejected'
        ? 'Rechazado'
        : status === 'failed'
          ? 'Falló'
          : status === 'pending'
            ? 'Pendiente'
            : status === 'processing'
              ? 'Procesando'
              : status
  return <Badge tone={tone as any}>{label}</Badge>
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result || ''))
    reader.onerror = () => reject(new Error('No se pudo leer el archivo.'))
    reader.readAsDataURL(file)
  })
}

function formatBytes(size: number) {
  if (size > 1024 * 1024) return `${(size / (1024 * 1024)).toFixed(1)} MB`
  return `${Math.max(1, Math.round(size / 1024))} KB`
}

function formatDate(value?: string) {
  if (!value) return '—'
  try { return new Date(value).toLocaleString('es', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) } catch { return '—' }
}
