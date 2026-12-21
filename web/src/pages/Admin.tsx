import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../lib/api'
import Icon from '../lib/icons'
import { Badge, Btn, ErrorBox, Field, Input, Modal, Notice, PageHeader, Panel, Skel, Stat } from '../components/ui'

type PurgeResult = {
  dryRun: boolean
  deadline: string
  accounts: Array<{ id: string; phone: string; oauth: boolean; bots: number }>
  bots: Array<{ botId: string; phone: string; ownerAccountId: string }>
  keptAccounts: number
  protectedAccounts: number
  removedAccounts: number
  removedBots: number
  errors: string[]
}

export default function Admin() {
  const [simulation, setSimulation] = useState<PurgeResult | null>(null)
  const [result, setResult] = useState<PurgeResult | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [executed, setExecuted] = useState(false)
  const [phrase, setPhrase] = useState('')
  const [showAccounts, setShowAccounts] = useState(false)
  const [showBots, setShowBots] = useState(false)

  const simulate = async () => {
    setLoading(true)
    setError('')
    setExecuted(false)
    try {
      const data = await api.purge(true)
      setSimulation(data)
    } catch (err: any) {
      setError(String(err?.message || err))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { void simulate() }, [])

  const execute = async () => {
    setLoading(true)
    setError('')
    try {
      const data = await api.purge(false)
      setResult(data)
      setSimulation(data)
      setExecuted(true)
      setConfirmOpen(false)
      setPhrase('')
    } catch (err: any) {
      setError(String(err?.message || err))
    } finally {
      setLoading(false)
    }
  }

  const summary = result || simulation
  const deletable = simulation?.accounts.length || 0
  const bots = simulation?.bots.length || 0
  const deadline = useMemo(() => {
    if (!simulation?.deadline) return '—'
    try { return new Date(simulation.deadline).toLocaleString('es') } catch { return simulation.deadline }
  }, [simulation?.deadline])

  return (
    <div>
      <PageHeader
        kicker="Administración"
        title="Limpieza de cuentas"
        subtitle="Elimina las cuentas creadas antes de la migración a Raylais y sus sub bots, conservando owners y cuentas OAuth."
        actions={<Btn variant="ghost" onClick={simulate} disabled={loading}><Icon name="refresh" size={15} /> Recalcular</Btn>}
      />

      {error ? <div className="mb-4"><ErrorBox message={error} onRetry={simulate} /></div> : null}
      {result && !result.dryRun ? (
        <div className="mb-4">
          <Notice tone={result.errors.length ? 'warn' : 'ok'}>
            Purga ejecutada: {result.removedAccounts} cuenta(s) y {result.removedBots} bot(s) eliminados.
            {result.errors.length ? ` ${result.errors.length} error(es); revisa el detalle abajo.` : ' Sin errores.'}
          </Notice>
        </div>
      ) : null}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Stat label="Cuentas a borrar" value={loading && !simulation ? '—' : deletable} sub="Sin OAuth ni protección" />
        <Stat label="Cuentas a conservar" value={loading && !simulation ? '—' : simulation?.keptAccounts || 0} sub={`${simulation?.protectedAccounts || 0} protegida(s)`} />
        <Stat label="Bots a borrar" value={loading && !simulation ? '—' : bots} sub="Asociados a cuentas viejas" />
        <Stat label="Deadline" value="2026-12-08" sub={deadline} />
      </div>

      <div className="grid lg:grid-cols-[1.15fr_.85fr] gap-4 items-start mt-4">
        <Panel className="p-5">
          <div className="flex items-center gap-2 mb-3">
            <Icon name="activity" size={18} />
            <h2 className="font-semibold">Simulación</h2>
            <Badge tone="plain">{simulation ? 'Dry run' : 'Pendiente'}</Badge>
          </div>
          <p className="text-sm text-mute leading-relaxed">
            La simulación no borra nada. Se conservan las cuentas con OAuth de Raylais, las cuentas con rol owner y los números protegidos. Los bots que pertenecen a cuentas eliminadas también se eliminan, incluidos sus registros remotos.
          </p>
          {loading && !simulation ? <div className="mt-4 space-y-2"><Skel height={42} /><Skel height={42} /></div> : null}
          {simulation ? (
            <div className="mt-4 space-y-2 text-sm">
              <Row label="Cuentas eliminables" value={simulation.accounts.length} />
              <Row label="Bots eliminables" value={simulation.bots.length} />
              <Row label="Cuentas conservadas" value={simulation.keptAccounts} />
              <Row label="Cuentas protegidas" value={simulation.protectedAccounts} />
              <Row label="Errores" value={simulation.errors.length} danger={simulation.errors.length > 0} />
            </div>
          ) : null}
          <div className="flex flex-wrap gap-2 mt-5">
            <Btn onClick={() => setShowAccounts(current => !current)} disabled={!simulation?.accounts.length}><Icon name="account" size={15} /> {showAccounts ? 'Ocultar' : 'Ver'} cuentas ({simulation?.accounts.length || 0})</Btn>
            <Btn onClick={() => setShowBots(current => !current)} disabled={!simulation?.bots.length}><Icon name="robot" size={15} /> {showBots ? 'Ocultar' : 'Ver'} bots ({simulation?.bots.length || 0})</Btn>
          </div>
          {showAccounts && simulation ? (
            <div className="mt-3 max-h-72 overflow-y-auto scroll-thin rounded-xl" style={{ border: '1px solid var(--border)' }}>
              <table className="data">
                <thead><tr><th>Teléfono</th><th>ID</th><th>Bots</th></tr></thead>
                <tbody>
                  {simulation.accounts.slice(0, 100).map(account => (
                    <tr key={account.id}><td className="mono">+{account.phone || '—'}</td><td className="mono text-mute">{account.id.slice(0, 14)}…</td><td>{account.bots}</td></tr>
                  ))}
                </tbody>
              </table>
              {simulation.accounts.length > 100 ? <p className="text-xs text-mute p-2">Mostrando 100 de {simulation.accounts.length}.</p> : null}
            </div>
          ) : null}
          {showBots && simulation ? (
            <div className="mt-3 max-h-72 overflow-y-auto scroll-thin rounded-xl" style={{ border: '1px solid var(--border)' }}>
              <table className="data">
                <thead><tr><th>Bot</th><th>Teléfono</th><th>Owner</th></tr></thead>
                <tbody>
                  {simulation.bots.slice(0, 100).map(bot => (
                    <tr key={bot.botId}><td className="mono">{bot.botId}</td><td className="mono">+{bot.phone || '—'}</td><td className="mono text-mute">{bot.ownerAccountId ? bot.ownerAccountId.slice(0, 10) + '…' : '—'}</td></tr>
                  ))}
                </tbody>
              </table>
              {simulation.bots.length > 100 ? <p className="text-xs text-mute p-2">Mostrando 100 de {simulation.bots.length}.</p> : null}
            </div>
          ) : null}
        </Panel>

        <div className="space-y-4">
          <Panel className="p-5" style={{ borderColor: 'color-mix(in srgb, var(--danger) 35%, var(--border))' }}>
            <div className="flex items-center gap-2 mb-2">
              <Icon name="alert" size={18} className="text-danger" />
              <h2 className="font-semibold text-danger">Zona de riesgo</h2>
            </div>
            <p className="text-sm text-mute leading-relaxed">
              Ejecutar la purga es irreversible. Se eliminarán las cuentas sin OAuth y sus bots, y se cerrarán sus sesiones web. El owner y las cuentas Raylais se conservan.
            </p>
            <Btn variant="danger" className="w-full justify-center mt-4" disabled={loading || executed || !simulation || simulation.accounts.length === 0} onClick={() => { setPhrase(''); setConfirmOpen(true) }}>
              <Icon name={executed ? 'check' : 'trash'} size={15} /> {executed ? 'Purga ejecutada' : 'Ejecutar purga'}
            </Btn>
            <p className="text-[11px] text-mute mt-2">La acción requiere confirmación escrita y solo está disponible para el owner.</p>
          </Panel>

          <Panel className="p-5">
            <p className="kicker mb-2">Stickers del canal</p>
            <p className="text-xs text-mute leading-relaxed">La página pública permite enviar stickers directamente al canal. Ya no requieren aprobación manual.</p>
            <Link to="/stickers" className="btn btn-ghost btn-sm mt-3"><Icon name="stickers" size={14} /> Abrir página pública</Link>
          </Panel>

          {result?.errors.length ? (
            <Panel className="p-4">
              <p className="text-sm font-semibold text-danger mb-2">Errores de la última purga</p>
              <ul className="text-xs text-mute space-y-1 max-h-48 overflow-y-auto scroll-thin">
                {result.errors.map((item, index) => <li key={index} className="mono">{item}</li>)}
              </ul>
            </Panel>
          ) : null}
        </div>
      </div>

      {summary && summary.accounts.length && !result ? (
        <p className="text-xs text-mute mt-4">La simulación se recalcula al abrir esta página. La purga real solo se ejecuta al confirmar.</p>
      ) : null}

      <Modal open={confirmOpen} onClose={() => setConfirmOpen(false)} title="Confirmar purga irreversible" width={500}>
        <Notice tone="danger">
          Se eliminarán {simulation?.accounts.length || 0} cuentas y {simulation?.bots.length || 0} bots. Esta acción no se puede deshacer.
        </Notice>
        <div className="mt-4">
          <Field label='Escribe "BORRAR" para confirmar' hint="El texto debe coincidir exactamente.">
            <Input value={phrase} onChange={(event: any) => setPhrase(event.target.value)} placeholder="BORRAR" autoComplete="off" />
          </Field>
        </div>
        <div className="flex gap-2 mt-5">
          <Btn variant="ghost" className="flex-1 justify-center" onClick={() => setConfirmOpen(false)}>Cancelar</Btn>
          <Btn variant="danger" className="flex-1 justify-center" disabled={phrase !== 'BORRAR' || loading} onClick={execute}><Icon name="trash" size={15} /> Eliminar definitivamente</Btn>
        </div>
      </Modal>
    </div>
  )
}

function Row({ label, value, danger }: { label: string; value: any; danger?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-3 py-1.5" style={{ borderBottom: '1px solid var(--border)' }}>
      <span className="text-mute">{label}</span>
      <span className={'font-semibold ' + (danger ? 'text-danger' : '')}>{value}</span>
    </div>
  )
}
