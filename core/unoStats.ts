import fs from 'fs'
import path from 'path'
import { jidNumber, normalizeJid } from './utils.ts'

type UnoUser = {
  jid: string
  name: string
  games: number
  wins: number
  losses: number
  updatedAt: string
}

type UnoHistory = {
  at: number
  chat: string
  winner: string
  winnerName: string
  players: string[]
  playerCount: number
}

type UnoStatsData = {
  version: number
  users: Record<string, UnoUser>
  history: UnoHistory[]
}

const DATA_FILE = path.resolve('database/uno-stats.json')
let data: UnoStatsData | null = null

function load(): UnoStatsData {
  if (data) return data
  try {
    const raw = fs.existsSync(DATA_FILE) ? fs.readFileSync(DATA_FILE, 'utf8').trim() : ''
    const parsed = raw ? JSON.parse(raw) : null
    data = {
      version: 1,
      users: parsed?.users && typeof parsed.users === 'object' ? parsed.users : {},
      history: Array.isArray(parsed?.history) ? parsed.history : [],
    }
  } catch {
    data = { version: 1, users: {}, history: [] }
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

function ensureUser(store: UnoStatsData, jid: string, name = ''): UnoUser | null {
  const id = normalizeJid(jid)
  if (!id) return null
  if (!store.users[id]) {
    store.users[id] = {
      jid: id,
      name: String(name || '').trim().slice(0, 60) || jidNumber(id),
      games: 0,
      wins: 0,
      losses: 0,
      updatedAt: new Date().toISOString(),
    }
  }
  const user = store.users[id]
  const clean = String(name || '').trim().slice(0, 60)
  if (clean) user.name = clean
  user.games = Math.max(0, Math.floor(Number(user.games) || 0))
  user.wins = Math.max(0, Math.floor(Number(user.wins) || 0))
  user.losses = Math.max(0, Math.floor(Number(user.losses) || 0))
  return user
}

export function recordUnoGame(
  chat: string,
  players: Array<{ jid: string; name: string }>,
  winnerJid: string
) {
  const store = load()
  const chatId = normalizeJid(chat)
  const winner = normalizeJid(winnerJid)
  if (!chatId || !winner || !players.length) return
  const now = Date.now()
  const winnerName =
    players.find(player => normalizeJid(player.jid) === winner)?.name || jidNumber(winner)

  for (const player of players) {
    const user = ensureUser(store, player.jid, player.name)
    if (!user) continue
    user.games += 1
    if (normalizeJid(player.jid) === winner) user.wins += 1
    else user.losses += 1
    user.updatedAt = new Date().toISOString()
  }

  store.history.unshift({
    at: now,
    chat: chatId,
    winner,
    winnerName,
    players: players.map(player => normalizeJid(player.jid)).filter(Boolean),
    playerCount: players.length,
  })
  store.history = store.history.slice(0, 80)
  save()
}

export function unoStats(jid: string) {
  const store = load()
  const user = ensureUser(store, jid)
  if (!user) return null
  const winRate = user.games ? (user.wins / user.games) * 100 : 0
  return { ...user, winRate }
}

export function unoHistory(chat: string, limit = 10) {
  const store = load()
  const chatId = normalizeJid(chat)
  const max = Math.max(1, Math.min(20, Math.floor(Number(limit) || 10)))
  return store.history.filter(item => item.chat === chatId).slice(0, max)
}

export function unoTop(limit = 10) {
  const store = load()
  const max = Math.max(1, Math.min(25, Math.floor(Number(limit) || 10)))
  return Object.values(store.users)
    .filter(user => user.games > 0)
    .sort((left, right) => right.wins - left.wins || right.games - left.games)
    .slice(0, max)
}
