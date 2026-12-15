import fs from 'fs'
import path from 'path'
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
const SKIP_FIELDS = new Set([
  'jpegThumbnail',
  'pngThumbnail',
  'thumbnail',
  'midQualityFileSha256',
  'streamingSidecar',
  'contextInfo',
])
const DATA_FILE =
  process.env.TENSURA_MEDIA_CACHE_FILE || path.resolve('database/media-cache.json')

type MediaEntry = {
  raw: any
  chat: string
  ts: number
}

type PersistentMediaEntry = {
  chat: string
  ts: number
  fromMe: boolean
  participant: string
  type: string
  content: any
}

type PersistentStore = {
  version: number
  entries: Record<string, PersistentMediaEntry>
}

const cache = new Map<string, MediaEntry>()
let persistent: PersistentStore | null = null
let persistentStamp: string | null = null

function fileStamp(): string {
  try {
    const stat = fs.statSync(DATA_FILE)
    return `${stat.ino}:${stat.size}:${stat.mtimeMs}`
  } catch {
    return ''
  }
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

function packValue(value: any): any {
  if (value === null || value === undefined) return value
  if (typeof value === 'bigint') return value.toString()
  if (typeof value !== 'object') return value
  if (typeof value?.toNumber === 'function' && typeof value?.low === 'number') {
    return value.toNumber()
  }
  if (Buffer.isBuffer(value) || value instanceof Uint8Array) {
    return { __b64: Buffer.from(value).toString('base64') }
  }
  if (Array.isArray(value)) return value.map(packValue)
  const packed: Record<string, any> = {}
  for (const [key, child] of Object.entries(value)) {
    if (SKIP_FIELDS.has(key) || child === undefined) continue
    packed[key] = packValue(child)
  }
  return packed
}

function unpackValue(value: any): any {
  if (value === null || value === undefined) return value
  if (Array.isArray(value)) return value.map(unpackValue)
  if (typeof value !== 'object') return value
  const keys = Object.keys(value)
  if (keys.length === 1 && keys[0] === '__b64' && typeof value.__b64 === 'string') {
    return Buffer.from(value.__b64, 'base64')
  }
  const unpacked: Record<string, any> = {}
  for (const [key, child] of Object.entries(value)) {
    unpacked[key] = unpackValue(child)
  }
  return unpacked
}

function loadPersistent(): PersistentStore {
  const stamp = fileStamp()
  if (persistent && persistentStamp === stamp) return persistent
  try {
    const raw = fs.existsSync(DATA_FILE) ? fs.readFileSync(DATA_FILE, 'utf8').trim() : ''
    const parsed = raw ? JSON.parse(raw) : null
    persistent = {
      version: 1,
      entries:
        parsed?.entries && typeof parsed.entries === 'object' && !Array.isArray(parsed.entries)
          ? parsed.entries
          : {},
    }
  } catch {
    persistent = { version: 1, entries: {} }
  }
  persistentStamp = stamp
  return persistent
}

function cleanupPersistent(now = Date.now()) {
  const store = loadPersistent()
  for (const [id, entry] of Object.entries(store.entries)) {
    if (!entry || now - Number(entry.ts || 0) > TTL_MS) delete store.entries[id]
  }
  const ids = Object.keys(store.entries)
  if (ids.length > LIMIT) {
    ids
      .sort((a, b) => Number(store.entries[a].ts || 0) - Number(store.entries[b].ts || 0))
      .slice(0, ids.length - LIMIT)
      .forEach(id => delete store.entries[id])
  }
}

function savePersistent() {
  try {
    const store = loadPersistent()
    cleanupPersistent()
    fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true })
    const tmp = `${DATA_FILE}.${process.pid}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(store), 'utf8')
    fs.renameSync(tmp, DATA_FILE)
    persistentStamp = fileStamp()
  } catch {}
}

function persistMedia(raw: any) {
  try {
    const message = raw?.message
    const type = messageType(message)
    if (!MEDIA_TYPES.has(type)) return
    const content = unwrapMessage(message)?.[type]
    if (!content || typeof content !== 'object') return
    if (!content.mediaKey) return
    if (!content.directPath && !content.url && !content.thumbnailDirectPath) return
    const id = String(raw?.key?.id || '')
    if (!id) return
    const store = loadPersistent()
    store.entries[id] = {
      chat: normalizeJid(raw?.key?.remoteJid),
      ts: Date.now(),
      fromMe: Boolean(raw?.key?.fromMe),
      participant: normalizeJid(raw?.key?.participant || ''),
      type,
      content: packValue(content),
    }
    savePersistent()
  } catch {}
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
    persistMedia(raw)
  } catch {}
}

function rawFromPersistent(id: string, entry: PersistentMediaEntry): any {
  const content = unpackValue(entry.content)
  const key: any = {
    id,
    remoteJid: normalizeJid(entry.chat),
    fromMe: Boolean(entry.fromMe),
  }
  const participant = normalizeJid(entry.participant || '')
  if (participant) key.participant = participant
  return {
    key,
    message: {
      [entry.type]: content,
    },
  }
}

export function getQuotedMedia(id: any, chat = ''): any | null {
  const key = String(id || '')
  if (!key) return null
  const normalizedChat = normalizeJid(chat)
  const now = Date.now()
  const entry = cache.get(key)
  if (entry) {
    if (now - entry.ts > TTL_MS) {
      cache.delete(key)
    } else if (!(normalizedChat && entry.chat && normalizedChat !== entry.chat)) {
      cache.delete(key)
      cache.set(key, entry)
      return entry.raw || null
    }
  }
  const stored = loadPersistent().entries[key]
  if (!stored) return null
  if (now - Number(stored.ts || 0) > TTL_MS) {
    delete loadPersistent().entries[key]
    savePersistent()
    return null
  }
  const storedChat = normalizeJid(stored.chat || '')
  if (normalizedChat && storedChat && normalizedChat !== storedChat) return null
  const raw = rawFromPersistent(key, stored)
  cache.set(key, { raw, chat: storedChat, ts: Number(stored.ts) || now })
  cleanup(now)
  return raw
}

export function clearQuotedMediaCache() {
  cache.clear()
  persistent = { version: 1, entries: {} }
  persistentStamp = ''
  try {
    fs.rmSync(DATA_FILE, { force: true })
  } catch {}
}
