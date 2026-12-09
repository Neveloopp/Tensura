import { useEffect, useState } from 'react'
import Icon from '../lib/icons'

export function Btn({ variant = 'default', size, className = '', children, ...rest }: any) {
  const cls = [
    'btn',
    variant === 'primary' ? 'btn-primary' : '',
    variant === 'ghost' ? 'btn-ghost' : '',
    variant === 'danger' ? 'btn-danger' : '',
    size === 'sm' ? 'btn-sm' : '',
    className,
  ].join(' ')
  return <button className={cls.trim()} {...rest}>{children}</button>
}

export function Field({ label, children, hint }: { label: string; children: any; hint?: string }) {
  return (
    <div>
      <label className="label">{label}</label>
      {children}
      {hint ? <p className="mt-1 text-xs text-mute">{hint}</p> : null}
    </div>
  )
}

export function Input(props: any) {
  return <input className={'input ' + (props.className || '')} {...props} />
}

export function Textarea(props: any) {
  return <textarea className={'input min-h-[92px] ' + (props.className || '')} {...props} />
}

export function Select(props: any) {
  return <select className={'input ' + (props.className || '')} {...props} />
}

export function Badge({ children, tone = '', className = '' }: { children: any; tone?: '' | 'plain' | 'danger' | 'ok' | 'warn'; className?: string }) {
  return (
    <span className={'badge ' + (tone ? `badge-${tone}` : '') + ' ' + className}>
      {children}
    </span>
  )
}

export function Panel({ className = '', children, ...rest }: any) {
  return <div className={'panel ' + className} {...rest}>{children}</div>
}

export function Card({ className = '', children, ...rest }: any) {
  return <div className={'card ' + className} {...rest}>{children}</div>
}

export function Skel({ height = 18, width = '100%', className = '' }: { height?: number | string; width?: number | string; className?: string }) {
  return <div className={'skel ' + className} style={{ height, width }} />
}

export function Spinner({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className="animate-spin" style={{ animationDuration: '.9s' }}>
      <circle cx="12" cy="12" r="9" stroke="var(--border)" strokeWidth="3" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  )
}

export function PageHeader({ kicker, title, subtitle, actions }: { kicker?: string; title: string; subtitle?: string; actions?: any }) {
  return (
    <div className="flex items-start justify-between gap-3 flex-wrap mb-5">
      <div className="min-w-0">
        {kicker ? <p className="kicker mb-1">{kicker}</p> : null}
        <h1 className="text-[1.6rem] sm:text-[1.8rem] font-semibold tracking-tight leading-tight">{title}</h1>
        {subtitle ? <p className="text-sm text-mute mt-1 max-w-2xl">{subtitle}</p> : null}
      </div>
      {actions ? <div className="flex items-center gap-2 flex-wrap">{actions}</div> : null}
    </div>
  )
}

export function Empty({ text, children }: { text: string; children?: any }) {
  return (
    <div className="text-center py-10 text-mute">
      <Icon name="info" size={22} className="mx-auto mb-2 opacity-70" />
      <p className="text-sm">{text}</p>
      {children}
    </div>
  )
}

export function ErrorBox({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="card p-4 text-sm" style={{ borderColor: 'var(--danger)' }}>
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <span className="text-danger font-semibold">{message}</span>
        {onRetry ? <Btn size="sm" onClick={onRetry}>Reintentar</Btn> : null}
      </div>
    </div>
  )
}

export function Notice({ children, tone = 'info' }: { children: any; tone?: 'info' | 'ok' | 'warn' | 'danger' }) {
  const color = tone === 'ok' ? 'var(--success)' : tone === 'warn' ? 'var(--warning)' : tone === 'danger' ? 'var(--danger)' : 'var(--muted)'
  return (
    <div className="text-sm rounded-xl px-3.5 py-2.5" style={{ border: `1px solid color-mix(in srgb, ${color} 38%, var(--border))`, color }}>
      {children}
    </div>
  )
}

export function Modal({ open, onClose, title, children, width = 560 }: { open: boolean; onClose: () => void; title?: string; children: any; width?: number }) {
  useEffect(() => {
    if (!open) return
    const handler = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose() }
    window.addEventListener('keydown', handler)
    document.body.style.overflow = 'hidden'
    return () => { window.removeEventListener('keydown', handler); document.body.style.overflow = '' }
  }, [open, onClose])
  if (!open) return null
  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center p-4" style={{ background: 'rgba(0,0,0,.58)' }} onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}>
      <div className="glass-fallback w-full page-enter" style={{ maxWidth: width, padding: '1.15rem', maxHeight: '90vh', overflowY: 'auto' }}>
        <div className="flex items-center justify-between gap-3 mb-4">
          <h2 className="text-lg font-semibold">{title}</h2>
          <button className="btn btn-ghost btn-sm" onClick={onClose} aria-label="Cerrar"><Icon name="x" size={16} /></button>
        </div>
        {children}
      </div>
    </div>
  )
}

export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (value: boolean) => void; label?: string }) {
  return (
    <label className="inline-flex items-center gap-2 cursor-pointer select-none">
      <span className={'switch ' + (checked ? 'on' : '')} role="switch" aria-checked={checked} tabIndex={0} onClick={() => onChange(!checked)} onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') onChange(!checked) }} />
      {label ? <span className="text-sm">{label}</span> : null}
    </label>
  )
}

export function Avatar({ name, src, size = 36 }: { name: string; src?: string; size?: number }) {
  const [bad, setBad] = useState(false)
  if (src && !bad) {
    return <img src={src} alt={name} width={size} height={size} onError={() => setBad(true)} className="rounded-full object-cover flex-none" style={{ width: size, height: size, border: '1px solid var(--border)' }} />
  }
  const initials = String(name || '?').trim().slice(0, 2).toUpperCase()
  return (
    <span className="rounded-full grid place-items-center flex-none font-semibold" style={{ width: size, height: size, background: 'var(--accent-soft)', color: 'var(--text)', border: '1px solid var(--border)', fontSize: size * .34 }}>
      {initials}
    </span>
  )
}

export function CopyButton({ text, label = 'Copiar' }: { text: string; label?: string }) {
  const [done, setDone] = useState(false)
  return (
    <Btn variant="ghost" size="sm" onClick={async () => { try { await navigator.clipboard.writeText(text) } catch {} setDone(true); setTimeout(() => setDone(false), 1200) }}>
      <Icon name={done ? 'check' : 'copy'} size={14} /> {done ? 'Copiado' : label}
    </Btn>
  )
}

export function Stat({ label, value, sub }: { label: string; value: any; sub?: string }) {
  return (
    <div className="stat-tile">
      <span className="stat-label">{label}</span>
      <span className="stat-value">{value}</span>
      {sub ? <span className="stat-sub">{sub}</span> : null}
    </div>
  )
}

export function StatusBadge({ status, connected }: { status: string; connected?: boolean }) {
  const tone = connected || status === 'online' ? 'ok' : status === 'error' ? 'danger' : status === 'pairing' ? 'warn' : 'plain'
  const label = connected || status === 'online' ? 'Conectado' : status === 'error' ? 'Error' : status === 'pairing' ? 'Vinculando' : status === 'disabled' ? 'Detenido' : 'Desconectado'
  return <Badge tone={tone as any}>{label}</Badge>
}
