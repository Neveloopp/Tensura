import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { Navigate, useLocation } from 'react-router-dom'
import { api, type Session } from './api'

type AuthState = {
  session: Session | null
  loading: boolean
  refresh: () => Promise<Session | null>
  signOut: () => Promise<void>
}

const AuthContext = createContext<AuthState>({
  session: null,
  loading: true,
  refresh: async () => null,
  signOut: async () => {},
})

export function AuthProvider({ children }: { children: any }) {
  const [session, setSession] = useState<Session | null>(null)
  const [loading, setLoading] = useState(true)

  const refresh = useCallback(async () => {
    try {
      const data = await api.session()
      const next = data?.authenticated ? data : null
      setSession(next)
      return next
    } catch {
      setSession(null)
      return null
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void refresh()
    const onUnauth = () => setSession(null)
    window.addEventListener('tensura:unauth', onUnauth)
    return () => window.removeEventListener('tensura:unauth', onUnauth)
  }, [refresh])

  const signOut = useCallback(async () => {
    try {
      await api.logout()
    } catch {}
    setSession(null)
  }, [])

  const value = useMemo(() => ({ session, loading, refresh, signOut }), [session, loading, refresh, signOut])
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth() {
  return useContext(AuthContext)
}

export function isOwner(session: Session | null) {
  return session?.role === 'owner' || session?.account?.role === 'owner'
}

export function RequireAuth({ children }: { children: any }) {
  const { session, loading } = useAuth()
  const location = useLocation()
  if (loading) {
    return (
      <div className="boot-screen">
        <div className="boot-mark">T</div>
        <span>Comprobando sesión</span>
      </div>
    )
  }
  if (!session) return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />
  return children
}

export function RequireOwner({ children }: { children: any }) {
  const { session } = useAuth()
  if (!isOwner(session)) return <Navigate to="/" replace />
  return children
}
