import fs from 'fs'
import path from 'path'
import {
  findGroupParticipant,
  getCachedGroupMeta,
  jidNumber,
  normalizeJid,
  participantJids,
  resolveLidToRealJid,
  resolveRealJidToLid,
} from './utils.ts'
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
    reason: String(reason || '').trim() || 'Sin motivo indicado.',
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

function findAfk(candidates: Set<string>): { jid: string; entry: AfkEntry } | null {
  const store = load()
  for (const candidate of candidates) {
    const jid = normalizeJid(candidate)
    if (!jid) continue
    const entry = store.users[jid]
    if (entry) return { jid, entry }
  }
  return null
}

function clearAfkMatches(candidates: Set<string>): AfkEntry | null {
  const store = load()
  let removed: AfkEntry | null = null
  for (const candidate of candidates) {
    const jid = normalizeJid(candidate)
    if (!jid) continue
    const entry = store.users[jid]
    if (!entry) continue
    if (!removed) removed = entry
    delete store.users[jid]
  }
  if (removed) save()
  return removed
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
  return /^[^\p{L}\p{N}\s]+\s*(?:afk|ausente)(?:\s|$)/iu.test(String(text || '').trim())
}

function ownIdentity(sock: any): string {
  const me = sock?.user || {}
  const creds = sock?.authState?.creds?.me || {}
  return normalizeJid(
    me?.id || me?.phoneNumber || me?.lid || creds?.id || creds?.phoneNumber || creds?.lid
  )
}

function senderJidOf(raw: any, chat: string, sock: any): string {
  const participant = normalizeJid(raw?.key?.participant || '')
  const remote = normalizeJid(raw?.key?.remoteJid || '')
  if (!raw?.key?.fromMe) return participant || remote
  if (chat.endsWith('@g.us')) return participant || ownIdentity(sock) || remote
  return ownIdentity(sock) || participant || remote
}

async function identitiesFor(jid: string, sock: any, chat: string): Promise<Set<string>> {
  const ids = new Set<string>()
  const target = normalizeJid(jid)
  if (!target) return ids
  ids.add(target)

  if (target.endsWith('@lid')) {
    const pn = await resolveLidToRealJid(target, sock, chat)
    if (pn) ids.add(pn)
  } else if (target.endsWith('@s.whatsapp.net')) {
    const lid = await resolveRealJidToLid(target, sock, chat)
    if (lid) ids.add(lid)
  }

  if (chat.endsWith('@g.us')) {
    const meta = await getCachedGroupMeta(sock, chat)
    const participant = findGroupParticipant(meta, target)
    if (participant) {
      for (const id of participantJids(participant)) ids.add(id)
    }
  }

  return ids
}

export async function handleAfkMessage(sock: any, raw: any) {
  try {
    const chat = normalizeJid(raw?.key?.remoteJid)
    if (!chat || chat === 'status@broadcast') return
    if (!raw?.message || !hasAfk()) return

    const m = await smsg(sock, raw)
    if (!m) return

    const senderJid = senderJidOf(raw, chat, sock)
    const senderIdentities = await identitiesFor(senderJid, sock, chat)
    const own = findAfk(senderIdentities)
    if (own && !looksLikeAfkCommand(m.text)) {
      clearAfkMatches(senderIdentities)
      const displayJid = raw?.key?.fromMe ? senderJid : m.sender || senderJid
      await sock
        .sendMessage(
          m.chat,
          {
            text: `👋 Bienvenido de vuelta, *${m.pushName || jidNumber(displayJid)}*. Quité tu estado AFK.`,
          },
          { quoted: raw }
        )
        .catch(() => null)
      return
    }

    const targets = new Map<string, Set<string>>()
    const addTarget = async (jid: any) => {
      const target = normalizeJid(jid)
      if (!target) return
      const ids = await identitiesFor(target, sock, chat)
      for (const id of ids) {
        if (senderIdentities.has(id)) return
      }
      targets.set(target, ids)
    }

    for (const jid of m.mentionedJid || []) await addTarget(jid)
    if (m.quoted?.sender) await addTarget(m.quoted.sender)

    const notified = new Set<string>()
    for (const [target, ids] of targets) {
      const found = findAfk(ids)
      if (!found) continue
      const canonical = [...ids].find(id => id.endsWith('@s.whatsapp.net')) || found.jid
      if (notified.has(canonical)) continue
      const key = `${m.chat}:${canonical}`
      const now = Date.now()
      if (now - (lastNotice.get(key) || 0) < NOTICE_COOLDOWN) continue
      notified.add(canonical)
      lastNotice.set(key, now)
      await sock
        .sendMessage(
          m.chat,
          {
            text: afkNotice(canonical, found.entry),
            mentions: [target],
          },
          { quoted: raw }
        )
        .catch(() => null)
    }
  } catch {}
}
