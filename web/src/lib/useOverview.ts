import { useCallback, useEffect, useRef, useState } from 'react'
import { api, type Overview } from './api'

export function useOverview(intervalMs = 10000) {
  const [data, setData] = useState<Overview | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const mounted = useRef(true)

  const refresh = useCallback(async (silent = false) => {
    if (!silent) setLoading(true)
    try {
      const next = await api.overview()
      if (mounted.current) {
        setData(next)
        setError('')
      }
      return next
    } catch (err: any) {
      if (mounted.current && !silent) setError(String(err?.message || err))
      return null
    } finally {
      if (mounted.current && !silent) setLoading(false)
    }
  }, [])

  useEffect(() => {
    mounted.current = true
    void refresh()
    const timer = intervalMs > 0 ? window.setInterval(() => void refresh(true), intervalMs) : null
    return () => {
      mounted.current = false
      if (timer) window.clearInterval(timer)
    }
  }, [refresh, intervalMs])

  return { data, loading, error, refresh, setData }
}
