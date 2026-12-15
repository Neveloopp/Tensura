import fs from 'fs'
import path from 'path'
import {
  findGroupParticipant,
  getCachedGroupMeta,
  getContextInfo,
  jidNumber,
  normalizeJid,
  participantJids,
  resolveLidToRealJid,
  resolveRealJidToLid,
} from './utils.ts'
import { smsg } from './message.ts'
import { isBotOutgoingMessage } from './outgoingTracker.ts'

type AfkEntry = {
  reason: string
  since: number
  name: string
  aliases?: string[]
}

type AfkData = {
  users: Record<string, AfkEntry>
}

const DATA_FILE = path.resolve('database/afk.json')
const NOTICE_COOLDOWN = 5 * 60_000
const lastNotice = new Map<string, number>()
let data: AfkData | null = null
let dataStamp: string | null = null
let lastErrorAt = 0

function logAfkError(scope: string, error: any) {
  const now = Date.now()
  if (now - lastErrorAt < 60_000) return
  lastErrorAt = now
  const detail = String(error?.message || error || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200)
  if (detail) console.warn(`[afk:${scope}] ${detail}`)
}

function fileStamp(): string {
  try {
    const stat = fs.statSync(DATA_FILE)
    return `${stat.ino}:${stat.size}:${stat.mtimeMs}`
  } catch {
    return ''
  }
}

function readDisk(): AfkData {
  try {
    const raw = fs.existsSync(DATA_FILE) ? fs.readFileSync(DATA_FILE, 'utf8').trim() : ''
    const parsed = raw ? JSON.parse(raw) : null
    return {
      users: parsed?.users && typeof parsed.users === 'object' ? parsed.users : {},
    }
  } catch (error) {
    logAfkError('load', error)
    return { users: {} }
  }
}

function load(): AfkData {
  const stamp = fileStamp()
  if (data && dataStamp === stamp) return data
  data = readDisk()
  dataStamp = stamp
  return data
}

function reloadFresh(): AfkData {
  const store = readDisk()
  data = store
  dataStamp = fileStamp()
  return store
}

function save(store: AfkData) {
  try {
    fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true })
    const tmp = `${DATA_FILE}.${process.pid}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(store, null, 2), 'utf8')
    fs.renameSync(tmp, DATA_FILE)
    data = store
    dataStamp = fileStamp()
  } catch (error) {
    logAfkError('save', error)
  }
}

function normalizeCandidates(candidates: Iterable<string>): Set<string> {
  const ids = new Set<string>()
  for (const candidate of candidates || []) {
    const id = normalizeJid(candidate)
    if (id) ids.add(id)
  }
  return ids
}

function entryMatches(id: string, entry: AfkEntry): boolean {
  if (!Array.isArray(entry?.aliases)) return false
  return entry.aliases.some(alias => normalizeJid(alias) === id)
}

export function getAfk(jid: string): AfkEntry | null {
  const id = normalizeJid(jid)
  if (!id) return null
  const store = load()
  if (store.users[id]) return store.users[id]
  for (const entry of Object.values(store.users)) {
    if (entryMatches(id, entry)) return entry
  }
  return null
}

export function hasAfk(): boolean {
  return Object.keys(load().users).length > 0
}

export function setAfk(
  jid: string,
  name: string,
  reason: string,
  aliases: Iterable<string> = []
): AfkEntry | null {
  const id = normalizeJid(jid)
  if (!id) return null
  const allIds = normalizeCandidates([id, ...aliases])
  const store = reloadFresh()
  for (const [key, existing] of Object.entries(store.users)) {
    if (allIds.has(key) || [...allIds].some(candidate => entryMatches(candidate, existing))) {
      delete store.users[key]
    }
  }
  const entry: AfkEntry = {
    reason: String(reason || '').trim() || 'Sin motivo indicado.',
    since: Date.now(),
    name: String(name || '').trim().slice(0, 80),
    aliases: [...allIds].filter(alias => alias !== id),
  }
  if (!entry.aliases?.length) delete entry.aliases
  store.users[id] = entry
  save(store)
  return entry
}

export function clearAfkMatches(candidates: Set<string>): AfkEntry | null {
  const ids = normalizeCandidates(candidates)
  if (!ids.size) return null
  const store = reloadFresh()
  let removed: AfkEntry | null = null
  for (const [key, entry] of Object.entries(store.users)) {
    const matches =
      ids.has(key) || [...ids].some(candidate => entryMatches(candidate, entry))
    if (!matches) continue
    if (!removed) removed = entry
    delete store.users[key]
  }
  if (removed) save(store)
  return removed
}

export function clearAfk(jid: string): AfkEntry | null {
  const id = normalizeJid(jid)
  if (!id) return null
  return clearAfkMatches(new Set([id]))
}

export function findAfkEntry(candidates: Set<string>): { jid: string; entry: AfkEntry } | null {
  const ids = normalizeCandidates(candidates)
  if (!ids.size) return null
  const store = load()
  for (const [key, entry] of Object.entries(store.users)) {
    const matches =
      ids.has(key) || [...ids].some(candidate => entryMatches(candidate, entry))
    if (matches) return { jid: key, entry }
  }
  return null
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

export async function afkIdentitiesFor(jid: string, sock: any, chat: string): Promise<Set<string>> {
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

  if (chat && chat.endsWith('@g.us')) {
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
    if (await isBotOutgoingMessage(sock, raw)) return

    const m = await smsg(sock, raw)
    if (!m) return

    const senderJid = senderJidOf(raw, chat, sock)
    const senderIdentities = await afkIdentitiesFor(senderJid, sock, chat)
    const own = findAfkEntry(senderIdentities)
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

    const quotedContext = getContextInfo(m.message) || getContextInfo(raw?.message)
    const targets = new Map<string, Set<string>>()
    const addTarget = async (jid: any) => {
      const target = normalizeJid(jid)
      if (!target) return
      const ids = await afkIdentitiesFor(target, sock, chat)
      for (const id of ids) {
        if (senderIdentities.has(id)) return
      }
      targets.set(target, ids)
    }

    for (const jid of m.mentionedJid || []) await addTarget(jid)
    const quotedSender = normalizeJid(m.quoted?.sender || quotedContext?.participant || '')
    if (quotedSender) {
      await addTarget(quotedSender)
    } else if (!m.isGroup && (m.quoted || quotedContext?.stanzaId)) {
      await addTarget(m.chat)
    }

    const notified = new Set<string>()
    for (const [target, ids] of targets) {
      const found = findAfkEntry(ids)
      if (!found) continue
      const canonical = [...ids].find(id => id.endsWith('@s.whatsapp.net')) || found.jid
      if (notified.has(canonical)) continue
      notified.add(canonical)
      const key = `${m.chat}:${canonical}`
      const now = Date.now()
      if (now - (lastNotice.get(key) || 0) < NOTICE_COOLDOWN) continue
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
  } catch (error) {
    logAfkError('handle', error)
  }
}
