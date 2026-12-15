import { messageType, normalizeJid, unwrapMessage } from './utils.ts'

const TTL_MS = 24 * 60 * 60 * 1000
const LIMIT = 3000
const MEDIA_TYPES = new Set([
  'imageMessage',
  'videoMessage',
  'ptvMessage',
  'audioMessage',
  'stickerMessage',
  'documentMessage',
])

type MediaEntry = {
  raw: any
  chat: string
  ts: number
}

const cache = new Map<string, MediaEntry>()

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

export function rememberQuotedMedia(raw: any) {
  try {
    const message = raw?.message
    const type = messageType(message)
    if (!MEDIA_TYPES.has(type)) return
    const content = unwrapMessage(message)?.[type]
    if (!content || typeof content !== 'object') return
    const id = String(raw?.key?.id || '')
    if (!id) return
    cache.delete(id)
    cache.set(id, {
      raw,
      chat: normalizeJid(raw?.key?.remoteJid),
      ts: Date.now(),
    })
    cleanup()
  } catch {}
}

export function getQuotedMedia(id: any, chat = ''): any | null {
  const key = String(id || '')
  if (!key) return null
  const entry = cache.get(key)
  if (!entry) return null
  if (Date.now() - entry.ts > TTL_MS) {
    cache.delete(key)
    return null
  }
  const normalizedChat = normalizeJid(chat)
  if (normalizedChat && entry.chat && normalizedChat !== entry.chat) return null
  cache.delete(key)
  cache.set(key, entry)
  return entry.raw || null
}

export function clearQuotedMediaCache() {
  cache.clear()
}
