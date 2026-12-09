import { useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { api } from '../lib/api'
import Icon from '../lib/icons'
import { useOverview } from '../lib/useOverview'
import PairModal from '../components/PairModal'
import { Badge, Btn, Empty, Input, Modal, Notice, PageHeader, Panel, Skel, StatusBadge } from '../components/ui'

export default function Bots() {
  const navigate = useNavigate()
  const { data, loading, error, refresh } = useOverview(9000)
  const [query, setQuery] = useState('')
  const [pairOpen, setPairOpen] = useState(false)
  const [busy, setBusy] = useState('')
  const [remove, setRemove] = useState<any>(null)

  const bots = useMemo(() => {
    const list = data?.bots || []
    const search = query.trim().toLowerCase()
    if (!search) return list
    return list.filter(bot => [bot.name, bot.phone, bot.botId, bot.status].some(value => String(value || '').toLowerCase().includes(search)))
  }, [data?.bots, query])

  const act = async (botId: string, action: 'start' | 'stop') => {
    setBusy(botId + action)
    try {
      await api.botAction(botId, action)
      await refresh(true)
    } catch (err: any) {
      alert(err?.message || 'No se pudo completar la acción.')
    } finally {
      setBusy('')
    }
  }

  const doDelete = async () => {
    if (!remove) return
    setBusy('delete')
    try {
      await api.deleteBot(remove.botId)
      setRemove(null)
      await refresh(true)
    } catch (err: any) {
      alert(err?.message || 'No se pudo eliminar el sub bot.')
    } finally {
      setBusy('')
    }
  }

  return (
    <div>
      <PageHeader
        kicker="Cuentas"
        title="Sub bots"
        subtitle="Vincula, inicia, detén o elimina las cuentas de WhatsApp que administra Tensura."
        actions={<Btn variant="primary" onClick={() => setPairOpen(true)}><Icon name="plus" size={16} /> Vincular sub bot</Btn>}
      />

      {error ? <div className="mb-4"><Notice tone="danger">{error}</Notice></div> : null}

      <div className="flex items-center gap-2 mb-4">
        <div className="relative flex-1 max-w-md">
          <Icon name="search" size={16} className="absolute start-3 top-1/2 -translate-y-1/2 text-mute" />
          <Input value={query} onChange={(event: any) => setQuery(event.target.value)} placeholder="Buscar por nombre, número o estado…" className="ps-9" />
        </div>
        <Badge tone="plain">{bots.length} cuenta(s)</Badge>
      </div>

      <Panel>
        {loading && !data ? (
          <div className="p-4 space-y-2"><Skel height={64} /><Skel height={64} /><Skel height={64} /></div>
        ) : bots.length ? (
          <div className="divide-y divide-line">
            {bots.map(bot => (
              <div key={bot.botId} className="p-4 flex items-start gap-3 flex-wrap">
                <span className={'status-dot mt-1.5 ' + (bot.connected ? 'online' : bot.status === 'error' ? 'error' : bot.status === 'pairing' ? 'pairing' : '')} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <Link to={`/bots/${bot.botId}`} className="font-semibold hover:underline truncate">{bot.name || `+${bot.botId}`}</Link>
                    <StatusBadge status={bot.status} connected={bot.connected} />
                    {!bot.enabled ? <Badge tone="plain">Deshabilitado</Badge> : null}
                  </div>
                  <p className="text-xs text-mute mono mt-1">+{bot.phone || bot.botId}</p>
                  <div className="flex gap-3 mt-1.5 text-[11px] text-mute flex-wrap">
                    <span>Creado: {formatDate(bot.createdAt)}</span>
                    {bot.lastStartedAt ? <span>Inicio: {formatDate(bot.lastStartedAt)}</span> : null}
                  </div>
                  {bot.lastError ? <p className="text-xs text-danger mt-2">{bot.lastError}</p> : null}
                </div>
                <div className="flex items-center gap-1.5 ms-auto">
                  <Btn variant="ghost" size="sm" onClick={() => navigate(`/bots/${bot.botId}`)}><Icon name="settings" size={14} /> Ajustes</Btn>
                  {bot.connected ? (
                    <Btn variant="ghost" size="sm" disabled={busy === bot.botId + 'stop'} onClick={() => act(bot.botId, 'stop')}><Icon name="stop" size={14} /> Detener</Btn>
                  ) : (
                    <Btn variant="ghost" size="sm" disabled={busy === bot.botId + 'start'} onClick={() => act(bot.botId, 'start')}><Icon name="play" size={14} /> Iniciar</Btn>
                  )}
                  <Btn variant="ghost" size="sm" onClick={() => setRemove(bot)} title="Eliminar"><Icon name="trash" size={14} /></Btn>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <Empty text={query ? 'No encontré sub bots con esa búsqueda.' : 'Todavía no tienes sub bots vinculados.'}>
            {!query ? <Btn variant="primary" size="sm" className="mt-3" onClick={() => setPairOpen(true)}><Icon name="plus" size={14} /> Vincular el primero</Btn> : null}
          </Empty>
        )}
      </Panel>

      <PairModal open={pairOpen} onClose={() => setPairOpen(false)} onDone={() => void refresh(true)} />
      <Modal open={Boolean(remove)} onClose={() => setRemove(null)} title="Eliminar sub bot" width={460}>
        <p className="text-sm text-mute">
          Se eliminará <strong className="text-ink">{remove?.name || remove?.botId}</strong> del panel y se borrará su sesión local. Esta acción no cierra la sesión en WhatsApp, pero Tensura dejará de controlarla.
        </p>
        <div className="flex gap-2 mt-5">
          <Btn variant="ghost" className="flex-1 justify-center" onClick={() => setRemove(null)}>Cancelar</Btn>
          <Btn variant="danger" className="flex-1 justify-center" disabled={busy === 'delete'} onClick={doDelete}><Icon name="trash" size={14} /> Eliminar</Btn>
        </div>
      </Modal>
    </div>
  )
}

function formatDate(value?: string | null) {
  if (!value) return '—'
  try { return new Date(value).toLocaleDateString('es', { day: '2-digit', month: 'short', year: 'numeric' }) } catch { return '—' }
}
