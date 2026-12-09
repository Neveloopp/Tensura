import { useEffect, useState } from 'react'
import { api, type Account } from '../lib/api'
import { isOwner, useAuth } from '../lib/auth'
import Icon from '../lib/icons'
import { Avatar, Badge, Btn, CopyButton, Field, Input, Notice, PageHeader, Panel, Skel } from '../components/ui'

export default function AccountPage() {
  const { session, refresh, signOut } = useAuth()
  const [account, setAccount] = useState<Account | null>(session?.account || null)
  const [loading, setLoading] = useState(!session?.account)
  const [error, setError] = useState('')
  const [key, setKey] = useState('')
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState('')
  const owner = isOwner(session)

  useEffect(() => {
    let alive = true
    async function load() {
      try {
        const next = await api.account()
        if (alive) setAccount(next)
      } catch (err: any) {
        if (alive) setError(String(err?.message || err))
      } finally {
        if (alive) setLoading(false)
      }
    }
    void load()
    return () => { alive = false }
  }, [])

  const saveKey = async () => {
    if (!key.trim()) return
    setSaving(true)
    setError('')
    setNotice('')
    try {
      const next = await api.saveRaylaisKey(key.trim())
      setAccount(next)
      setKey('')
      setNotice('Key guardada y aplicada a tus sub bots.')
      await refresh()
    } catch (err: any) {
      setError(String(err?.message || err))
    } finally {
      setSaving(false)
    }
  }


  if (loading) return <div><PageHeader kicker="Cuenta" title="Cargando…" /><Panel className="p-5"><Skel height={80} /></Panel></div>

  return (
    <div>
      <PageHeader
        kicker="Cuenta"
        title="Mi cuenta"
        subtitle="Identidad de Raylais, sesión y key personal para los sub bots."
      />

      {error ? <div className="mb-4"><Notice tone="danger">{error}</Notice></div> : null}
      {notice ? <div className="mb-4"><Notice tone="ok">{notice}</Notice></div> : null}

      <div className="grid lg:grid-cols-[1fr_.9fr] gap-4 items-start">
        <div className="space-y-4">
          <Panel className="p-5">
            <div className="flex items-center gap-4">
              <Avatar name={account?.oauthName || 'Cuenta'} src={account?.oauthPicture} size={64} />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <h2 className="text-xl font-semibold truncate">{account?.oauthName || account?.oauthUsername || 'Cuenta Raylais'}</h2>
                  <Badge tone={owner ? 'ok' : 'plain'}>{owner ? 'Owner' : 'Usuario'}</Badge>
                </div>
                <p className="text-sm text-mute truncate">{account?.oauthEmail || 'Sin correo visible'}</p>
                <p className="text-xs text-mute mt-1">{account?.oauth ? 'Acceso mediante Raylais' : 'Cuenta local de Tensura'}</p>
              </div>
            </div>

            <div className="grid sm:grid-cols-2 gap-3 mt-5">
              <Info label="Usuario de Raylais" value={account?.oauthUsername || '—'} />
              <Info label="Teléfono" value={account?.phone ? `+${account.phone}` : '—'} />
              <Info label="ID de cuenta" value={account?.id || '—'} mono />
              <Info label="Sesión expira" value={session?.expiresAt ? new Date(session.expiresAt).toLocaleString('es') : '—'} />
            </div>
          </Panel>

          <Panel className="p-5">
            <div className="flex items-center gap-2 mb-3">
              <Icon name="key" size={18} />
              <h2 className="font-semibold">Key de Raylais</h2>
              <Badge tone={account?.raylaisKeyConfigured ? 'ok' : 'warn'}>{account?.raylaisKeyConfigured ? 'Configurada' : 'Sin configurar'}</Badge>
            </div>
            <p className="text-sm text-mute leading-relaxed mb-4">
              Esta key permite que tus sub bots hablen con Raylais. Se guarda cifrada y nunca se muestra completa; solo tú puedes reemplazarla.
            </p>
            {account?.raylaisKeyMasked ? (
              <div className="card p-3 flex items-center gap-2 mb-4">
                <Icon name="lock" size={15} className="text-mute" />
                <code className="text-sm mono flex-1 truncate">{account.raylaisKeyMasked}</code>
                {account.raylaisKeyConfigured ? <Badge tone="ok">Activa</Badge> : null}
              </div>
            ) : null}
            <div className="flex flex-col sm:flex-row gap-2 sm:items-end">
              <div className="flex-1">
                <Field label={account?.raylaisKeyConfigured ? 'Reemplazar key' : 'Agregar key'} hint="Debe empezar con rl_ y tener el formato de Raylais.">
                  <Input type="password" value={key} onChange={(event: any) => setKey(event.target.value)} placeholder="rl_…" autoComplete="off" />
                </Field>
              </div>
              <Btn variant="primary" disabled={!key.trim() || saving} onClick={saveKey}><Icon name="check" size={15} /> {saving ? 'Guardando…' : 'Guardar key'}</Btn>
            </div>
          </Panel>
        </div>

        <div className="space-y-4">
          <Panel className="p-5">
            <p className="kicker mb-3">Sesión</p>
            <p className="text-sm text-mute leading-relaxed">Entraste con Raylais. Si cierras sesión, tendrás que volver a autorizar el acceso desde el inicio.</p>
            <div className="mt-4 space-y-2">
              <div className="flex items-center justify-between text-sm"><span className="text-mute">Método</span><span className="font-medium">Raylais OAuth</span></div>
              <div className="flex items-center justify-between text-sm"><span className="text-mute">Rol</span><span className="font-medium">{owner ? 'Owner' : 'Usuario'}</span></div>
              <div className="flex items-center justify-between text-sm"><span className="text-mute">Cuenta</span><button className="link text-xs" onClick={() => account?.id && navigator.clipboard?.writeText(account.id)}>{account?.id ? account.id.slice(0, 10) + '…' : '—'}</button></div>
            </div>
            <Btn variant="danger" className="w-full justify-center mt-5" onClick={async () => { await signOut(); }}><Icon name="logout" size={15} /> Cerrar sesión</Btn>
          </Panel>

          <Panel className="p-5">
            <p className="kicker mb-2">Privacidad</p>
            <ul className="text-xs text-mute space-y-2 leading-relaxed">
              <li className="flex gap-2"><Icon name="checkCircle" size={14} className="mt-0.5 flex-none text-success" /> Tensura guarda solo el ID, nombre, usuario y correo que Raylais comparte al autorizar.</li>
              <li className="flex gap-2"><Icon name="lock" size={14} className="mt-0.5 flex-none text-success" /> La key de Raylais se almacena cifrada en el servidor.</li>
              <li className="flex gap-2"><Icon name="shield" size={14} className="mt-0.5 flex-none text-success" /> La sesión usa cookies HttpOnly, SameSite y protección CSRF.</li>
            </ul>
          </Panel>

          {account ? (
            <div className="flex justify-end">
              <CopyButton text={account.id} label="Copiar ID de cuenta" />
            </div>
          ) : null}
        </div>
      </div>
    </div>
  )
}

function Info({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="card p-3">
      <p className="text-[10px] uppercase tracking-[.12em] text-mute">{label}</p>
      <p className={'text-sm mt-1 truncate ' + (mono ? 'mono' : 'font-medium')}>{value}</p>
    </div>
  )
}
