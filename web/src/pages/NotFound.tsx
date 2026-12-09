import { Link } from 'react-router-dom'
import Icon from '../lib/icons'

export default function NotFound() {
  return (
    <div className="min-h-[60vh] grid place-items-center text-center">
      <div>
        <div className="w-14 h-14 rounded-2xl grid place-items-center mx-auto mb-4" style={{ background: 'var(--accent-soft)', border: '1px solid var(--border)' }}>
          <Icon name="search" size={24} className="text-mute" />
        </div>
        <p className="kicker mb-2">Error 404</p>
        <h1 className="text-2xl font-semibold">Esta página no existe</h1>
        <p className="text-sm text-mute mt-2">El enlace puede haber cambiado o el recurso ya no está disponible.</p>
        <Link to="/" className="btn btn-primary mt-5"><Icon name="home" size={15} /> Volver al panel</Link>
      </div>
    </div>
  )
}
