import fs from 'fs'
import path from 'path'
import { jidNumber, normalizeJid } from './utils.ts'
import { smsg } from './message.ts'

type AfkEntry = {
  reason: string
  since: number
  name: string
}

type AfkData = {
  users: Record<string, AfkEntry>
}

const DATA_FILE = path.resolve('database/afk.json')
const NOTICE_COOLDOWN = 5 * 60_000
const lastNotice = new Map<string, number>()
let data: AfkData | null = null

function load(): AfkData {
  if (data) return data
  try {
    const raw = fs.existsSync(DATA_FILE) ? fs.readFileSync(DATA_FILE, 'utf8').trim() : ''
    const parsed = raw ? JSON.parse(raw) : null
    data = {
      users: parsed?.users && typeof parsed.users === 'object' ? parsed.users : {},
    }
  } catch {
    data = { users: {} }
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

export function getAfk(jid: string): AfkEntry | null {
  const id = normalizeJid(jid)
  if (!id) return null
  return load().users[id] || null
}

export function hasAfk(): boolean {
  return Object.keys(load().users).length > 0
}

export function setAfk(jid: string, name: string, reason: string) {
  const id = normalizeJid(jid)
  if (!id) return null
  const entry: AfkEntry = {
    reason: String(reason || '').trim().slice(0, 180) || 'Sin motivo indicado.',
    since: Date.now(),
    name: String(name || '').trim().slice(0, 80),
  }
  load().users[id] = entry
  save()
  return entry
}

export function clearAfk(jid: string): AfkEntry | null {
  const id = normalizeJid(jid)
  if (!id) return null
  const store = load()
  const entry = store.users[id] || null
  if (!entry) return null
  delete store.users[id]
  save()
  return entry
}

export function afkDuration(since: number): string {
  const seconds = Math.max(0, Math.floor((Date.now() - Number(since || 0)) / 1000))
  const minutes = Math.floor(seconds / 60)
  const hours = Math.floor(minutes / 60)
  const days = Math.floor(hours / 24)
  if (days) return `${days} día(s)`
  if (hours) return `${hours} hora(s)`
  if (minutes) return `${minutes} minuto(s)`
  return 'unos segundos'
}

export function afkNotice(jid: string, entry: AfkEntry): string {
  const name = entry.name || jidNumber(jid)
  return `🌙 *${name}* está ausente desde hace ${afkDuration(entry.since)}.\n➛ Motivo: ${entry.reason}`
}

function looksLikeAfkCommand(text: string): boolean {
  return /^[.#!/]afk\b/i.test(String(text || '').trim())
}

export async function handleAfkMessage(sock: any, raw: any) {
  try {
    const chat = normalizeJid(raw?.key?.remoteJid)
    if (!chat || chat === 'status@broadcast' || raw?.key?.fromMe) return
    if (!hasAfk()) return

    const senderHint = normalizeJid(
      raw?.key?.participant || raw?.key?.remoteJid || ''
    )
    if (!getAfk(senderHint)) {
      const context = raw?.message || {}
      const text = String(context?.conversation || context?.extendedTextMessage?.text || '')
      if (!text) return
    }

    const m = await smsg(sock, raw)
    if (!m?.sender) return

    const own = getAfk(m.sender)
    if (own && !looksLikeAfkCommand(m.text)) {
      clearAfk(m.sender)
      await sock
        .sendMessage(
          m.chat,
          {
            text: `👋 Bienvenido de vuelta, *${m.pushName || jidNumber(m.sender)}*. Quité tu estado AFK.`,
          },
          { quoted: raw }
        )
        .catch(() => null)
      return
    }

    const targets = new Set<string>()
    for (const jid of m.mentionedJid || []) targets.add(normalizeJid(jid))
    if (m.quoted?.sender) targets.add(normalizeJid(m.quoted.sender))
    targets.delete(m.sender)

    for (const target of targets) {
      const entry = getAfk(target)
      if (!entry) continue
      const key = `${m.chat}:${target}`
      const now = Date.now()
      if (now - (lastNotice.get(key) || 0) < NOTICE_COOLDOWN) continue
      lastNotice.set(key, now)
      await sock
        .sendMessage(
          m.chat,
          {
            text: afkNotice(target, entry),
            mentions: [target],
          },
          { quoted: raw }
        )
        .catch(() => null)
    }
  } catch {}
}
