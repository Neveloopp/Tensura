import { useEffect, useMemo } from 'react'
import { Navigate, useLocation } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import Icon from '../lib/icons'
import { Notice } from '../components/ui'

export default function Login() {
  const { session, loading } = useAuth()
  const location = useLocation()
  const error = useMemo(() => {
    const params = new URLSearchParams(location.search || '')
    return params.get('oauth_error') || ''
  }, [location.search])

  useEffect(() => {
    document.title = 'Entrar · Tensura'
  }, [])

  if (!loading && session) return <Navigate to="/" replace />

  return (
    <div className="min-h-screen grid lg:grid-cols-[1.05fr_.95fr]">
      <section className="relative hidden lg:flex flex-col justify-between overflow-hidden p-10 xl:p-14 border-e border-line" style={{ background: 'var(--bg-raised)' }}>
        <div className="absolute inset-0 opacity-40 pointer-events-none" style={{ backgroundImage: 'linear-gradient(var(--surface-variant) 1px, transparent 1px), linear-gradient(90deg, var(--surface-variant) 1px, transparent 1px)', backgroundSize: '44px 44px', maskImage: 'radial-gradient(circle at 30% 20%, black, transparent 70%)' }} />
        <div className="relative flex items-center gap-3">
          <span className="w-10 h-10 rounded-xl grid place-items-center font-extrabold" style={{ background: 'var(--accent)', color: 'var(--accent-ink)' }}>T</span>
          <div>
            <p className="font-semibold tracking-tight">Tensura</p>
            <p className="text-[11px] uppercase tracking-[.16em] text-mute">Control de sub bots</p>
          </div>
        </div>

        <div className="relative max-w-xl">
          <p className="kicker mb-4">Una sola cuenta, todos tus bots</p>
          <h1 className="text-5xl xl:text-6xl font-semibold tracking-[-.04em] leading-[.98]">
            Tus sub bots,
            <br />
            en un solo panel.
          </h1>
          <p className="mt-5 text-mute leading-relaxed max-w-md">
            Vincula cuentas de WhatsApp, personaliza el menú, administra grupos y publica stickers en el canal desde una interfaz limpia, rápida y segura.
          </p>
          <div className="mt-8 grid grid-cols-2 gap-3 max-w-lg">
            {[
              ['shield', 'Acceso con Raylais', 'Sin contraseñas adicionales.'],
              ['bot', 'Multi bot', 'Gestiona todas tus cuentas.'],
              ['palette', 'Menú a tu gusto', 'Nombre, imagen, video y diseño.'],
              ['groups', 'Grupos', 'Antilink, welcome y reglas.'],
            ].map(([icon, title, text]) => (
              <div key={title} className="card p-3.5">
                <Icon name={icon} size={18} className="mb-2 text-mute" />
                <p className="text-sm font-semibold">{title}</p>
                <p className="text-xs text-mute mt-1">{text}</p>
              </div>
            ))}
          </div>
        </div>

        <p className="relative text-xs text-mute">Tensura · panel privado</p>
      </section>

      <section className="flex items-center justify-center p-5 sm:p-8">
        <div className="w-full max-w-md page-enter">
          <div className="lg:hidden flex items-center gap-3 mb-8">
            <span className="w-10 h-10 rounded-xl grid place-items-center font-extrabold" style={{ background: 'var(--accent)', color: 'var(--accent-ink)' }}>T</span>
            <div>
              <p className="font-semibold">Tensura</p>
              <p className="text-xs text-mute">Panel de sub bots</p>
            </div>
          </div>

          <p className="kicker mb-2">Acceso</p>
          <h2 className="text-3xl font-semibold tracking-tight">Entra con Raylais</h2>
          <p className="text-sm text-mute mt-2 mb-6">
            Usa tu cuenta de Raylais para acceder. Si todavía no tienes una, puedes crearla desde el mismo inicio de sesión.
          </p>

          {error ? <div className="mb-4"><Notice tone="danger">{error}</Notice></div> : null}

          <a href="/oauth/login" className="btn btn-primary w-full justify-center py-3">
            <Icon name="shield" size={18} />
            Continuar con Raylais
          </a>

          <div className="mt-5 rounded-xl p-3.5 text-xs text-mute leading-relaxed" style={{ border: '1px solid var(--border)', background: 'var(--surface-variant)' }}>
            <div className="flex gap-2">
              <Icon name="lock" size={15} className="mt-0.5 flex-none" />
              <p>
                El acceso con teléfono y contraseña está desactivado. Raylais verifica tu identidad y comparte únicamente los datos necesarios con Tensura.
              </p>
            </div>
          </div>

          <p className="text-center text-xs text-mute mt-8">
            Al continuar aceptas que Tensura use tu identidad de Raylais para administrar las cuentas que vincules.
          </p>
        </div>
      </section>
    </div>
  )
}
