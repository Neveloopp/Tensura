import {
  allAccounts,
  formatCoins,
  getAccount,
  mutateAccount,
  type Account,
} from './economy.ts'
import {
  RARITIES,
  RARITY_ORDER,
  cardById,
  ensureRoster,
  gachaInfo,
  ownedCards,
  type Card,
} from './gacha.ts'

export const CARD_PRICES = {
  comun: 150,
  rara: 350,
  epica: 900,
  legendaria: 2200,
} as const

export const CARD_SELL = {
  comun: 60,
  rara: 150,
  epica: 400,
  legendaria: 1000,
} as const

const SPAWN_TTL = 90_000
const SPAWN_COOLDOWN = 10_000
const spawns = new Map<string, { cardId: string; by: string; expiresAt: number }>()
const cooldowns = new Map<string, number>()

function normalizeQuery(value: string) {
  return String(value || '').trim().toLowerCase()
}

function findCard(query: string, pool = gachaInfo()): Card | null {
  const clean = normalizeQuery(query)
  if (!clean) return null
  return (
    pool.find(card => card.id === clean) ||
    pool.find(card => card.name.toLowerCase() === clean) ||
    pool.find(card => card.name.toLowerCase().includes(clean)) ||
    null
  )
}

function removeOne(account: Account, cardId: string) {
  const current = account.inventory[cardId] || 0
  if (current <= 1) delete account.inventory[cardId]
  else account.inventory[cardId] = current - 1
  if (account.activeCard === cardId && !account.inventory[cardId]) {
    account.activeCard = Object.keys(account.inventory)[0] || ''
  }
}

function addOne(account: Account, card: Card) {
  const owned = account.inventory[card.id] || 0
  account.inventory[card.id] = owned + 1
  if (!account.activeCard) account.activeCard = card.id
  return { duplicate: owned > 0, shards: owned > 0 ? RARITIES[card.rarity].shards : 0 }
}

export async function spawnCard(chat: string, jid: string, query = '') {
  await ensureRoster()
  const pool = gachaInfo()
  if (!pool.length) return { ok: false as const, error: 'No hay personajes disponibles en el catálogo.' }

  const key = `${chat}:${jid}`
  const now = Date.now()
  const wait = (cooldowns.get(key) || 0) - now
  if (wait > 0) {
    return { ok: false as const, error: `Espera ${Math.ceil(wait / 1000)}s antes de volver a invocar.` }
  }

  const existing = spawns.get(chat)
  if (existing && existing.expiresAt > now) {
    const card = cardById(existing.cardId)
    if (card) {
      return {
        ok: false as const,
        error: `Ya hay un personaje esperando reclamo: ${card.name}. Usa #claim.`,
      }
    }
  }

  const card = query ? findCard(query, pool) : pool[Math.floor(Math.random() * pool.length)]
  if (!card) return { ok: false as const, error: 'Ese personaje no existe en el catálogo.' }

  cooldowns.set(key, now + SPAWN_COOLDOWN)
  spawns.set(chat, { cardId: card.id, by: jid, expiresAt: now + SPAWN_TTL })
  return { ok: true as const, card, expiresAt: now + SPAWN_TTL }
}

export function claimCard(chat: string, jid: string) {
  const pending = spawns.get(chat)
  if (!pending || pending.expiresAt <= Date.now()) {
    spawns.delete(chat)
    return { ok: false as const, error: 'No hay ningún personaje esperando reclamo. Usa #rollwaifu.' }
  }
  const card = cardById(pending.cardId)
  if (!card) {
    spawns.delete(chat)
    return { ok: false as const, error: 'El personaje ya no está disponible en el catálogo.' }
  }

  const result = mutateAccount(jid, account => {
    const added = addOne(account, card)
    if (added.shards) account.shards += added.shards
    return { ...added, account }
  })
  spawns.delete(chat)
  return { ok: true as const, card, duplicate: result.duplicate, shards: result.shards, account: result.account }
}

export function harem(jid: string) {
  const owned = ownedCards(jid)
  const account = getAccount(jid)
  const unique = owned.length
  const copies = owned.reduce((total, item) => total + item.count, 0)
  const power = owned.reduce((total, item) => total + item.card.power * item.count, 0)
  return { owned, account, unique, copies, power, active: account.activeCard ? cardById(account.activeCard) : null }
}

export async function shop(page = 1, limit = 18) {
  await ensureRoster()
  const size = Math.max(1, Math.min(30, Math.floor(Number(limit) || 18)))
  const pages = Math.max(1, Math.ceil(gachaInfo().length / size))
  const current = Math.max(1, Math.min(pages, Math.floor(Number(page) || 1)))
  const cards = [...gachaInfo()]
    .sort(
      (left, right) =>
        RARITY_ORDER.indexOf(left.rarity) - RARITY_ORDER.indexOf(right.rarity) ||
        right.power - left.power ||
        left.name.localeCompare(right.name)
    )
    .slice((current - 1) * size, current * size)
  return { cards, page: current, pages, total: gachaInfo().length, size }
}

export function buyCard(jid: string, query: string) {
  const card = findCard(query)
  if (!card) return { ok: false as const, error: 'Ese personaje no existe en el catálogo.' }
  const price = CARD_PRICES[card.rarity]
  return mutateAccount(jid, account => {
    if (account.coins < price) {
      return { ok: false as const, error: `Necesitas ${formatCoins(price)} TC para comprar a ${card.name}.`, account }
    }
    account.coins -= price
    const added = addOne(account, card)
    if (added.shards) account.shards += added.shards
    return { ok: true as const, card, price, duplicate: added.duplicate, shards: added.shards, account }
  })
}

export function sellCard(jid: string, query: string) {
  const card = findCard(query, ownedCards(jid).map(item => item.card))
  if (!card) return { ok: false as const, error: 'No tienes esa carta en tu colección.' }
  const price = CARD_SELL[card.rarity]
  return mutateAccount(jid, account => {
    if (!(account.inventory[card.id] > 0)) {
      return { ok: false as const, error: 'No tienes esa carta en tu colección.', account }
    }
    removeOne(account, card.id)
    account.coins += price
    return { ok: true as const, card, price, account }
  })
}

export function tradeCards(fromJid: string, toJid: string, fromQuery: string, toQuery: string) {
  if (!toJid) return { ok: false as const, error: 'Indica a quién quieres intercambiarle una carta.' }
  if (fromJid === toJid) return { ok: false as const, error: 'No puedes intercambiar contigo mismo.' }
  const fromOwned = ownedCards(fromJid)
  const toOwned = ownedCards(toJid)
  const fromCard = findCard(fromQuery, fromOwned.map(item => item.card))
  const toCard = findCard(toQuery, toOwned.map(item => item.card))
  if (!fromCard) return { ok: false as const, error: 'No tienes la primera carta en tu colección.' }
  if (!toCard) return { ok: false as const, error: 'La otra persona no tiene la segunda carta en su colección.' }

  mutateAccount(fromJid, account => {
    removeOne(account, fromCard.id)
    const added = addOne(account, toCard)
    if (added.shards) account.shards += added.shards
  })
  mutateAccount(toJid, account => {
    removeOne(account, toCard.id)
    const added = addOne(account, fromCard)
    if (added.shards) account.shards += added.shards
  })

  return { ok: true as const, fromCard, toCard, from: getAccount(fromJid), to: getAccount(toJid) }
}

export function topHarems(limit = 10) {
  const max = Math.max(1, Math.min(25, Math.floor(Number(limit) || 10)))
  return allAccounts()
    .map(account => {
      const owned = Object.entries(account.inventory)
        .map(([id, count]) => ({ card: cardById(id), count }))
        .filter((item): item is { card: Card; count: number } => Boolean(item.card))
      return {
        account,
        unique: owned.length,
        copies: owned.reduce((total, item) => total + item.count, 0),
        power: owned.reduce((total, item) => total + item.card.power * item.count, 0),
      }
    })
    .filter(item => item.unique > 0)
    .sort((left, right) => right.unique - left.unique || right.power - left.power || right.copies - left.copies)
    .slice(0, max)
}

