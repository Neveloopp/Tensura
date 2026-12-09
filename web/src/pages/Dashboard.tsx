import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { api } from '../lib/api'
import { isOwner, useAuth } from '../lib/auth'
import Icon from '../lib/icons'
import { useOverview } from '../lib/useOverview'
import PairModal from '../components/PairModal'
import { Badge, Btn, Empty, Notice, PageHeader, Panel, Skel, Stat, StatusBadge } from '../components/ui'

export default function Dashboard() {
  const { session } = useAuth()
  const owner = isOwner(session)
  const navigate = useNavigate()
  const { data, loading, error, refresh } = useOverview(9000)
  const [pairOpen, setPairOpen] = useState(false)
  const [busy, setBusy] = useState<string>('')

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

  const bots = data?.bots || []
  const online = data?.stats.online || 0
  const errors = bots.filter(bot => bot.status === 'error')

  return (
    <div>
      <PageHeader
        kicker="Resumen"
        title={`Hola${session?.account?.oauthName ? `, ${session.account.oauthName.split(' ')[0]}` : ''}`}
        subtitle="Revisa el estado de tu bot principal, tus sub bots y las tareas pendientes."
        actions={
          <>
            <Btn onClick={() => setPairOpen(true)}><Icon name="plus" size={16} /> Vincular sub bot</Btn>
            <Btn variant="primary" onClick={() => navigate(owner ? '/main' : '/bots')}><Icon name={owner ? 'robot' : 'settings'} size={16} /> {owner ? 'Bot principal' : 'Mis bots'}</Btn>
          </>
        }
      />

      {error ? <div className="mb-4"><Notice tone="danger">{error}</Notice></div> : null}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Stat label="Sub bots" value={loading ? '—' : data?.stats.total || 0} sub={`${online} en línea`} />
        <Stat label="Habilitados" value={loading ? '—' : data?.stats.enabled || 0} sub="Se inician solos" />
        <Stat label="Vinculando" value={loading ? '—' : data?.stats.pairing || 0} sub="Sesiones pendientes" />
        <Stat label="Bot principal" value={loading ? '—' : data?.main.connected ? 'Activo' : 'Offline'} sub={data?.main.name || 'Tensura'} />
      </div>

      <div className="grid lg:grid-cols-[1.4fr_.6fr] gap-4 mt-4">
        <Panel className="p-5 relative overflow-hidden">
          <div className="absolute inset-0 pointer-events-none opacity-30" style={{ backgroundImage: 'radial-gradient(circle at 85% 20%, var(--accent-soft), transparent 45%)' }} />
          <div className="relative flex items-start justify-between gap-4 flex-wrap">
            <div>
              <p className="kicker mb-2">Bot principal</p>
              <div className="flex items-center gap-3">
                <span className="w-11 h-11 rounded-2xl grid place-items-center" style={{ background: 'var(--accent-soft)', border: '1px solid var(--border)' }}><Icon name="robot" size={22} /></span>
                <div>
                  <h2 className="text-xl font-semibold">{data?.main.name || 'Tensura'}</h2>
                  <p className="text-xs text-mute mono">{data?.main.botId ? `+${data.main.botId}` : 'Sin conexión'}</p>
                </div>
              </div>
              <div className="flex items-center gap-2 mt-4 flex-wrap">
                <Badge tone={data?.main.connected ? 'ok' : 'danger'}>{data?.main.connected ? 'Conectado' : 'Desconectado'}</Badge>
                {owner ? <Badge tone="plain">Control total</Badge> : <Badge tone="plain">Solo lectura</Badge>}
              </div>
            </div>
            {owner ? (
              <Link to="/main" className="btn btn-primary btn-sm"><Icon name="edit" size={14} /> Editar nombre y menú</Link>
            ) : (
              <Badge tone="plain"><Icon name="lock" size={12} /> Solo owner</Badge>
            )}
          </div>
          <div className="relative grid sm:grid-cols-3 gap-2 mt-5">
            {[
              ['shield', 'Acceso', 'Raylais OAuth'],
              ['groups', 'Grupos', `${data?.bots.length || 0} sub bots`],
              ['activity', 'Estado', data?.main.connected ? 'Operativo' : 'Revisar'],
            ].map(([icon, label, value]) => (
              <div key={label} className="card p-3 flex items-center gap-2.5">
                <Icon name={icon} size={16} className="text-mute" />
                <div className="min-w-0">
                  <p className="text-[10px] uppercase tracking-[.12em] text-mute">{label}</p>
                  <p className="text-xs font-semibold truncate">{value}</p>
                </div>
              </div>
            ))}
          </div>
        </Panel>

        <Panel className="p-5">
          <p className="kicker mb-3">Acciones rápidas</p>
          <div className="space-y-2">
            <button className="group-row" onClick={() => setPairOpen(true)}>
              <span className="w-8 h-8 rounded-lg grid place-items-center" style={{ background: 'var(--accent-soft)' }}><Icon name="plus" size={15} /></span>
              <span className="flex-1"><span className="text-sm font-medium block">Vincular sub bot</span><span className="text-[11px] text-mute">QR o código</span></span>
              <Icon name="chevronRight" size={15} className="text-mute" />
            </button>
            <Link className="group-row" to="/groups">
              <span className="w-8 h-8 rounded-lg grid place-items-center" style={{ background: 'var(--accent-soft)' }}><Icon name="groups" size={15} /></span>
              <span className="flex-1"><span className="text-sm font-medium block">Funciones de grupo</span><span className="text-[11px] text-mute">Antilink, welcome y reglas</span></span>
              <Icon name="chevronRight" size={15} className="text-mute" />
            </Link>
            <Link className="group-row" to="/stickers">
              <span className="w-8 h-8 rounded-lg grid place-items-center" style={{ background: 'var(--accent-soft)' }}><Icon name="stickers" size={15} /></span>
              <span className="flex-1"><span className="text-sm font-medium block">Stickers</span><span className="text-[11px] text-mute">Solicitudes y revisión</span></span>
              <Icon name="chevronRight" size={15} className="text-mute" />
            </Link>
          </div>
        </Panel>
      </div>

      {errors.length ? (
        <div className="mt-4">
          <Notice tone="warn">
            {errors.length} sub bot(s) tienen error de sesión. Abre sus ajustes para revisar el detalle o vuelve a vincular la cuenta.
          </Notice>
        </div>
      ) : null}

      <div className="flex items-center justify-between gap-3 mt-7 mb-3">
        <div>
          <p className="kicker">Sub bots</p>
          <h2 className="text-lg font-semibold mt-1">Tus cuentas vinculadas</h2>
        </div>
        <Link to="/bots" className="text-sm link">Ver todos</Link>
      </div>

      <Panel>
        {loading && !data ? (
          <div className="p-4 space-y-2"><Skel height={56} /><Skel height={56} /><Skel height={56} /></div>
        ) : bots.length ? (
          <div className="divide-y divide-line">
            {bots.slice(0, 6).map(bot => (
              <div key={bot.botId} className="flex items-center gap-3 p-3.5 flex-wrap">
                <span className={'status-dot ' + (bot.connected ? 'online' : bot.status === 'error' ? 'error' : bot.status === 'pairing' ? 'pairing' : '')} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <Link to={`/bots/${bot.botId}`} className="text-sm font-semibold hover:underline truncate">{bot.name || `+${bot.botId}`}</Link>
                    <StatusBadge status={bot.status} connected={bot.connected} />
                  </div>
                  <p className="text-[11px] text-mute mono mt-0.5">+{bot.phone || bot.botId}</p>
                  {bot.lastError ? <p className="text-[11px] text-danger mt-1 line-clamp-1">{bot.lastError}</p> : null}
                </div>
                <div className="flex items-center gap-1.5">
                  <Link to={`/bots/${bot.botId}`} className="btn btn-ghost btn-sm" title="Ajustes"><Icon name="settings" size={14} /></Link>
                  {bot.connected ? (
                    <Btn variant="ghost" size="sm" disabled={busy === bot.botId + 'stop'} onClick={() => act(bot.botId, 'stop')} title="Detener"><Icon name="stop" size={14} /></Btn>
                  ) : (
                    <Btn variant="ghost" size="sm" disabled={busy === bot.botId + 'start'} onClick={() => act(bot.botId, 'start')} title="Iniciar"><Icon name="play" size={14} /></Btn>
                  )}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <Empty text="Todavía no has vinculado ningún sub bot.">
            <Btn variant="primary" size="sm" className="mt-3" onClick={() => setPairOpen(true)}><Icon name="plus" size={14} /> Vincular ahora</Btn>
          </Empty>
        )}
      </Panel>

      <PairModal open={pairOpen} onClose={() => setPairOpen(false)} onDone={() => void refresh(true)} />
    </div>
  )
}
