import { useEffect, useMemo, useRef, useState } from 'react'
import { api, type PublicStickerRequest } from '../lib/api'
import Icon from '../lib/icons'
import { Btn, Field, Notice, Panel, Select, Spinner, Textarea } from '../components/ui'

const ACCEPT = 'image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm,video/quicktime'
const MAX_BYTES = 16 * 1024 * 1024
const STORAGE_KEY = 'tensura:public-sticker'
const CHANNEL_LINK = 'https://whatsapp.com/channel/0029VbDt0ID9Gv7YzDCsgW09'
const ANALYSIS_STEPS = [
  { title: 'Comprobando el archivo', detail: 'Verificando el formato y la integridad del sticker.' },
  { title: 'Analizando el contenido', detail: 'Detectando material que no cumpla las normas del canal.' },
  { title: 'Publicando en el canal', detail: 'Preparando el sticker y enviándolo al canal.' },
]

export default function Stickers() {
  const [kind, setKind] = useState<'normal' | 'audio'>('normal')
  const [note, setNote] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [previewUrl, setPreviewUrl] = useState('')
  const [request, setRequest] = useState<PublicStickerRequest | null>(null)
  const [restoring, setRestoring] = useState(true)
  const [step, setStep] = useState(0)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const inputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    let cancelled = false
    const stored = (() => {
      try {
        return JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null')
      } catch {
        return null
      }
    })()
    const id = String(stored?.id || '')
    if (!id) {
      setRestoring(false)
      return
    }
    api
      .publicSticker(id)
      .then(item => {
        if (!cancelled) setRequest(item)
      })
      .catch(() => {
        try {
          localStorage.removeItem(STORAGE_KEY)
        } catch {}
      })
      .finally(() => {
        if (!cancelled) setRestoring(false)
      })
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (!file) {
      setPreviewUrl('')
      return
    }
    const url = URL.createObjectURL(file)
    setPreviewUrl(url)
    return () => URL.revokeObjectURL(url)
  }, [file])

  const processing = submitting || request?.status === 'processing'

  useEffect(() => {
    if (!processing || request?.status !== 'processing') return
    setStep(0)
    const timer = window.setInterval(() => {
      setStep(current => Math.min(current + 1, ANALYSIS_STEPS.length - 1))
    }, 1500)
    return () => window.clearInterval(timer)
  }, [processing, request?.id])

  useEffect(() => {
    const previous = document.title
    document.title = 'Tensura · Stickers para el canal'
    return () => {
      document.title = previous
    }
  }, [])

  useEffect(() => {
    if (!request || request.status !== 'processing') return
    let cancelled = false
    const poll = window.setInterval(async () => {
      try {
        const updated = await api.publicSticker(request.id)
        if (cancelled) return
        if (updated.status !== 'processing') {
          setRequest(updated)
          try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify({ id: updated.id }))
          } catch {}
        }
      } catch (err: any) {
        if (cancelled) return
        if (err?.status === 404) {
          setRequest(current =>
            current
              ? { ...current, status: 'failed', error: 'La solicitud expiró. Vuelve a enviar tu sticker.' }
              : current
          )
        }
      }
    }, 1200)
    return () => {
      cancelled = true
      window.clearInterval(poll)
    }
  }, [request?.id, request?.status])

  const progress = useMemo(() => {
    if (request?.status === 'done') return 100
    if (!processing) return 0
    return Math.min(100, Math.round(((step + 1) / ANALYSIS_STEPS.length) * 100))
  }, [processing, request?.status, step])

  const resetForNew = () => {
    setRequest(null)
    setStep(0)
    setError('')
    setFile(null)
    setNote('')
    try {
      localStorage.removeItem(STORAGE_KEY)
    } catch {}
    if (inputRef.current) inputRef.current.value = ''
  }

  const pickFile = (chosen: File | null) => {
    setError('')
    if (!chosen) {
      setFile(null)
      return
    }
    if (chosen.size > MAX_BYTES) {
      setFile(null)
      setError('El archivo supera el límite de 16 MB.')
      return
    }
    setFile(chosen)
  }

  const submit = async () => {
    if (!file) {
      setError('Selecciona una imagen o un video para crear tu sticker.')
      return
    }
    const mime = mimeOf(file)
    if (kind === 'audio' && !mime.startsWith('video/')) {
      setError('Para stickers con audio selecciona un video MP4, MOV o WEBM.')
      return
    }
    if (!mime) {
      setError('Formato no compatible. Usa JPG, PNG, WEBP, GIF, MP4, MOV o WEBM.')
      return
    }
    setSubmitting(true)
    setError('')
    setStep(0)
    try {
      const data = await fileToBase64(file)
      const created = await api.createPublicSticker({
        kind,
        mime,
        filename: file.name,
        note: note.trim(),
        data,
      })
      setRequest(created)
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify({ id: created.id }))
      } catch {}
      setFile(null)
      setNote('')
      if (inputRef.current) inputRef.current.value = ''
    } catch (err: any) {
      setError(String(err?.message || err || 'No se pudo enviar el sticker.'))
    } finally {
      setSubmitting(false)
    }
  }

  const done = request?.status === 'done'
  const failed = request?.status === 'failed'

  return (
    <div
      className="min-h-screen px-4 py-8 sm:py-12"
      style={{
        background:
          'radial-gradient(900px 420px at 50% -8%, var(--accent-soft), transparent 62%), var(--bg)',
      }}
    >
      <div className="mx-auto w-full max-w-2xl">
        <header className="flex items-center justify-between gap-3 mb-6">
          <div className="flex items-center gap-3">
            <span
              className="w-10 h-10 rounded-2xl grid place-items-center font-bold text-lg flex-none"
              style={{ background: 'var(--accent)', color: 'var(--accent-ink)' }}
            >
              T
            </span>
            <div>
              <p className="kicker mb-0.5">Canal de Tensura</p>
              <h1 className="text-lg font-semibold leading-tight">Stickers para el canal</h1>
            </div>
          </div>
          <a
            className="btn btn-ghost btn-sm"
            href={CHANNEL_LINK}
            target="_blank"
            rel="noreferrer"
          >
            <Icon name="external" size={14} /> Ver canal
          </a>
        </header>

        <Panel className="p-5 sm:p-7">
          {restoring ? (
            <div className="py-12 flex flex-col items-center gap-3 text-mute">
              <Spinner size={22} />
              <p className="text-sm">Cargando…</p>
            </div>
          ) : processing ? (
            <div className="py-2">
              <div className="flex items-center gap-3">
                <span
                  className="w-11 h-11 rounded-2xl grid place-items-center flex-none"
                  style={{ background: 'var(--accent-soft)' }}
                >
                  <Spinner size={22} />
                </span>
                <div>
                  <p className="kicker mb-0.5">Revisión de contenido</p>
                  <h2 className="text-xl font-semibold">Analizando tu sticker…</h2>
                </div>
              </div>
              <p className="text-sm text-mute mt-3">
                Estamos verificando tu archivo antes de publicarlo en el canal. Este proceso puede
                tardar unos segundos.
              </p>

              <div className="mt-5 h-2 rounded-full overflow-hidden" style={{ background: 'var(--surface-variant)' }}>
                <div
                  className="h-full rounded-full transition-all duration-700"
                  style={{ width: `${progress}%`, background: 'var(--accent)' }}
                />
              </div>

              <div className="mt-5 space-y-2.5">
                {ANALYSIS_STEPS.map((item, index) => {
                  const complete = index < step
                  const current = index === step
                  return (
                    <div
                      key={item.title}
                      className="flex items-start gap-3 rounded-xl px-3.5 py-3"
                      style={{
                        background: current ? 'var(--surface-variant)' : 'transparent',
                        border: `1px solid ${current ? 'var(--border)' : 'transparent'}`,
                      }}
                    >
                      <span className="mt-0.5 flex-none">
                        {complete ? (
                          <Icon name="checkCircle" size={18} className="text-success" />
                        ) : current ? (
                          <Spinner size={18} />
                        ) : (
                          <Icon name="clock" size={18} className="text-mute opacity-60" />
                        )}
                      </span>
                      <div>
                        <p className={'text-sm font-medium ' + (current ? '' : complete ? '' : 'text-mute')}>
                          {item.title}
                        </p>
                        <p className="text-xs text-mute mt-0.5">{item.detail}</p>
                      </div>
                    </div>
                  )
                })}
              </div>
              <p className="text-[11px] text-mute mt-4">
                No cierres esta página. El resultado aparecerá automáticamente al terminar el
                análisis.
              </p>
            </div>
          ) : done ? (
            <div className="py-4 text-center">
              <span
                className="w-14 h-14 rounded-full grid place-items-center mx-auto"
                style={{ background: 'var(--accent-soft)' }}
              >
                <Icon name="checkCircle" size={28} className="text-success" />
              </span>
              <p className="kicker mt-4 mb-1">Publicación completada</p>
              <h2 className="text-xl font-semibold">¡Tu sticker ya está en el canal!</h2>
              <p className="text-sm text-mute mt-2 max-w-md mx-auto">
                El sticker pasó el análisis de contenido y se publicó correctamente en el canal de
                Tensura.
              </p>
              <div className="flex gap-2 justify-center flex-wrap mt-5">
                <a className="btn btn-primary" href={CHANNEL_LINK} target="_blank" rel="noreferrer">
                  <Icon name="external" size={15} /> Abrir el canal
                </a>
                <Btn onClick={resetForNew}>
                  <Icon name="upload" size={15} /> Enviar otro sticker
                </Btn>
              </div>
            </div>
          ) : failed ? (
            <div className="py-4 text-center">
              <span
                className="w-14 h-14 rounded-full grid place-items-center mx-auto"
                style={{ background: 'var(--surface-variant)' }}
              >
                <Icon name="xCircle" size={28} className="text-danger" />
              </span>
              <p className="kicker mt-4 mb-1">No disponible</p>
              <h2 className="text-xl font-semibold">No se pudo publicar el sticker</h2>
              <p className="text-sm text-mute mt-2 max-w-md mx-auto">
                {request?.error ||
                  'El archivo no pasó la revisión o no se pudo procesar. Inténtalo de nuevo con otro archivo.'}
              </p>
              <div className="flex justify-center mt-5">
                <Btn variant="primary" onClick={resetForNew}>
                  <Icon name="refresh" size={15} /> Intentar de nuevo
                </Btn>
              </div>
            </div>
          ) : (
            <>
              <div className="mb-5">
                <p className="kicker mb-1">Envío público</p>
                <h2 className="text-xl font-semibold">Comparte un sticker con el canal</h2>
                <p className="text-sm text-mute mt-1.5">
                  Sube una imagen o un video y lo convertiremos en sticker. No necesitas iniciar
                  sesión: tu sticker se publicará directamente en el canal tras pasar el análisis
                  de contenido.
                </p>
              </div>

              {error ? (
                <div className="mb-4">
                  <Notice tone="danger">{error}</Notice>
                </div>
              ) : null}

              <div className="space-y-4">
                <Field label="Tipo de sticker">
                  <Select
                    value={kind}
                    onChange={(event: any) => {
                      setKind(event.target.value)
                      setError('')
                    }}
                  >
                    <option value="normal">Sticker normal (imagen o video)</option>
                    <option value="audio">Sticker con audio (video)</option>
                  </Select>
                </Field>

                <Field
                  label="Archivo"
                  hint="JPG, PNG, WEBP, GIF, MP4, MOV o WEBM. Máximo 16 MB."
                >
                  <input
                    ref={inputRef}
                    type="file"
                    accept={ACCEPT}
                    className="input file:me-3 file:rounded-lg file:border-0 file:px-3 file:py-1.5 file:text-sm"
                    onChange={(event: any) => pickFile(event.target.files?.[0] || null)}
                  />
                </Field>

                {file ? (
                  <div
                    className="rounded-2xl p-3 flex items-center gap-3"
                    style={{ background: 'var(--surface-variant)', border: '1px solid var(--border)' }}
                  >
                    <div
                      className="w-16 h-16 rounded-xl overflow-hidden grid place-items-center flex-none"
                      style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}
                    >
                      {previewUrl ? (
                        mimeOf(file).startsWith('video/') ? (
                          <video src={previewUrl} className="w-full h-full object-cover" muted playsInline />
                        ) : (
                          <img src={previewUrl} alt="Vista previa" className="w-full h-full object-cover" />
                        )
                      ) : (
                        <Icon name="file" size={20} className="text-mute" />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium truncate">{file.name}</p>
                      <p className="text-[11px] text-mute mt-0.5">
                        {mimeOf(file) || 'formato desconocido'} · {formatBytes(file.size)}
                      </p>
                    </div>
                    <Btn
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        pickFile(null)
                        if (inputRef.current) inputRef.current.value = ''
                      }}
                    >
                      <Icon name="x" size={14} />
                    </Btn>
                  </div>
                ) : null}

                <Field
                  label="Mensaje (opcional)"
                  hint="Puedes añadir una descripción breve para acompañar tu sticker."
                >
                  <Textarea
                    value={note}
                    maxLength={500}
                    onChange={(event: any) => setNote(event.target.value)}
                    placeholder="Ej. Sticker de bienvenida para el canal…"
                  />
                </Field>

                <Btn
                  variant="primary"
                  className="w-full justify-center"
                  disabled={!file || submitting}
                  onClick={submit}
                >
                  <Icon name={submitting ? 'refresh' : 'upload'} size={15} />
                  {submitting ? 'Enviando…' : 'Enviar sticker al canal'}
                </Btn>
              </div>
            </>
          )}
        </Panel>

        <Panel className="p-5 mt-4">
          <div className="flex items-center gap-2 mb-2">
            <Icon name="shield" size={16} />
            <h2 className="text-sm font-semibold">Normas del canal</h2>
          </div>
          <ul className="text-xs text-mute space-y-1.5 leading-relaxed">
            <li>• Sin contenido ofensivo, violento, sexual, político o engañoso.</li>
            <li>• Respeta los derechos de autor y la privacidad de otras personas.</li>
            <li>• Los stickers que no cumplen las normas no se publican en el canal.</li>
          </ul>
          <p className="text-[11px] text-mute mt-3 leading-relaxed">
            Todos los envíos pasan por un análisis automático de contenido antes de su publicación.
          </p>
        </Panel>

        <footer className="mt-6 flex items-center justify-between gap-3 flex-wrap text-[11px] text-mute">
          <span>© Tensura · Canal oficial de stickers</span>
          <a className="link" href="/panel/login">
            Acceso administrador
          </a>
        </footer>
      </div>
    </div>
  )
}

function mimeOf(file: File) {
  const raw = String(file.type || '').toLowerCase().split(';')[0].trim()
  if (raw) return raw === 'image/jpg' ? 'image/jpeg' : raw
  const name = String(file.name || '').toLowerCase()
  if (/\.jpe?g$/.test(name)) return 'image/jpeg'
  if (/\.png$/.test(name)) return 'image/png'
  if (/\.webp$/.test(name)) return 'image/webp'
  if (/\.gif$/.test(name)) return 'image/gif'
  if (/\.mp4$/.test(name)) return 'video/mp4'
  if (/\.mov$/.test(name)) return 'video/quicktime'
  if (/\.webm$/.test(name)) return 'video/webm'
  return raw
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
