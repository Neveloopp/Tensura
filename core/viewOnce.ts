/*
 * Caché temporal de mensajes de una sola vista.
 * WhatsApp envía el multimedia dentro de un wrapper viewOnce; al citarlo
 * se pierde ese wrapper y la descarga falla. Guardamos el mensaje original
 * para poder recuperarlo durante una hora.
 */
const TTL_MS = 60 * 60 * 1000
const LIMIT = 800

type ViewOnceEntry = {
  raw: any
  ts: number
}

const cache = new Map<string, ViewOnceEntry>()

function wrappersOf(message: any) {
  return Boolean(
    message?.viewOnceMessage ||
      message?.viewOnceMessageV2 ||
      message?.viewOnceMessageV2Extension ||
      message?.documentWithCaptionMessage
  )
}

function cleanup(now = Date.now()) {
  for (const [id, entry] of cache) {
    if (now - entry.ts > TTL_MS) cache.delete(id)
  }
  while (cache.size > LIMIT) {
    const oldest = cache.keys().next().value
    if (!oldest) break
    cache.delete(oldest)
  }
}

export function rememberViewOnce(raw: any) {
  try {
    const message = raw?.message
    if (!message || typeof message !== 'object' || !wrappersOf(message)) return
    const id = String(raw?.key?.id || '')
    if (!id) return
    cache.delete(id)
    cache.set(id, { raw, ts: Date.now() })
    cleanup()
  } catch {}
}

export function getViewOnce(id: any): any | null {
  const key = String(id || '')
  if (!key) return null
  const entry = cache.get(key)
  if (!entry) return null
  if (Date.now() - entry.ts > TTL_MS) {
    cache.delete(key)
    return null
  }
  cache.delete(key)
  cache.set(key, entry)
  return entry.raw || null
}

export function clearViewOnceCache() {
  cache.clear()
}

export const rawViewOnceCache = cache

;(global as any).rawViewOnceCache = cache
