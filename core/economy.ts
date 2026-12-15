import fs from 'fs'
import path from 'path'
import botConfig from '../settings.ts'

type Inventory = Record<string, number>

export type Account = {
  id: string
  name: string
  coins: number
  bank: number
  xp: number
  level: number
  dailyStreak: number
  lastDaily: string
  lastWork: number
  pulls: number
  pity: number
  epicPity: number
  shards: number
  activeCard: string
  inventory: Inventory
  createdAt: string
  updatedAt: string
}

type EconomyData = {
  version: number
  users: Record<string, Account>
}

const DATA_FILE = path.resolve('database/economy.json')
let data: EconomyData | null = null

function emptyData(): EconomyData {
  return { version: 1, users: {} }
}

function load(): EconomyData {
  if (data) return data
  try {
    if (!fs.existsSync(DATA_FILE)) {
      data = emptyData()
      return data
    }
    const raw = fs.readFileSync(DATA_FILE, 'utf8').trim()
    const parsed = raw ? JSON.parse(raw) : null
    data = parsed && typeof parsed === 'object' ? parsed : emptyData()
    if (!data.users || typeof data.users !== 'object') data.users = {}
    return data
  } catch {
    data = emptyData()
    return data
  }
}

function save() {
  if (!data) return
  fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true })
  const tmp = `${DATA_FILE}.${process.pid}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8')
  fs.renameSync(tmp, DATA_FILE)
}

function newAccount(id: string): Account {
  const timestamp = new Date().toISOString()
  return {
    id,
    name: '',
    coins: 0,
    bank: 0,
    xp: 0,
    level: 1,
    dailyStreak: 0,
    lastDaily: '',
    lastWork: 0,
    pulls: 0,
    pity: 0,
    epicPity: 0,
    shards: 0,
    activeCard: '',
    inventory: {},
    createdAt: timestamp,
    updatedAt: timestamp,
  }
}

function normalizeAccount(value: any, id: string): Account {
  const base = newAccount(id)
  const account = value && typeof value === 'object' ? value : {}
  account.id = id
  account.name = String(account.name || '')
  account.coins = Math.max(0, Math.floor(Number(account.coins) || 0))
  account.bank = Math.max(0, Math.floor(Number(account.bank) || 0))
  account.xp = Math.max(0, Math.floor(Number(account.xp) || 0))
  account.level = Math.max(1, Math.floor(Number(account.level) || 1))
  account.dailyStreak = Math.max(0, Math.floor(Number(account.dailyStreak) || 0))
  account.lastDaily = String(account.lastDaily || '')
  account.lastWork = Math.max(0, Number(account.lastWork) || 0)
  account.pulls = Math.max(0, Math.floor(Number(account.pulls) || 0))
  account.pity = Math.max(0, Math.floor(Number(account.pity) || 0))
  account.epicPity = Math.max(0, Math.floor(Number(account.epicPity) || 0))
  account.shards = Math.max(0, Math.floor(Number(account.shards) || 0))
  account.activeCard = String(account.activeCard || '')
  account.inventory =
    account.inventory && typeof account.inventory === 'object' ? account.inventory : {}
  for (const [key, count] of Object.entries(account.inventory)) {
    const amount = Math.max(0, Math.floor(Number(count) || 0))
    if (amount) account.inventory[key] = amount
    else delete account.inventory[key]
  }
  account.createdAt = String(account.createdAt || base.createdAt)
  account.updatedAt = String(account.updatedAt || base.updatedAt)
  return account as Account
}

export function getAccount(jid: string): Account {
  const store = load()
  const id = String(jid || '').trim()
  if (!id) return normalizeAccount(null, '')
  if (!store.users[id]) {
    store.users[id] = newAccount(id)
    save()
  } else {
    store.users[id] = normalizeAccount(store.users[id], id)
  }
  return store.users[id]
}

export function mutateAccount<T>(jid: string, mutation: (account: Account) => T): T {
  const account = getAccount(jid)
  const result = mutation(account)
  account.updatedAt = new Date().toISOString()
  account.level = levelFromXp(account.xp)
  save()
  return result
}

export function allAccounts(): Account[] {
  const store = load()
  return Object.values(store.users).map(account => normalizeAccount(account, account.id))
}

export function setAccountName(jid: string, name: string) {
  const account = getAccount(jid)
  const clean = String(name || '').trim().slice(0, 80)
  if (!clean || account.name === clean) return account
  account.name = clean
  account.updatedAt = new Date().toISOString()
  save()
  return account
}

function levelFromXp(xp: number): number {
  return Math.max(1, Math.floor(Math.sqrt(Math.max(0, xp) / 40)) + 1)
}

export function levelProgress(account: Account) {
  const current = levelFromXp(account.xp)
  const currentFloor = (current - 1) ** 2 * 40
  const nextFloor = current ** 2 * 40
  const span = Math.max(1, nextFloor - currentFloor)
  return {
    level: current,
    current: Math.max(0, account.xp - currentFloor),
    needed: span,
    progress: Math.max(0, Math.min(1, (account.xp - currentFloor) / span)),
  }
}

export function dateKey(date = new Date()): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: botConfig.timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(date)
  } catch {
    return date.toISOString().slice(0, 10)
  }
}

function previousDateKey(key: string): string {
  const date = new Date(`${key}T12:00:00Z`)
  if (!Number.isFinite(date.getTime())) return ''
  date.setUTCDate(date.getUTCDate() - 1)
  return date.toISOString().slice(0, 10)
}

export function addCoins(jid: string, amount: number, reason = '') {
  return mutateAccount(jid, account => {
    account.coins = Math.max(0, account.coins + Math.floor(Number(amount) || 0))
    return { coins: account.coins, reason }
  })
}

export function transferCoins(fromJid: string, toJid: string, amount: number) {
  const store = load()
  const fromId = String(fromJid || '').trim()
  const toId = String(toJid || '').trim()
  const value = Math.floor(Number(amount) || 0)
  if (!fromId || !toId) return { ok: false, error: 'Usuario inválido.' }
  if (fromId === toId) return { ok: false, error: 'No puedes transferirte monedas a ti mismo.' }
  if (!Number.isFinite(value) || value <= 0) {
    return { ok: false, error: 'La cantidad debe ser un número entero mayor que cero.' }
  }
  if (!store.users[fromId]) store.users[fromId] = newAccount(fromId)
  if (!store.users[toId]) store.users[toId] = newAccount(toId)
  const from = normalizeAccount(store.users[fromId], fromId)
  const to = normalizeAccount(store.users[toId], toId)
  store.users[fromId] = from
  store.users[toId] = to
  if (from.coins < value) {
    return { ok: false, error: `No tienes suficientes monedas. Saldo: ${from.coins}.` }
  }
  from.coins -= value
  to.coins += value
  const timestamp = new Date().toISOString()
  from.updatedAt = timestamp
  to.updatedAt = timestamp
  save()
  return { ok: true, from: from.coins, to: to.coins, amount: value }
}

export function claimDaily(jid: string) {
  const account = getAccount(jid)
  const today = dateKey()
  if (account.lastDaily === today) {
    return { ok: false, error: 'Ya reclamaste tu recompensa diaria hoy.', account }
  }
  const streak = account.lastDaily === previousDateKey(today) ? account.dailyStreak + 1 : 1
  const base = 100 + Math.min(7, streak - 1) * 25
  const levelBonus = (levelFromXp(account.xp) - 1) * 5
  const coins = base + levelBonus
  const xp = 20 + streak * 2
  mutateAccount(jid, current => {
    current.coins += coins
    current.xp += xp
    current.lastDaily = today
    current.dailyStreak = streak
  })
  return { ok: true, coins, xp, streak, today, account: getAccount(jid) }
}

const workPhrases = [
  'repartiste pedidos por la ciudad',
  'arreglaste una tubería a medianoche',
  'vendiste garrafones de agua',
  'ayudaste en una cocina popular',
  'recolectaste minerales en la montaña',
  'cuidaste jardines del vecindario',
  'tradujiste documentos antiguos',
  'entrenaste a un grupo de novatos',
]

export function work(jid: string, now = Date.now()) {
  const account = getAccount(jid)
  const cooldown = 30 * 60_000
  const remaining = account.lastWork + cooldown - now
  if (remaining > 0) {
    return { ok: false, error: 'Todavía estás cansado.', remaining, account }
  }
  const xp = 8 + Math.floor(Math.random() * 8)
  const coins = 25 + Math.floor(Math.random() * 46) + (levelFromXp(account.xp) - 1) * 3
  const phrase = workPhrases[Math.floor(Math.random() * workPhrases.length)]
  mutateAccount(jid, current => {
    current.coins += coins
    current.xp += xp
    current.lastWork = now
  })
  return { ok: true, coins, xp, phrase, account: getAccount(jid) }
}

export function topAccounts(limit = 10) {
  const max = Math.max(1, Math.min(25, Math.floor(Number(limit) || 10)))
  return allAccounts()
    .filter(account => account.coins > 0)
    .sort((left, right) => right.coins - left.coins || right.xp - left.xp)
    .slice(0, max)
}

export function depositCoins(jid: string, amount: number) {
  const value = Math.floor(Number(amount) || 0)
  if (!Number.isFinite(value) || value <= 0) {
    return { ok: false as const, error: 'La cantidad debe ser un número entero mayor que cero.' }
  }
  return mutateAccount(jid, account => {
    if (account.coins < value) {
      return {
        ok: false as const,
        error: `No tienes suficientes monedas. Cartera: ${account.coins}.`,
        account,
      }
    }
    account.coins -= value
    account.bank += value
    return { ok: true as const, amount: value, account }
  })
}

export function withdrawCoins(jid: string, amount: number) {
  const value = Math.floor(Number(amount) || 0)
  if (!Number.isFinite(value) || value <= 0) {
    return { ok: false as const, error: 'La cantidad debe ser un número entero mayor que cero.' }
  }
  return mutateAccount(jid, account => {
    if (account.bank < value) {
      return {
        ok: false as const,
        error: `No tienes suficientes monedas en el banco. Banco: ${account.bank}.`,
        account,
      }
    }
    account.bank -= value
    account.coins += value
    return { ok: true as const, amount: value, account }
  })
}

export function totalWealth(account: Account): number {
  return Math.max(0, account.coins) + Math.max(0, account.bank)
}

export function topWealth(limit = 10) {
  const max = Math.max(1, Math.min(25, Math.floor(Number(limit) || 10)))
  return allAccounts()
    .filter(account => totalWealth(account) > 0)
    .sort((left, right) => totalWealth(right) - totalWealth(left) || right.xp - left.xp)
    .slice(0, max)
}

export function addShards(jid: string, amount: number) {
  return mutateAccount(jid, account => {
    account.shards += Math.max(0, Math.floor(Number(amount) || 0))
    return account.shards
  })
}

export function formatCoins(amount: number): string {
  return new Intl.NumberFormat('es-ES').format(Math.max(0, Math.floor(Number(amount) || 0)))
}

export function formatRemaining(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000))
  const minutes = Math.floor(total / 60)
  const seconds = total % 60
  if (minutes >= 60) {
    const hours = Math.floor(minutes / 60)
    return `${hours}h ${minutes % 60}m`
  }
  if (minutes > 0) return `${minutes}m ${seconds}s`
  return `${seconds}s`
}

process.once('exit', () => {
  try {
    save()
  } catch {}
})
