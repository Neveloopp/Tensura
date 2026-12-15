/*
 * Caché temporal de mensajes de una sola vista.
 * WhatsApp envía el multimedia dentro de un wrapper viewOnce; al citarlo
 * se pierde ese wrapper y la descarga falla. Guardamos el mensaje original
 * para poder recuperarlo durante seis horas.
 */
import { messageType, unwrapMessage } from './utils.ts'

const TTL_MS = 6 * 60 * 60 * 1000
const LIMIT = 2000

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

function contentOf(message: any): any {
  const inner = unwrapMessage(message)
  if (!inner) return null
  const type = messageType(inner)
  return type ? inner?.[type] || null : null
}

function isViewOnce(message: any): boolean {
  if (wrappersOf(message)) return true
  const content = contentOf(message)
  return Boolean(content?.viewOnce)
}

function bytesToBase64(value: any): string {
  if (!value) return ''
  try {
    if (typeof value === 'string') return value
    if (value?.type === 'Buffer' && Array.isArray(value.data)) {
      return Buffer.from(value.data).toString('base64')
    }
    if (value instanceof Uint8Array) return Buffer.from(value).toString('base64')
  } catch {}
  return ''
}

function fingerprints(message: any): Set<string> {
  const content = contentOf(message)
  const values = new Set<string>()
  if (!content) return values
  for (const key of ['mediaKey', 'fileSha256', 'fileEncSha256', 'directPath', 'url']) {
    const value = bytesToBase64(content[key])
    if (value) values.add(`${key}:${value}`)
  }
  return values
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
    if (!message || typeof message !== 'object' || !isViewOnce(message)) return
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

export function getViewOnceForMessage(message: any): any | null {
  const wanted = fingerprints(message)
  if (!wanted.size) return null
  const now = Date.now()
  for (const [id, entry] of cache) {
    if (now - entry.ts > TTL_MS) {
      cache.delete(id)
      continue
    }
    const current = fingerprints(entry.raw?.message)
    for (const value of wanted) {
      if (!current.has(value)) continue
      cache.delete(id)
      cache.set(id, { raw: entry.raw, ts: now })
      return entry.raw
    }
  }
  return null
}

export function clearViewOnceCache() {
  cache.clear()
}

export const rawViewOnceCache = cache

;(global as any).rawViewOnceCache = cache
