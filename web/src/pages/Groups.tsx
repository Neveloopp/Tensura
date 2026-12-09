import { useEffect, useMemo, useState } from 'react'
import { api, type Group } from '../lib/api'
import { isOwner, useAuth } from '../lib/auth'
import Icon from '../lib/icons'
import { Badge, Btn, Empty, ErrorBox, Field, Input, Notice, PageHeader, Panel, Select, Skel, Switch, Textarea } from '../components/ui'

export default function Groups() {
  const { session } = useAuth()
  const owner = isOwner(session)
  const [groups, setGroups] = useState<Group[] | null>(null)
  const [selected, setSelected] = useState<Group | null>(null)
  const [query, setQuery] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState('')

  const load = async () => {
    setLoading(true)
    setError('')
    try {
      const next = await api.groups()
      setGroups(next)
      setSelected(current => current ? next.find(group => group.id === current.id) || next[0] || null : next[0] || null)
    } catch (err: any) {
      setError(String(err?.message || err))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { void load() }, [])

  const filtered = useMemo(() => {
    const list = groups || []
    const search = query.trim().toLowerCase()
    if (!search) return list
    return list.filter(group => [group.title, group.id].some(value => String(value || '').toLowerCase().includes(search)))
  }, [groups, query])

  const update = (patch: Partial<Group>) => setSelected(current => current ? { ...current, ...patch } : current)

  const save = async () => {
    if (!selected) return
    setSaving(true)
    setError('')
    setSaved('')
    try {
      await api.saveGroup(selected.id, {
        antiLinks: selected.antiLinks,
        warnLimit: selected.warnLimit,
        welcome: { enabled: selected.welcomeEnabled, message: selected.welcomeMessage },
        farewell: { enabled: selected.farewellEnabled, message: selected.farewellMessage },
        rules: selected.rules,
        schedule: selected.schedule,
      })
      setSaved('Configuración del grupo guardada.')
      setGroups(current => current ? current.map(group => group.id === selected.id ? selected : group) : current)
    } catch (err: any) {
      setError(String(err?.message || err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div>
      <PageHeader
        kicker="Moderación"
        title="Grupos"
        subtitle="Activa antilink, define advertencias, personaliza bienvenidas y programa el cierre automático."
        actions={<Btn variant="ghost" onClick={load}><Icon name="refresh" size={15} /> Actualizar</Btn>}
      />

      {!owner ? <div className="mb-4"><Notice tone="warn">Puedes consultar los grupos donde participan tus sub bots, pero solo el owner puede cambiar la configuración global.</Notice></div> : null}
      {error ? <div className="mb-4"><ErrorBox message={error} onRetry={load} /></div> : null}

      <div className="grid lg:grid-cols-[360px_1fr] gap-4 items-start">
        <Panel className="p-3">
          <div className="relative mb-2">
            <Icon name="search" size={15} className="absolute start-3 top-1/2 -translate-y-1/2 text-mute" />
            <Input value={query} onChange={(event: any) => setQuery(event.target.value)} placeholder="Buscar grupo…" className="ps-9" />
          </div>
          {loading ? (
            <div className="space-y-2 p-1"><Skel height={48} /><Skel height={48} /><Skel height={48} /></div>
          ) : filtered.length ? (
            <div className="max-h-[65vh] overflow-y-auto scroll-thin space-y-0.5">
              {filtered.map(group => (
                <button key={group.id} className={'group-row ' + (selected?.id === group.id ? 'active' : '')} onClick={() => { setSelected(group); setSaved(''); setError('') }}>
                  <span className="w-8 h-8 rounded-lg grid place-items-center flex-none" style={{ background: 'var(--accent-soft)' }}><Icon name="groups" size={15} /></span>
                  <span className="min-w-0 flex-1">
                    <span className="text-sm font-medium block truncate">{group.title || group.id}</span>
                    <span className="text-[11px] text-mute flex items-center gap-1.5">
                      {group.antiLinks ? <><span className="status-dot online" /> Antilink</> : 'Sin antilink'}
                      {group.schedule.enabled ? ' · horario' : ''}
                    </span>
                  </span>
                </button>
              ))}
            </div>
          ) : (
            <Empty text={query ? 'Sin resultados.' : 'Aún no hay grupos registrados. Los grupos aparecen cuando los bots interactúan en ellos.'} />
          )}
        </Panel>

        {selected ? (
          <Panel className="p-5">
            <div className="flex items-start justify-between gap-3 flex-wrap mb-5">
              <div className="min-w-0">
                <p className="kicker">Grupo seleccionado</p>
                <h2 className="text-lg font-semibold truncate mt-1">{selected.title || selected.id}</h2>
                <p className="text-xs text-mute mono truncate">{selected.id}</p>
              </div>
              <Badge tone={selected.antiLinks ? 'ok' : 'plain'}>{selected.antiLinks ? 'Antilink activo' : 'Antilink inactivo'}</Badge>
            </div>

            {saved ? <div className="mb-4"><Notice tone="ok">{saved}</Notice></div> : null}

            <div className="space-y-5">
              <div className="grid sm:grid-cols-2 gap-4">
                <div className="card p-4">
                  <Switch checked={selected.antiLinks} onChange={value => update({ antiLinks: value })} label="Antilink" />
                  <p className="text-xs text-mute mt-2">Elimina enlaces de miembros no administradores y aplica advertencias.</p>
                </div>
                <Field label="Límite de advertencias" hint="Entre 1 y 10. Al llegar al límite, el miembro es expulsado.">
                  <Input type="number" min={1} max={10} value={selected.warnLimit} onChange={(event: any) => update({ warnLimit: Number(event.target.value) || 3 })} />
                </Field>
              </div>

              <div className="grid md:grid-cols-2 gap-4">
                <div className="card p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-sm font-semibold">Bienvenida</p>
                    <Switch checked={selected.welcomeEnabled} onChange={value => update({ welcomeEnabled: value })} />
                  </div>
                  <Textarea value={selected.welcomeMessage} onChange={(event: any) => update({ welcomeMessage: event.target.value })} placeholder="Hola {mencion}, bienvenido a {grupo}." />
                  <p className="text-[11px] text-mute">Variables: {'{mencion} {nombre} {grupo} {miembros} {reglas}'}</p>
                </div>
                <div className="card p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-sm font-semibold">Despedida</p>
                    <Switch checked={selected.farewellEnabled} onChange={value => update({ farewellEnabled: value })} />
                  </div>
                  <Textarea value={selected.farewellMessage} onChange={(event: any) => update({ farewellMessage: event.target.value })} placeholder="{nombre} salió de {grupo}." />
                  <p className="text-[11px] text-mute">Se envía cuando un miembro sale del grupo.</p>
                </div>
              </div>

              <Field label="Reglas del grupo" hint="Se incluyen en la bienvenida con la variable {reglas}.">
                <Textarea value={selected.rules} onChange={(event: any) => update({ rules: event.target.value })} placeholder="1. Respeto…" className="min-h-[110px]" />
              </Field>

              <div className="card p-4">
                <div className="flex items-center justify-between gap-3 mb-3">
                  <div>
                    <p className="text-sm font-semibold">Cierre automático</p>
                    <p className="text-xs text-mute">Abre y cierra el grupo según el horario.</p>
                  </div>
                  <Switch checked={selected.schedule.enabled} onChange={value => update({ schedule: { ...selected.schedule, enabled: value } })} />
                </div>
                <div className="grid sm:grid-cols-3 gap-3">
                  <Field label="Abrir">
                    <Input type="time" value={selected.schedule.openTime} disabled={!selected.schedule.enabled} onChange={(event: any) => update({ schedule: { ...selected.schedule, openTime: event.target.value } })} />
                  </Field>
                  <Field label="Cerrar">
                    <Input type="time" value={selected.schedule.closeTime} disabled={!selected.schedule.enabled} onChange={(event: any) => update({ schedule: { ...selected.schedule, closeTime: event.target.value } })} />
                  </Field>
                  <Field label="Zona horaria">
                    <Input value={selected.schedule.timezone} disabled={!selected.schedule.enabled} onChange={(event: any) => update({ schedule: { ...selected.schedule, timezone: event.target.value } })} placeholder="America/Bogota" />
                  </Field>
                </div>
              </div>

              <div className="flex justify-end gap-2">
                <Btn variant="ghost" onClick={() => { setSelected(groups?.find(group => group.id === selected.id) || selected); setSaved(''); }}>Descartar</Btn>
                <Btn variant="primary" onClick={save} disabled={!owner || saving}><Icon name={saving ? 'refresh' : 'check'} size={15} /> {saving ? 'Guardando…' : 'Guardar grupo'}</Btn>
              </div>
            </div>
          </Panel>
        ) : (
          <Panel className="p-5"><Empty text="Selecciona un grupo para configurarlo." /></Panel>
        )}
      </div>
    </div>
  )
}
