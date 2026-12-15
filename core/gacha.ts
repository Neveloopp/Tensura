import fs from 'fs'
import path from 'path'
import botConfig from '../settings.ts'
import { getAccount, mutateAccount, type Account } from './economy.ts'

export type Rarity = 'comun' | 'rara' | 'epica' | 'legendaria'

export type Card = {
  id: string
  name: string
  anime: string
  gender: string
  description: string
  image: string
  url: string
  rarity: Rarity
  power: number
}

export const RARITY_ORDER: Rarity[] = ['legendaria', 'epica', 'rara', 'comun']

export const RARITIES: Record<Rarity, { label: string; icon: string; shards: number }> = {
  comun: { label: 'Común', icon: '⚪', shards: 10 },
  rara: { label: 'Rara', icon: '🔷', shards: 30 },
  epica: { label: 'Épica', icon: '🟣', shards: 90 },
  legendaria: { label: 'Legendaria', icon: '🟡', shards: 250 },
}

const SOURCE_FILE = path.resolve('data/gacha-characters.json')
const CACHE_FILE = path.resolve('database/gacha-characters.json')
const API_BASE = String(botConfig.api.raylais.url || 'https://app.raylais.cc.cd').replace(/\/+$/, '')
const API_KEY = String(botConfig.api.raylais.key || '')
const MIN_ROSTER = 24
const ADULT_WORDS = /hentai|adult|nsfw|18\+|ecchi|oppai|\bero\b|eroge|porn|ryoujoku|chikan|choukyou|haramase/i

let roster: Card[] = []

function normalizeCard(raw: any): Card | null {
  const id = String(raw?.id || '').trim()
  const name = String(raw?.name || '').trim()
  if (!id || !name) return null
  const rarity: Rarity = ['comun', 'rara', 'epica', 'legendaria'].includes(raw?.rarity)
    ? raw.rarity
    : 'comun'
  return {
    id,
    name,
    anime: String(raw?.anime || raw?.anime_name || 'Anime'),
    gender: String(raw?.gender || ''),
    description: String(raw?.description || ''),
    image: String(raw?.image || ''),
    url: String(raw?.url || ''),
    rarity,
    power: Math.max(1, Math.floor(Number(raw?.power) || 50)),
  }
}

function loadFile(file: string): Card[] {
  try {
    if (!fs.existsSync(file)) return []
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
    const list = Array.isArray(parsed) ? parsed : parsed?.characters
    if (!Array.isArray(list)) return []
    return list.map(normalizeCard).filter((card): card is Card => Boolean(card))
  } catch {
    return []
  }
}

function loadRoster() {
  const cache = loadFile(CACHE_FILE)
  const source = loadFile(SOURCE_FILE)
  const merged = new Map<string, Card>()
  for (const card of [...source, ...cache]) merged.set(card.id, card)
  roster = [...merged.values()]
}

function saveCache() {
  try {
    fs.mkdirSync(path.dirname(CACHE_FILE), { recursive: true })
    const tmp = `${CACHE_FILE}.${process.pid}.tmp`
    fs.writeFileSync(
      tmp,
      JSON.stringify(
        { version: 1, source: 'Raylais ACDB', updatedAt: new Date().toISOString(), characters: roster },
        null,
        2
      ),
      'utf8'
    )
    fs.renameSync(tmp, CACHE_FILE)
  } catch {}
}

loadRoster()

function rarityFor(id: string): Rarity {
  const value = Number(String(id).replace(/\D/g, '')) % 100
  if (value < 3) return 'legendaria'
  if (value < 15) return 'epica'
  if (value < 45) return 'rara'
  return 'comun'
}

function powerFor(id: string, rarity: Rarity): number {
  const base = { comun: 40, rara: 60, epica: 82, legendaria: 115 }[rarity]
  return base + (Number(String(id).replace(/\D/g, '')) % 17)
}

function cardFromAcbd(raw: any): Card | null {
  const character = raw?.character || raw
  const id = String(character?.id || '').trim()
  const name = String(character?.name || '').trim()
  const anime = String(character?.anime_name || character?.anime || 'Anime')
  const description = String(character?.description || '')
  if (!id || !name) return null
  if (ADULT_WORDS.test(`${name} ${anime} ${description}`)) return null
  const rarity = rarityFor(id)
  return {
    id,
    name,
    anime,
    gender: String(character?.gender || ''),
    description,
    image: String(character?.image || ''),
    url: String(character?.url || ''),
    rarity,
    power: powerFor(id, rarity),
  }
}

async function fetchRandom(): Promise<Card | null> {
  if (!API_KEY) return null
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(`${API_BASE}/api/acdb/random?full=0`, {
        headers: { 'x-api-key': API_KEY },
        signal: AbortSignal.timeout(12_000),
      })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      return cardFromAcbd(await res.json())
    } catch {
      await new Promise(resolve => setTimeout(resolve, 300))
    }
  }
  return null
}

export async function refreshRoster(count = 10, rounds = 8): Promise<number> {
  if (!API_KEY) return roster.length
  const target = Math.max(0, Math.min(60, Math.floor(Number(count) || 10)))
  let round = 0
  while (round < rounds && target > 0) {
    round += 1
    const batch = await Promise.all(Array.from({ length: 5 }, () => fetchRandom()))
    let added = 0
    for (const card of batch) {
      if (!card || roster.some(item => item.id === card.id)) continue
      roster.push(card)
      added += 1
      if (added >= target) break
    }
    if (added > 0) saveCache()
    if (added >= target) break
  }
  return roster.length
}

export async function ensureRoster(): Promise<Card[]> {
  if (roster.length < MIN_ROSTER) await refreshRoster(MIN_ROSTER - roster.length, 10)
  return roster
}

export function cardById(id: string): Card | null {
  return roster.find(card => card.id === id) || null
}

export function cardLabel(card: Card): string {
  return `${RARITIES[card.rarity].icon} ${card.name} · ${RARITIES[card.rarity].label} · ${card.anime} · Poder ${card.power}`
}

function rollRarity(account: Account): Rarity {
  let rarity: Rarity
  if (account.pity >= 79) {
    rarity = 'legendaria'
  } else if (account.epicPity >= 9) {
    rarity = 'epica'
  } else {
    const roll = Math.random() * 100
    if (roll < 3) rarity = 'legendaria'
    else if (roll < 15) rarity = 'epica'
    else if (roll < 45) rarity = 'rara'
    else rarity = 'comun'
  }

  if (rarity === 'legendaria') {
    account.pity = 0
    account.epicPity = 0
  } else if (rarity === 'epica') {
    account.pity += 1
    account.epicPity = 0
  } else {
    account.pity += 1
    account.epicPity += 1
  }
  return rarity
}

function pickCard(rarity: Rarity): Card | null {
  const pool = roster.filter(card => card.rarity === rarity)
  const source = pool.length ? pool : roster
  if (!source.length) return null
  return source[Math.floor(Math.random() * source.length)]
}

export type PullResult = {
  ok: boolean
  error?: string
  results?: Array<{ card: Card; duplicate: boolean; shards: number }>
  cost?: number
  account?: Account
}

export async function pull(jid: string, count = 1): Promise<PullResult> {
  const amount = count === 10 ? 10 : count === 1 ? 1 : 0
  if (!amount) return { ok: false, error: 'Solo puedes invocar 1 o 10 cartas.' }
  await ensureRoster()
  if (!roster.length) {
    return {
      ok: false,
      error: 'No hay personajes disponibles. Configura la key de Raylais e intenta de nuevo.',
    }
  }
  const cost = amount === 10 ? 900 : 100

  return mutateAccount<PullResult>(jid, account => {
    if (account.coins < cost) {
      return {
        ok: false,
        error: `Necesitas ${cost} Tensura Coins para esa invocación.`,
        account,
      }
    }

    account.coins -= cost
    account.pulls += amount
    const results: Array<{ card: Card; duplicate: boolean; shards: number }> = []

    for (let index = 0; index < amount; index++) {
      const card = pickCard(rollRarity(account))
      if (!card) break
      const owned = account.inventory[card.id] || 0
      const duplicate = owned > 0
      account.inventory[card.id] = owned + 1
      const shards = duplicate ? RARITIES[card.rarity].shards : 0
      if (shards) account.shards += shards
      if (!account.activeCard) account.activeCard = card.id
      results.push({ card, duplicate, shards })
    }

    return { ok: true, cost, results, account }
  })
}

export function ownedCards(jid: string): Array<{ card: Card; count: number }> {
  const account = getAccount(jid)
  return Object.entries(account.inventory)
    .map(([id, count]) => ({ card: cardById(id), count }))
    .filter((item): item is { card: Card; count: number } => Boolean(item.card) && item.count > 0)
    .sort(
      (left, right) =>
        RARITY_ORDER.indexOf(left.card.rarity) - RARITY_ORDER.indexOf(right.card.rarity) ||
        right.card.power - left.card.power
    )
}

export function equip(jid: string, query: string) {
  const clean = String(query || '').trim().toLowerCase()
  if (!clean) return { ok: false, error: 'Indica el nombre o id de una carta.' }
  const owned = ownedCards(jid)
  const match =
    owned.find(item => item.card.id === clean) ||
    owned.find(item => item.card.name.toLowerCase() === clean) ||
    owned.find(item => item.card.name.toLowerCase().includes(clean))
  if (!match) return { ok: false, error: 'No tienes esa carta en tu colección.' }
  mutateAccount(jid, current => {
    current.activeCard = match.card.id
  })
  return { ok: true, card: match.card, account: getAccount(jid) }
}

export function gachaInfo() {
  return roster
}
