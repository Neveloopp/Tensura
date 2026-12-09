import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { api, type BotSettings as Settings } from '../lib/api'
import { useAuth } from '../lib/auth'
import Icon from '../lib/icons'
import { Badge, Btn, ErrorBox, Field, Input, Notice, PageHeader, Panel, Select, Skel, Switch, Textarea } from '../components/ui'

type Loaded = { botId: string; main: boolean; name: string; phone: string; settings: Settings }

export default function BotSettingsPage({ mainOnly = false }: { mainOnly?: boolean }) {
  const params = useParams()
  const navigate = useNavigate()
  const { session } = useAuth()
  const [botId, setBotId] = useState(params.botId || '')
  const [data, setData] = useState<Loaded | null>(null)
  const [form, setForm] = useState<Settings | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState('')
  const [prefixText, setPrefixText] = useState('')

  useEffect(() => {
    let alive = true
    async function load() {
      setLoading(true)
      setError('')
      try {
        let id = params.botId || ''
        if (!id) {
          const overview = await api.overview()
          id = overview.main.botId
          if (alive) setBotId(id)
        }
        if (!id) throw new Error('No se encontró el bot principal.')
        const loaded = await api.botSettings(id)
        if (!alive) return
        setData(loaded)
        setForm(loaded.settings)
        setPrefixText(Array.isArray(loaded.settings.prefijo) ? loaded.settings.prefijo.join(', ') : String(loaded.settings.prefijo || ''))
      } catch (err: any) {
        if (alive) setError(String(err?.message || err))
      } finally {
        if (alive) setLoading(false)
      }
    }
    void load()
    return () => { alive = false }
  }, [params.botId, mainOnly])

  const isMain = Boolean(data?.main)
  const update = (key: keyof Settings, value: any) => setForm(current => current ? { ...current, [key]: value } : current)

  const save = async () => {
    if (!form || !botId) return
    setSaving(true)
    setError('')
    setSaved('')
    try {
      const patch = {
        namebot: form.namebot,
        namebot2: form.namebot2,
        owner: form.owner,
        link: form.link,
        banner: form.banner,
        menuGif: form.menuGif,
        menuType: form.menuType,
        menuStyle: form.menuStyle,
        menuCustom: form.menuCustom || '',
        prefijo: prefixText.split(',').map(item => item.trim()).filter(Boolean),
        antiprivado: Boolean(form.antiprivado),
        idcanal: form.idcanal,
        namecanal: form.namecanal,
      }
      const result = await api.saveBotSettings(botId, patch)
      setForm(result.settings)
      setSaved(
        result.remoteApplied === false
          ? 'Cambios guardados en el panel, pero el nodo remoto no confirmó la actualización. Revisa que el agente del nodo esté actualizado.'
          : 'Cambios guardados. El bot los aplicará en el próximo mensaje, sin reiniciar.'
      )
    } catch (err: any) {
      setError(String(err?.message || err))
    } finally {
      setSaving(false)
    }
  }

  if (loading) {
    return (
      <div>
        <PageHeader kicker="Ajustes" title="Cargando bot…" />
        <Panel className="p-5 space-y-3"><Skel height={40} /><Skel height={40} /><Skel height={120} /></Panel>
      </div>
    )
  }
  if (error && !form) return <div><PageHeader kicker="Ajustes" title="Bot no disponible" /><ErrorBox message={error} onRetry={() => navigate(0)} /></div>
  if (!form) return null

  return (
    <div>
      <PageHeader
        kicker={isMain ? 'Bot principal' : 'Sub bot'}
        title={isMain ? (data?.name || 'Bot principal') : (data?.name || `+${botId}`)}
        subtitle={isMain ? 'Nombre, foto/video del menú y diseño que verán todos los usuarios del bot principal.' : 'Personaliza esta cuenta sin afectar a los demás sub bots.'}
        actions={
          <>
            <Link to="/bots" className="btn btn-ghost btn-sm"><Icon name="arrowLeft" size={14} /> Volver</Link>
            <Btn variant="primary" onClick={save} disabled={saving}><Icon name={saving ? 'refresh' : 'check'} size={15} /> {saving ? 'Guardando…' : 'Guardar cambios'}</Btn>
          </>
        }
      />

      {error ? <div className="mb-4"><Notice tone="danger">{error}</Notice></div> : null}
      {saved ? <div className="mb-4"><Notice tone="ok">{saved}</Notice></div> : null}

      <div className="grid lg:grid-cols-[1.15fr_.85fr] gap-4 items-start">
        <div className="space-y-4">
          <Panel className="p-5">
            <div className="flex items-center gap-2 mb-4">
              <Icon name="robot" size={18} />
              <h2 className="font-semibold">Identidad</h2>
              {isMain ? <Badge tone="plain">Principal</Badge> : <Badge tone="plain" className="mono">+{data?.phone || botId}</Badge>}
            </div>
            <div className="grid sm:grid-cols-2 gap-4">
              <Field label="Nombre del bot" hint="Aparece en el menú, infobot y mensajes.">
                <Input value={form.namebot} maxLength={60} onChange={(e: any) => update('namebot', e.target.value)} placeholder="Tensura" />
              </Field>
              <Field label="Nombre corto" hint="Se usa en el pie del menú.">
                <Input value={form.namebot2} maxLength={60} onChange={(e: any) => update('namebot2', e.target.value)} placeholder="Tensura" />
              </Field>
              <Field label="Owner" hint="Número del dueño mostrado en el menú.">
                <Input value={form.owner} onChange={(e: any) => update('owner', e.target.value.replace(/\D/g, ''))} placeholder="521234567890" inputMode="numeric" />
              </Field>
              <Field label="Enlace" hint="Enlace que aparece al final del menú.">
                <Input value={form.link} onChange={(e: any) => update('link', e.target.value)} placeholder="https://…" />
              </Field>
              <Field label="Prefijos" hint="Sepáralos con comas. Ejemplo: #, ., !">
                <Input value={prefixText} onChange={(e: any) => setPrefixText(e.target.value)} placeholder="#, ., !" />
              </Field>
              <Field label="Antiprivado" hint="Ignora mensajes privados de personas que no son owner.">
                <div className="h-[42px] flex items-center"><Switch checked={Boolean(form.antiprivado)} onChange={value => update('antiprivado', value)} label={form.antiprivado ? 'Activado' : 'Desactivado'} /></div>
              </Field>
            </div>
          </Panel>

          <Panel className="p-5">
            <div className="flex items-center gap-2 mb-4">
              <Icon name="image" size={18} />
              <h2 className="font-semibold">Menú</h2>
              <Badge tone="plain">Video o imagen</Badge>
            </div>
            <div className="space-y-4">
              <Field label="URL del video o imagen del menú" hint="Pega un enlace directo (mp4, webm, jpg, png, webp o gif). Si está vacío, se usará el banner.">
                <Input value={form.menuGif} onChange={(e: any) => update('menuGif', e.target.value)} placeholder="https://…/menu.mp4" />
              </Field>
              <div className="grid sm:grid-cols-2 gap-4">
                <Field label="Tipo de archivo">
                  <Select value={form.menuType} onChange={(e: any) => update('menuType', e.target.value)}>
                    <option value="auto">Detectar automáticamente</option>
                    <option value="video">Video (mp4/webm)</option>
                    <option value="image">Imagen (jpg/png/webp)</option>
                  </Select>
                </Field>
                <Field label="Diseño del menú">
                  <Select value={form.menuStyle} onChange={(e: any) => update('menuStyle', e.target.value)}>
                    <option value="clasico">Clásico · categorías</option>
                    <option value="minimal">Minimal · lista limpia</option>
                    <option value="tarjetas">Tarjetas · bloques</option>
                  </Select>
                </Field>
              </div>
              <Field
                label="Menú personalizado completo (opcional)"
                hint="Si lo llenas, reemplaza el menú generado. Placeholders: {nombre}, {nombre2}, {prefijo}, {usuario}, {comandos}, {uptime}, {owner}, {link} y {categorias}. Usa {categorias} para insertar automáticamente la lista completa de comandos."
              >
                <Textarea
                  value={form.menuCustom || ''}
                  onChange={(e: any) => update('menuCustom', e.target.value)}
                  rows={11}
                  spellCheck={false}
                  placeholder="Escribe aquí el menú completo o carga la plantilla."
                  className="font-mono text-xs leading-relaxed"
                />
              </Field>
              <div className="flex flex-wrap gap-2">
                <Btn type="button" size="sm" variant="ghost" onClick={() => update('menuCustom', MENU_TEMPLATE)}>
                  <Icon name="file" size={14} /> Cargar plantilla completa
                </Btn>
                {form.menuCustom ? (
                  <Btn type="button" size="sm" variant="ghost" onClick={() => update('menuCustom', '')}>
                    <Icon name="x" size={14} /> Quitar personalización
                  </Btn>
                ) : null}
              </div>
              <Field label="Banner alternativo" hint="Imagen que se envía si el video/imagen del menú falla.">
                <Input value={form.banner} onChange={(e: any) => update('banner', e.target.value)} placeholder="https://…/banner.jpg" />
              </Field>
            </div>
          </Panel>

          <Panel className="p-5">
            <div className="flex items-center gap-2 mb-4">
              <Icon name="server" size={18} />
              <h2 className="font-semibold">Canal y extras</h2>
            </div>
            <div className="grid sm:grid-cols-2 gap-4">
              <Field label="ID del canal" hint="Formato 123456789@newsletter.">
                <Input value={form.idcanal} onChange={(e: any) => update('idcanal', e.target.value)} placeholder="123456789@newsletter" />
              </Field>
              <Field label="Nombre del canal">
                <Input value={form.namecanal} onChange={(e: any) => update('namecanal', e.target.value)} placeholder="Canal de Tensura" />
              </Field>
            </div>
          </Panel>
        </div>

        <div className="space-y-4 lg:sticky lg:top-4">
          <Panel className="p-5">
            <p className="kicker mb-3">Vista previa</p>
            <div className="rounded-xl p-4 mb-3" style={{ background: 'var(--surface-variant)', border: '1px solid var(--border)' }}>
              <div className="flex items-center gap-2.5">
                <span className="w-9 h-9 rounded-xl grid place-items-center" style={{ background: 'var(--accent-soft)' }}><Icon name="robot" size={17} /></span>
                <div className="min-w-0">
                  <p className="text-sm font-semibold truncate">{form.namebot || 'Tensura'}</p>
                  <p className="text-[11px] text-mute">Prefijo {prefixText.split(',')[0]?.trim() || '—'}</p>
                </div>
              </div>
            </div>
            <pre className="menu-preview">{menuPreview(form, prefixText.split(',')[0]?.trim() || '#')}</pre>
          </Panel>

          <Panel className="p-5">
            <p className="kicker mb-2">Medio actual</p>
            <MenuMedia url={form.menuGif} type={form.menuType} />
            <p className="text-xs text-mute mt-3 break-all">{form.menuGif || 'Sin URL configurada'}</p>
          </Panel>

          <Panel className="p-5">
            <p className="kicker mb-2">Permisos</p>
            <p className="text-xs text-mute leading-relaxed">
              {isMain
                ? 'Solo la cuenta owner puede modificar el bot principal.'
                : `Esta cuenta pertenece a ${session?.account?.oauthUsername || session?.account?.oauthName || 'tu cuenta'} y solo tú puedes editar sus ajustes.`}
            </p>
          </Panel>
        </div>
      </div>
    </div>
  )
}

const MENU_TEMPLATE = `╭─〔 {nombre} 〕
│ ฅ^•ﻌ•^ฅ Hola, {usuario}
│
│ ➛ Prefijo: {prefijo}
│ ➛ Comandos: {comandos}
│ ➛ Uptime: {uptime}
│ ➛ Owner: {owner}
╰────────────

{categorias}

> {nombre2} · v1.0
> {link}`

function categoryPreview(form: Settings, prefix: string) {
  if (form.menuStyle === 'minimal') {
    return `— INFORMACIÓN
  ${prefix}menu
  ${prefix}ping
  ${prefix}infobot

— GRUPOS
  ${prefix}antilink
  ${prefix}welcome`
  }
  if (form.menuStyle === 'tarjetas') {
    return `ℹ️ INFORMACIÓN
  ▸ ${prefix}menu
  ▸ ${prefix}ping

👥 GRUPOS
  ▸ ${prefix}antilink
  ▸ ${prefix}welcome`
  }
  return `╭─〔 ℹ️ INFORMACIÓN 〕
│ ✦ ${prefix}menu
│ ✦ ${prefix}ping
│ ✦ ${prefix}infobot
╰────────────

╭─〔 👥 GRUPOS 〕
│ ✦ ${prefix}antilink
│ ✦ ${prefix}welcome
│ ✦ ${prefix}warn
╰────────────`
}

function menuPreview(form: Settings, prefix: string) {
  const name = (form.namebot || 'Tensura').toUpperCase()
  const categories = categoryPreview(form, prefix)
  const template = String(form.menuCustom || '').trim()
  if (template) {
    const values: Record<string, string> = {
      nombre: form.namebot || 'Tensura',
      nombre2: form.namebot2 || form.namebot || 'Tensura',
      prefijo: prefix,
      usuario: 'Usuario',
      comandos: '24',
      uptime: '2h 14m',
      owner: form.owner || '—',
      link: form.link || '',
      categorias: categories,
    }
    values.menu = categories
    let text = template
    for (const [key, value] of Object.entries(values)) text = text.split(`{${key}}`).join(value)
    return text
  }
  if (form.menuStyle === 'minimal') {
    return `✦ ${form.namebot || 'Tensura'}\nUsuario · 24 comandos · prefijo ${prefix}\n\n${categories}\n\n> ${form.namebot2 || form.namebot || 'Tensura'} · v1.0`
  }
  if (form.menuStyle === 'tarjetas') {
    return `┏━━━━━━━━━━━━━━━━━━┓\n┃ ${name.slice(0, 18).padEnd(18)} ┃\n┗━━━━━━━━━━━━━━━━━━┛\nHola Usuario · 24 comandos\nPrefijo: ${prefix} · Uptime: 2h 14m\n\n${categories}\n\n> ${form.namebot2 || name} · v1.0`
  }
  return `╭─〔 ${name} 〕\n│ ฅ^•ﻌ•^ฅ Hola, Usuario\n│\n│ ➛ Prefijo: ${prefix}\n│ ➛ Comandos: 24\n│ ➛ Uptime: 2h 14m\n│ ➛ Owner: ${form.owner || '—'}\n╰────────────\n\n${categories}\n\n> ${form.namebot2 || name} · v1.0\n> ${form.link || 'https://…'}`
}

function MenuMedia({ url, type }: { url: string; type: string }) {
  if (!url) {
    return <div className="rounded-xl p-5 text-center text-xs text-mute" style={{ border: '1px dashed var(--border)' }}><Icon name="image" size={20} className="mx-auto mb-2 opacity-60" />Sin medio configurado</div>
  }
  const image = type === 'image' || /\.(png|jpe?g|webp|gif)(\?|$)/i.test(url)
  if (image) {
    return <img src={url} alt="Vista previa del menú" className="rounded-xl w-full object-cover" style={{ maxHeight: 220, border: '1px solid var(--border)' }} />
  }
  return <video src={url} className="rounded-xl w-full" style={{ maxHeight: 220, border: '1px solid var(--border)' }} muted playsInline controls />
}
