import fs from 'fs'
import path from 'path'
import { jidNumber, normalizeJid } from './utils.ts'

type MemberActivity = {
  name: string
  count: number
  first: number
  last: number
  timestamps?: number[]
}

type ChatActivity = {
  startedAt: number
  members: Record<string, MemberActivity>
}

type ActivityData = {
  version: number
  chats: Record<string, ChatActivity>
}

const DATA_FILE = path.resolve('database/group-activity.json')
const SAVE_DELAY = 1500
let data: ActivityData | null = null
let saveTimer: NodeJS.Timeout | null = null

function load(): ActivityData {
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
  return data
}

function scheduleSave() {
  if (saveTimer) return
  saveTimer = setTimeout(() => {
    saveTimer = null
    flushActivity()
  }, SAVE_DELAY)
  saveTimer.unref?.()
}

export function flushActivity() {
  if (!data) return
  try {
    fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true })
    const tmp = `${DATA_FILE}.${process.pid}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8')
    fs.renameSync(tmp, DATA_FILE)
  } catch {}
}

process.once('exit', flushActivity)

export function recordGroupMessage(chatJid: string, senderJid: string, name = '') {
  const chat = normalizeJid(chatJid)
  const sender = normalizeJid(senderJid)
  if (!chat.endsWith('@g.us') || !sender) return
  const store = load()
  const record =
    store.chats[chat] ||
    (store.chats[chat] = {
      startedAt: Date.now(),
      members: {},
    })
  const timestamp = Date.now()
  const member =
    record.members[sender] ||
    (record.members[sender] = {
      name: '',
      count: 0,
      first: timestamp,
      last: 0,
    })
  member.count += 1
  member.last = timestamp
  member.timestamps = Array.isArray(member.timestamps) ? member.timestamps : []
  member.timestamps.push(timestamp)
  if (member.timestamps.length > 300) member.timestamps = member.timestamps.slice(-300)
  if (name) member.name = String(name).slice(0, 80)
  scheduleSave()
}

export function getGroupActivity(chatJid: string): ChatActivity | null {
  return load().chats[normalizeJid(chatJid)] || null
}

export function memberActivity(chatJid: string, jids: string[]): MemberActivity | null {
  const record = getGroupActivity(chatJid)
  if (!record) return null
  const keys = new Set(jids.map(normalizeJid).filter(Boolean))
  const numbers = new Set([...keys].map(jidNumber).filter(Boolean))
  for (const [jid, member] of Object.entries(record.members)) {
    if (keys.has(jid) || numbers.has(jidNumber(jid))) return member
  }
  return null
}

export function resetGroupActivity(chatJid: string): boolean {
  const chat = normalizeJid(chatJid)
  const store = load()
  if (!store.chats[chat]) return false
  delete store.chats[chat]
  flushActivity()
  return true
}

export function activityAge(chatJid: string): string {
  const record = getGroupActivity(chatJid)
  if (!record?.startedAt) return 'sin registro'
  const minutes = Math.max(0, Math.floor((Date.now() - record.startedAt) / 60_000))
  if (minutes < 60) return `${minutes} min`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} h`
  return `${Math.floor(hours / 24)} día(s)`
}
