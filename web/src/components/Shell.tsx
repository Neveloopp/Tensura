import { useEffect, useMemo, useState } from 'react'
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import Icon from '../lib/icons'
import { isOwner, useAuth } from '../lib/auth'
import { Avatar, Btn } from './ui'

const BASE_NAV = [
  { to: '/', end: true, icon: 'dashboard', label: 'Panel', section: 'Principal' },
  { to: '/bots', icon: 'bots', label: 'Sub bots', section: 'Principal' },
  { to: '/main', icon: 'robot', label: 'Bot principal', section: 'Principal', owner: true },
  { to: '/groups', icon: 'groups', label: 'Grupos', section: 'Principal' },
  { to: '/stickers', icon: 'stickers', label: 'Stickers', section: 'Principal' },
  { to: '/account', icon: 'account', label: 'Mi cuenta', section: 'Cuenta' },
  { to: '/admin', icon: 'shield', label: 'Administración', section: 'Cuenta', owner: true },
]

function titleFor(pathname: string) {
  if (pathname.startsWith('/bots/')) return 'Ajustes del sub bot'
  const item = [...BASE_NAV].sort((a, b) => b.to.length - a.to.length).find(nav => nav.to !== '/' && pathname.startsWith(nav.to))
  if (item) return item.label
  return 'Panel'
}

export default function Shell() {
  const { session, signOut } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const [open, setOpen] = useState(false)
  const [light, setLight] = useState(() => localStorage.getItem('tensura:theme') === 'light')
  const owner = isOwner(session)

  useEffect(() => { setOpen(false) }, [location.pathname])
  useEffect(() => {
    document.body.classList.toggle('theme-light', light)
    localStorage.setItem('tensura:theme', light ? 'light' : 'dark')
  }, [light])

  const groups = useMemo(() => {
    const nav = BASE_NAV.filter(item => owner || !item.owner)
    return nav.reduce<Record<string, typeof nav>>((acc, item) => {
      ;(acc[item.section] ||= []).push(item)
      return acc
    }, {})
  }, [owner])

  const accountName = session?.account?.oauthName || session?.account?.oauthUsername || session?.account?.oauthEmail || (session?.phone ? `+${session.phone}` : 'Cuenta')
  const accountSub = session?.account?.oauthEmail || (session?.phone ? `+${session.phone}` : 'Raylais')

  const doLogout = async () => {
    await signOut()
    navigate('/login', { replace: true })
  }

  return (
    <div className="app-content min-h-screen">
      {open ? <div className="sidebar-scrim lg:hidden" onMouseDown={() => setOpen(false)} /> : null}
      <aside className={'app-sidebar ' + (open ? 'is-open' : '')}>
        <div className="glass-fallback h-full flex flex-col min-h-0" style={{ padding: '.9rem .8rem' }}>
          <div className="flex items-center gap-2.5 px-1">
            <span className="w-8 h-8 rounded-xl grid place-items-center font-extrabold text-sm" style={{ background: 'var(--accent)', color: 'var(--accent-ink)' }}>T</span>
            <div className="min-w-0">
              <p className="font-semibold leading-tight tracking-tight">Tensura</p>
              <p className="text-[10px] uppercase tracking-[.15em] text-mute">Panel de control</p>
            </div>
            <button className="lg:hidden ms-auto p-1.5 text-mute hover:text-ink" onClick={() => setOpen(false)} aria-label="Cerrar menú"><Icon name="x" size={16} /></button>
          </div>

          <div className="card mt-4 p-3">
            <div className="flex items-center gap-2.5">
              <Avatar name={accountName} src={session?.account?.oauthPicture} size={36} />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold truncate">{accountName}</p>
                <p className="text-[11px] text-mute truncate">{accountSub}</p>
              </div>
              <BadgeRole owner={owner} />
            </div>
          </div>

          <nav className="mt-4 space-y-1 overflow-y-auto min-h-0 flex-1 scroll-thin">
            {Object.entries(groups).map(([section, items]) => (
              <div key={section}>
                <p className="sidebar-section">{section}</p>
                {items.map(item => (
                  <NavLink key={item.to} to={item.to} end={item.end} className={({ isActive }) => 'sidebar-link ' + (isActive ? 'active' : '')}>
                    <Icon name={item.icon} size={17} className="nav-icon" />
                    <span className="truncate">{item.label}</span>
                  </NavLink>
                ))}
              </div>
            ))}
          </nav>

          <div className="mt-auto pt-3 border-t border-line space-y-2">
            <div className="flex items-center gap-2 px-1">
              <button className="btn btn-ghost btn-sm px-2" onClick={() => setLight(v => !v)} title="Cambiar tema">
                <Icon name={light ? 'moon' : 'sun'} size={15} />
              </button>
              <span className="text-[11px] text-mute">{light ? 'Tema claro' : 'Tema oscuro'}</span>
              <Btn variant="ghost" size="sm" className="ms-auto" onClick={doLogout} title="Cerrar sesión">
                <Icon name="logout" size={15} /> Salir
              </Btn>
            </div>
          </div>
        </div>
      </aside>

      <header className="topbar">
        <button className="btn btn-ghost btn-sm" onClick={() => setOpen(true)} aria-label="Abrir menú"><Icon name="menu" size={18} /></button>
        <span className="font-semibold truncate">{titleFor(location.pathname)}</span>
        <button className="btn btn-ghost btn-sm ms-auto" onClick={() => setLight(v => !v)} aria-label="Cambiar tema"><Icon name={light ? 'moon' : 'sun'} size={16} /></button>
      </header>

      <main className="app-main page-enter">
        <Outlet />
      </main>
    </div>
  )
}

function BadgeRole({ owner }: { owner: boolean }) {
  return <span className="badge badge-plain">{owner ? 'Owner' : 'Usuario'}</span>
}
