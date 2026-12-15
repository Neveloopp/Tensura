import fs from 'fs'
import path from 'path'
import { jidNumber, normalizeJid } from './utils.ts'

export type MutedEntry = {
  until: number
  since: number
  by: string
  reason: string
  name: string
  aliases: string[]
}

type ChatModeration = {
  muted: Record<string, MutedEntry>
}

type ModerationData = {
  version: number
  chats: Record<string, ChatModeration>
}

const DATA_FILE = path.resolve('database/moderation.json')
let data: ModerationData | null = null

function load(): ModerationData {
  if (data) return data
  try {
    const raw = fs.existsSync(DATA_FILE) ? fs.readFileSync(DATA_FILE, 'utf8').trim() : ''
    const parsed = raw ? JSON.parse(raw) : null
    data = {
      version: 1,
      chats: parsed?.chats && typeof parsed.chats === 'object' ? parsed.chats : {},
    }
  } catch {
    data = { version: 1, chats: {} }
  }
  for (const chat of Object.values(data.chats)) {
    if (!chat.muted || typeof chat.muted !== 'object') chat.muted = {}
  }
  return data
}

function save() {
  if (!data) return
  try {
    fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true })
    const tmp = `${DATA_FILE}.${process.pid}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8')
    fs.renameSync(tmp, DATA_FILE)
  } catch {}
}

function prune(chat: ChatModeration) {
  const now = Date.now()
  let changed = false
  for (const [jid, entry] of Object.entries(chat.muted)) {
    if (!entry || Number(entry.until) <= now) {
      delete chat.muted[jid]
      changed = true
    }
  }
  if (changed) save()
}

function findKey(chat: ChatModeration, jid: string): string | null {
  const target = normalizeJid(jid)
  if (!target) return null
  if (chat.muted[target]) return target
  const digits = jidNumber(target)
  if (!digits) return null
  for (const [key, entry] of Object.entries(chat.muted)) {
    if (jidNumber(key) === digits) return key
    if ((entry.aliases || []).some(alias => jidNumber(alias) === digits)) return key
  }
  return null
}

export function isSilenced(chatJid: string, jid: string): boolean {
  const chatId = normalizeJid(chatJid)
  if (!chatId.endsWith('@g.us')) return false
  const store = load()
  const chat = store.chats[chatId]
  if (!chat) return false
  prune(chat)
  return Boolean(findKey(chat, jid))
}

export function silenceRemaining(chatJid: string, jid: string): number {
  const chatId = normalizeJid(chatJid)
  const chat = load().chats[chatId]
  if (!chat) return 0
  prune(chat)
  const key = findKey(chat, jid)
  if (!key) return 0
  return Math.max(0, Number(chat.muted[key].until) - Date.now())
}

export function setSilenced(
  chatJid: string,
  jid: string,
  durationMs: number,
  by: string,
  reason = '',
  name = '',
  aliases: string[] = []
): MutedEntry | null {
  const chatId = normalizeJid(chatJid)
  const target = normalizeJid(jid)
  if (!chatId.endsWith('@g.us') || !target) return null
  const store = load()
  const chat = store.chats[chatId] || (store.chats[chatId] = { muted: {} })
  prune(chat)
  const now = Date.now()
  const entry: MutedEntry = {
    until: now + Math.max(1000, Math.floor(durationMs)),
    since: now,
    by: normalizeJid(by),
    reason: String(reason || '').trim().slice(0, 160) || 'Sin motivo indicado.',
    name: String(name || '').trim().slice(0, 80),
    aliases: [...new Set([target, ...aliases].map(normalizeJid).filter(Boolean))],
  }
  const existing = findKey(chat, target)
  if (existing && existing !== target) delete chat.muted[existing]
  chat.muted[target] = entry
  save()
  return entry
}

export function removeSilenced(chatJid: string, jid: string): boolean {
  const chatId = normalizeJid(chatJid)
  const chat = load().chats[chatId]
  if (!chat) return false
  prune(chat)
  const key = findKey(chat, jid)
  if (!key) return false
  delete chat.muted[key]
  save()
  return true
}

export function listSilenced(chatJid: string): Array<{ jid: string; entry: MutedEntry }> {
  const chatId = normalizeJid(chatJid)
  const chat = load().chats[chatId]
  if (!chat) return []
  prune(chat)
  return Object.entries(chat.muted)
    .map(([jid, entry]) => ({ jid, entry }))
    .filter(item => item.entry && item.entry.until > Date.now())
    .sort((a, b) => a.entry.until - b.entry.until)
}

export function formatSilence(ms: number): string {
  const seconds = Math.max(0, Math.ceil(ms / 1000))
  const minutes = Math.floor(seconds / 60)
  const hours = Math.floor(minutes / 60)
  const days = Math.floor(hours / 24)
  if (days) return `${days}d ${hours % 24}h`
  if (hours) return `${hours}h ${minutes % 60}m`
  if (minutes) return `${minutes}m`
  return `${seconds}s`
}

export function parseDuration(value: string): number {
  const match = /^(\d{1,5})\s*(s|m|h|d)$/i.exec(String(value || '').trim())
  if (!match) return 0
  const amount = Number(match[1])
  const unit = match[2].toLowerCase()
  const factor = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 }[unit] || 0
  return amount * factor
}
