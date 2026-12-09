/*
 * Base de datos JSON simple y editable.
 * Se guarda en database/*.json y se puede abrir con
 * cualquier editor de texto.
 */
import fs from 'fs'
import path from 'path'
import botConfig from '../../settings.ts'

type Dict = Record<string, any>

const DB_DIR = path.resolve('database')
const FILES = {
  settings: path.join(DB_DIR, 'settings.json'),
  users: path.join(DB_DIR, 'users.json'),
  chats: path.join(DB_DIR, 'chats.json'),
  stickers: path.join(DB_DIR, 'stickers.json'),
  activity: path.join(DB_DIR, 'activity.json'),
}

const cache: Record<string, Dict> = {}
const pending = new Set<keyof typeof FILES>()
const signatures: Partial<Record<keyof typeof FILES, string>> = {}
const LIVE_TABLES = new Set<keyof typeof FILES>(['settings'])
let persistTimer: NodeJS.Timeout | null = null
const PERSIST_DELAY = Math.max(50, Number(process.env.DB_PERSIST_MS || 250))
const ACTIVITY_LIMIT = (() => {
  const value = Number(process.env.ACTIVITY_CHAT_LIMIT || 1000)
  return Number.isFinite(value) ? Math.max(50, Math.min(5000, Math.floor(value))) : 1000
})()

function ensureDir() {
  fs.mkdirSync(DB_DIR, { recursive: true })
}

function readFile(file: string): Dict {
  ensureDir()
  try {
    if (!fs.existsSync(file)) return {}
    const raw = fs.readFileSync(file, 'utf8').trim()
    if (!raw) return {}
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

function fileSignature(file: string) {
  try {
    const stat = fs.statSync(file)
    return `${stat.mtimeMs}:${stat.size}`
  } catch {
    return ''
  }
}

function saveFile(name: keyof typeof FILES, file: string, data: Dict) {
  ensureDir()
  const tmp = `${file}.${process.pid}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8')
  fs.renameSync(tmp, file)
  signatures[name] = fileSignature(file)
}

function table(name: keyof typeof FILES): Dict {
  if (LIVE_TABLES.has(name)) {
    const current = fileSignature(FILES[name])
    if (cache[name] && signatures[name] !== undefined && current !== signatures[name]) {
      if (pending.has(name)) flushDB()
      cache[name] = readFile(FILES[name])
      signatures[name] = fileSignature(FILES[name])
    }
    if (!cache[name]) {
      cache[name] = readFile(FILES[name])
      signatures[name] = fileSignature(FILES[name])
    }
    return cache[name]
  }
  if (!cache[name]) cache[name] = readFile(FILES[name])
  return cache[name]
}

export function flushDB() {
  if (persistTimer) {
    clearTimeout(persistTimer)
    persistTimer = null
  }
  if (!pending.size) return
  for (const name of pending) {
    if (!cache[name]) cache[name] = readFile(FILES[name])
    saveFile(name, FILES[name], cache[name])
  }
  pending.clear()
}

function persist(name: keyof typeof FILES) {
  pending.add(name)
  if (persistTimer) return
  persistTimer = setTimeout(flushDB, PERSIST_DELAY)
  persistTimer.unref?.()
}

const now = () => new Date().toISOString()

function defaultSettings(botId: string) {
  return {
    id: botId,
    namebot: botConfig.botName,
    namebot2: botConfig.botName2,
    owner: botConfig.owner[0] || '',
    link: botConfig.link,
    banner: botConfig.banner,
    menuGif: botConfig.menuGif,
    menuType: 'auto',
    menuStyle: 'clasico',
    menuCustom: '',
    idcanal: botConfig.channel.id,
    namecanal: botConfig.channel.name,
    prefijo: botConfig.prefixes,
    type: 'Owner',
    antiprivado: false,
    commandsejecut: 0,
    createdAt: now(),
  }
}

function defaultUser(jid: string) {
  return {
    id: jid,
    name: '',
    exp: 0,
    usedcommands: 0,
    metadatos: '',
    metadatos2: '',
    createdAt: now(),
  }
}

const LEGACY_DEFAULT_WELCOME = 'Bienvenido, {nombre}, a {grupo}. Ya somos {miembros} miembros.'
export const DEFAULT_WELCOME = [
  '╭─〔 ✦ BIENVENIDO/A ✦ 〕',
  '│',
  '│ Hola {mencion} 👋',
  '│ Te damos la bienvenida a *{grupo}*.',
  '│',
  '│ ➛ Miembros: {miembros}',
  '│',
  '│ 📜 Reglas:',
  '{reglas}',
  '╰────────────',
].join('\n')
export const DEFAULT_FAREWELL = '{nombre} salió de {grupo}.'

function defaultChat(jid: string, title = '') {
  return {
    id: jid,
    title,
    welcome: {
      enabled: false,
      message: DEFAULT_WELCOME,
    },
    farewell: {
      enabled: false,
      message: DEFAULT_FAREWELL,
    },
    rules: '',
    moderation: {
      antiLinks: false,
      warnLimit: 3,
    },
    schedule: {
      enabled: false,
      closeTime: '22:00',
      openTime: '08:00',
      timezone: botConfig.timezone,
      state: 'open',
    },
    warnings: {},
    stats: {},
    createdAt: now(),
  }
}

function defaultStickerMeta(jid: string) {
  return {
    id: jid,
    pack: botConfig.sticker.pack,
    author: botConfig.sticker.author,
    emojis: botConfig.sticker.emojis,
    createdAt: now(),
  }
}

function defaultActivity(botId: string) {
  return {
    id: botId,
    chats: {} as Dict,
  }
}

function normalizeActivity(activity: any, botId: string) {
  const out = activity && typeof activity === 'object' ? activity : defaultActivity(botId)
  out.id = botId
  out.chats = out.chats && typeof out.chats === 'object' ? out.chats : {}
  return out
}

function normalizeChat(chat: any, jid: string, title = '') {
  const base = defaultChat(jid, title)
  const out = chat && typeof chat === 'object' ? chat : {}
  out.id = jid
  out.title = out.title || title || ''
  out.welcome = { ...base.welcome, ...(out.welcome || {}) }
  if (out.welcome.message === LEGACY_DEFAULT_WELCOME) out.welcome.message = DEFAULT_WELCOME
  out.farewell = { ...base.farewell, ...(out.farewell || {}) }
  out.rules = typeof out.rules === 'string' ? out.rules : ''
  out.moderation = { ...base.moderation, ...(out.moderation || {}) }
  out.moderation.warnLimit = Math.max(1, Math.min(10, Number(out.moderation.warnLimit || 3)))
  out.schedule = { ...base.schedule, ...(out.schedule || {}) }
  out.schedule.enabled = Boolean(out.schedule.enabled)
  out.schedule.timezone = out.schedule.timezone || botConfig.timezone
  out.schedule.state = ['open', 'closed'].includes(out.schedule.state) ? out.schedule.state : 'open'
  out.warnings = out.warnings && typeof out.warnings === 'object' ? out.warnings : {}
  out.stats = out.stats && typeof out.stats === 'object' ? out.stats : {}
  return out
}

// ── Settings del bot ─────────────────────────────────────────────
function canonicalBotId(value: any): string {
  const raw = String(value || '').trim()
  if (!raw) return ''
  const local = raw.includes('@') ? raw.split('@')[0] : raw
  const digits = local.split(':')[0].replace(/\D/g, '')
  return digits || raw
}

export function getSettings(botId: string) {
  const data = table('settings')
  const id = canonicalBotId(botId)
  const legacyKey = String(botId || '').trim()
  if (legacyKey && legacyKey !== id && data[legacyKey]) {
    if (!data[id]) data[id] = data[legacyKey]
    else {
      for (const [key, value] of Object.entries(data[legacyKey])) {
        if (!(key in data[id])) data[id][key] = value
      }
    }
    delete data[legacyKey]
    persist('settings')
  }
  const defaults = defaultSettings(id)
  if (!data[id]) {
    data[id] = defaults
    persist('settings')
    return data[id]
  }
  let changed = false
  if (data[id].id !== id) {
    data[id].id = id
    changed = true
  }
  for (const [key, value] of Object.entries(defaults)) {
    if (!(key in data[id])) {
      data[id][key] = value
      changed = true
    }
  }
  if (changed) persist('settings')
  return data[id]
}

export function updateSettings(botId: string, key: string, value: any) {
  const record = getSettings(botId)
  record[key] = value
  persist('settings')
  return record
}

// ── Usuarios ─────────────────────────────────────────────────────
export function getUser(jid: string) {
  const data = table('users')
  if (!data[jid]) {
    data[jid] = defaultUser(jid)
    persist('users')
  }
  return data[jid]
}

export function updateUser(jid: string, key: string, value: any) {
  const record = getUser(jid)
  record[key] = value
  persist('users')
  return record
}

export function allUsers() {
  return table('users')
}

// ── Chats / grupos ───────────────────────────────────────────────
export function getChat(jid: string, title = '') {
  const data = table('chats')
  if (!data[jid]) {
    data[jid] = defaultChat(jid, title)
    persist('chats')
  } else {
    data[jid] = normalizeChat(data[jid], jid, title)
  }
  if (title && data[jid].title !== title) {
    data[jid].title = title
    persist('chats')
  }
  return data[jid]
}

export function updateChat(jid: string, keyOrUpdater: any, value?: any, title = '') {
  const record = getChat(jid, title)
  if (typeof keyOrUpdater === 'function') {
    const result = keyOrUpdater(record) || record
    table('chats')[jid] = result
  } else {
    record[keyOrUpdater] = value
  }
  persist('chats')
  return table('chats')[jid]
}

export const getGroup = getChat

export function updateGroup(jid: string, keyOrUpdater: any, value?: any, title = '') {
  return updateChat(jid, keyOrUpdater, value, title)
}

export function allChats() {
  return table('chats')
}

// ── Actividad por bot y chat ─────────────────────────────────────
export function getActivity(botId: string) {
  const id = String(botId || '').trim()
  const data = table('activity')
  if (!id) return defaultActivity('')
  if (!data[id]) {
    data[id] = defaultActivity(id)
    persist('activity')
  } else {
    data[id] = normalizeActivity(data[id], id)
  }
  return data[id]
}

export function recordActivity(
  botId: string,
  chatId: string,
  name = '',
  type: 'group' | 'private' = 'group',
  score = 1
) {
  const id = String(botId || '').trim()
  const chat = String(chatId || '').trim()
  if (!id || !chat) return null

  const data = table('activity')
  const bot = data[id] && typeof data[id] === 'object' ? data[id] : (data[id] = defaultActivity(id))
  if (!bot.chats || typeof bot.chats !== 'object') bot.chats = {}

  const current = bot.chats[chat] && typeof bot.chats[chat] === 'object' ? bot.chats[chat] : {}
  const amount = Number(score)
  const cleanName = String(name || current.name || chat)
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120)

  current.id = chat
  current.name = cleanName || chat
  current.type = type === 'private' ? 'private' : 'group'
  current.score =
    Math.max(0, Number(current.score) || 0) +
    (Number.isFinite(amount) && amount > 0 ? amount : 1)
  current.lastUsed = now()
  bot.chats[chat] = current

  if (Object.keys(bot.chats).length > ACTIVITY_LIMIT) {
    const ranked = (Object.entries(bot.chats) as Array<[string, any]>).sort(
      (a, b) =>
        (Number(b[1]?.score) || 0) - (Number(a[1]?.score) || 0) ||
        String(b[1]?.lastUsed || '').localeCompare(String(a[1]?.lastUsed || ''))
    )
    for (const [key] of ranked.slice(ACTIVITY_LIMIT)) delete bot.chats[key]
  }

  persist('activity')
  return current
}

export function topChats(botId: string, limit = 10) {
  const record = getActivity(botId)
  const max = Math.max(1, Math.min(50, Math.floor(Number(limit) || 10)))
  return (Object.entries(record.chats || {}) as Array<[string, any]>)
    .map(([id, value]) => ({
      id: String(value?.id || id),
      name:
        String(value?.name || id)
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 120) || id,
      score: Math.max(0, Number(value?.score) || 0),
      type: value?.type === 'private' ? 'private' : 'group',
      lastUsed: typeof value?.lastUsed === 'string' ? value.lastUsed : '',
    }))
    .filter(item => item.score > 0)
    .sort((a, b) => b.score - a.score || b.lastUsed.localeCompare(a.lastUsed))
    .slice(0, max)
}

export function allActivity() {
  return table('activity')
}

// ── Metadatos de stickers ────────────────────────────────────────
export function getStickerMeta(jid: string) {
  const data = table('stickers')
  if (!data[jid]) {
    data[jid] = defaultStickerMeta(jid)
    persist('stickers')
  }
  return data[jid]
}

export function updateStickerMeta(jid: string, key: string, value: any) {
  const record = getStickerMeta(jid)
  record[key] = value
  persist('stickers')
  return record
}

export function deletedb() {
  if (persistTimer) {
    clearTimeout(persistTimer)
    persistTimer = null
  }
  pending.clear()
  for (const key of Object.keys(cache)) delete cache[key]
  for (const key of Object.keys(signatures) as (keyof typeof FILES)[]) delete signatures[key]
  for (const file of Object.values(FILES)) {
    try {
      fs.rmSync(file, { force: true })
    } catch {}
  }
}

export function initDB() {
  ensureDir()
  for (const name of Object.keys(FILES) as (keyof typeof FILES)[]) table(name)
  for (const name of Object.keys(FILES) as (keyof typeof FILES)[]) {
    if (!fs.existsSync(FILES[name])) saveFile(name, FILES[name], table(name))
  }

  global.db = {
    getSettings,
    updateSettings,
    getUser,
    updateUser,
    getChat,
    updateChat,
    getGroup,
    updateGroup,
    getStickerMeta,
    updateStickerMeta,
    getActivity,
    recordActivity,
    topChats,
    allActivity,
    allUsers,
    allChats,
    deletedb,
    flushDB,
  }
  global.getSettings = getSettings
  global.updateSettings = updateSettings
  global.getUser = getUser
  global.updateUser = updateUser
  global.getChat = getChat
  global.updateChat = updateChat
  global.getGroup = getGroup
  global.updateGroup = updateGroup
  global.getStickerMeta = getStickerMeta
  global.updateStickerMeta = updateStickerMeta
  global.getActivity = getActivity
  global.recordActivity = recordActivity
  global.topChats = topChats
  global.allActivity = allActivity
  global.allUsers = allUsers
  global.allChats = allChats
  global.flushDB = flushDB

  return global.db
}

process.once('exit', flushDB)
