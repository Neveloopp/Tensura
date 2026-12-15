import { addCoins, setAccountName } from './economy.ts'
import { recordUnoGame } from './unoStats.ts'
import { jidNumber, normalizeJid } from './utils.ts'

type Color = 'rojo' | 'amarillo' | 'verde' | 'azul'
type CardColor = Color | 'negro'

type Card = {
  color: CardColor
  value: string
  id: number
}

type Player = {
  jid: string
  name: string
  hand: Card[]
}

type Game = {
  chat: string
  host: string
  players: Player[]
  deck: Card[]
  discard: Card[]
  currentColor: Color
  current: number
  direction: 1 | -1
  started: boolean
  drew: boolean
  createdAt: number
}

export type UnoResponse = {
  ok: boolean
  text: string
  privateText?: string
  mentions?: string[]
}

const COLORS: Color[] = ['rojo', 'amarillo', 'verde', 'azul']
const COLOR_LABEL: Record<CardColor, string> = {
  rojo: 'Rojo',
  amarillo: 'Amarillo',
  verde: 'Verde',
  azul: 'Azul',
  negro: 'Negro',
}
const COLOR_ICON: Record<CardColor, string> = {
  rojo: '🟥',
  amarillo: '🟨',
  verde: '🟩',
  azul: '🟦',
  negro: '⬛',
}
const VALUE_LABEL: Record<string, string> = {
  skip: 'Salta',
  reverse: 'Reversa',
  draw2: '+2',
  wild: 'Comodín',
  wild4: '+4',
}
const VALUE_ALIASES: Record<string, string> = {
  '+2': 'draw2',
  '2+': 'draw2',
  mas2: 'draw2',
  toma2: 'draw2',
  draw2: 'draw2',
  '+4': 'wild4',
  '4+': 'wild4',
  mas4: 'wild4',
  toma4: 'wild4',
  draw4: 'wild4',
  wild4: 'wild4',
  comodin4: 'wild4',
  rev: 'reverse',
  reversa: 'reverse',
  reverse: 'reverse',
  retorno: 'reverse',
  volver: 'reverse',
  skip: 'skip',
  salta: 'skip',
  saltar: 'skip',
  bloqueo: 'skip',
  pierde: 'skip',
  comodin: 'wild',
  wild: 'wild',
  cambia: 'wild',
  cambiacolor: 'wild',
}
const COLOR_ALIASES: Record<string, Color> = {
  rojo: 'rojo',
  red: 'rojo',
  r: 'rojo',
  azul: 'azul',
  blue: 'azul',
  a: 'azul',
  verde: 'verde',
  green: 'verde',
  v: 'verde',
  amarillo: 'amarillo',
  amarilla: 'amarillo',
  yellow: 'amarillo',
  y: 'amarillo',
}

const games = new Map<string, Game>()
let nextCardId = 1
const MAX_PLAYERS = 8
const REWARD = 150

function normalizeText(value: string): string {
  return String(value || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
}

function makeCard(color: CardColor, value: string): Card {
  return { color, value, id: nextCardId++ }
}

function makeDeck(): Card[] {
  const deck: Card[] = []
  for (const color of COLORS) {
    deck.push(makeCard(color, '0'))
    for (let number = 1; number <= 9; number++) {
      deck.push(makeCard(color, String(number)), makeCard(color, String(number)))
    }
    for (const value of ['skip', 'reverse', 'draw2']) {
      deck.push(makeCard(color, value), makeCard(color, value))
    }
  }
  for (let index = 0; index < 4; index++) {
    deck.push(makeCard('negro', 'wild'), makeCard('negro', 'wild4'))
  }
  return shuffle(deck)
}

function shuffle<T>(items: T[]): T[] {
  const list = [...items]
  for (let index = list.length - 1; index > 0; index--) {
    const target = Math.floor(Math.random() * (index + 1))
    ;[list[index], list[target]] = [list[target], list[index]]
  }
  return list
}

function cardText(card: Card): string {
  return `${COLOR_ICON[card.color]} ${VALUE_LABEL[card.value] || card.value}`
}

function topCard(game: Game): Card {
  return game.discard[game.discard.length - 1]
}

function mention(player: Player): string {
  return `@${jidNumber(player.jid)}`
}

function playerByJid(game: Game, jid: string): Player | undefined {
  const target = normalizeJid(jid)
  return game.players.find(player => player.jid === target)
}

function currentPlayer(game: Game): Player {
  return game.players[game.current]
}

function lobbyText(game: Game): string {
  const names = game.players.map((player, index) => `${index + 1}. ${player.name || jidNumber(player.jid)} ${mention(player)}`)
  return [
    '╭─〔 🃏 UNO · SALA 〕',
    `│ ➛ Anfitrión: ${mention(playerByJid(game, game.host) || game.players[0])}`,
    `│ ➛ Jugadores: ${game.players.length}/${MAX_PLAYERS}`,
    ...names.map(line => `│ ${line}`),
    '│',
    '│ ➛ #uno unirse',
    '│ ➛ #uno start (anfitrión)',
    '│ ➛ #uno salir',
    '╰────────────',
  ].join('\n')
}

function tableText(game: Game): string {
  const top = topCard(game)
  const turn = currentPlayer(game)
  const counts = game.players
    .map(player => `${player.name || jidNumber(player.jid)}: ${player.hand.length}`)
    .join(' · ')
  return [
    '╭─〔 🃏 UNO 〕',
    `│ ➛ Mesa: ${cardText(top)}`,
    `│ ➛ Color activo: ${COLOR_ICON[game.currentColor]} ${COLOR_LABEL[game.currentColor]}`,
    `│ ➛ Turno: ${mention(turn)}`,
    `│ ➛ Sentido: ${game.direction === 1 ? '↻' : '↺'}`,
    `│ ➛ Cartas: ${counts}`,
    '│',
    '│ ➛ #uno jugar <carta>',
    '│ ➛ #uno robar | #uno pasar',
    '│ ➛ #uno mano',
    '╰────────────',
  ].join('\n')
}

function handText(game: Game, player: Player): string {
  const cards = player.hand.map((card, index) => `${index + 1}. ${cardText(card)}`)
  return [
    `🃏 *Tu mano* (${player.hand.length} cartas)`,
    ...cards.slice(0, 30),
    player.hand.length > 30 ? `… y ${player.hand.length - 30} más.` : '',
    '',
    'Juega con: #uno jugar <carta>',
    'Ejemplo: #uno jugar rojo 7 · #uno jugar +2 · #uno jugar comodín azul',
  ]
    .filter(Boolean)
    .join('\n')
}

function drawFromDeck(game: Game): Card | null {
  if (!game.deck.length) {
    const top = game.discard.pop()
    if (!top || game.discard.length < 2) {
      if (top) game.discard.push(top)
      return null
    }
    game.deck = shuffle(game.discard)
    game.discard = [top]
  }
  return game.deck.pop() || null
}

function isPlayable(game: Game, card: Card): boolean {
  if (card.color === 'negro') return true
  if (card.color === game.currentColor) return true
  return card.value === topCard(game).value
}

function chooseColor(query: string): Color {
  const tokens = normalizeText(query).split(/\s+/)
  for (const token of tokens) {
    const color = COLOR_ALIASES[token]
    if (color) return color
  }
  return COLORS[Math.floor(Math.random() * COLORS.length)]
}

function parseCardQuery(query: string): { color?: CardColor; value?: string } {
  const clean = normalizeText(query)
  const tokens = clean.split(/[\s,]+/).filter(Boolean)
  let color: CardColor | undefined
  let value: string | undefined
  for (const token of tokens) {
    const foundColor = COLOR_ALIASES[token]
    if (foundColor) {
      color = foundColor
      continue
    }
    if (/^[0-9]$/.test(token)) {
      value = token
      continue
    }
    const alias = VALUE_ALIASES[token]
    if (alias) value = alias
  }
  if (!value) {
    const numeric = /(\+?[0-9])/.exec(clean)
    if (numeric && /^[0-9]$/.test(numeric[1])) value = numeric[1]
  }
  return { color, value }
}

function resolvePlayableCard(
  game: Game,
  player: Player,
  query: string
): { card?: Card; error?: string; color?: Color } {
  const parsed = parseCardQuery(query)
  if (!parsed.value && !parsed.color) {
    return {
      error:
        'No entendí la carta. Ejemplos: rojo 7, azul +2, verde reversa, comodín rojo, +4 azul.',
    }
  }

  const matches = player.hand.filter(card => {
    if (parsed.value && card.value !== parsed.value) return false
    if (parsed.color) {
      if (card.color !== 'negro' && card.color !== parsed.color) return false
    }
    return true
  })

  if (!matches.length) {
    return { error: 'No tienes esa carta en la mano.' }
  }

  const playable = matches.filter(card => isPlayable(game, card))
  if (!playable.length) {
    return {
      error: `Esa carta no coincide con la mesa (${cardText(topCard(game))} / color ${COLOR_LABEL[game.currentColor]}).`,
    }
  }
  if (playable.length > 1) {
    return {
      error: `Hay varias cartas que coinciden: ${playable
        .slice(0, 8)
        .map(card => cardText(card))
        .join(' · ')}. Indica el color.`,
    }
  }

  const card = playable[0]
  const color = card.color === 'negro' ? chooseColor(query) : card.color
  return { card, color }
}

function advance(game: Game, steps = 1) {
  const total = game.players.length
  game.current = ((game.current + game.direction * steps) % total + total) % total
  game.drew = false
}

function winnerText(game: Game, player: Player): string {
  setAccountName(player.jid, player.name)
  recordUnoGame(game.chat, game.players.map(item => ({ jid: item.jid, name: item.name })), player.jid)
  const reward = addCoins(player.jid, REWARD, 'UNO')
  return [
    `🏆 ¡${mention(player)} ganó la partida de UNO!`,
    `➕ Recompensa: *${REWARD} Tensura Coins*`,
    `➛ Saldo: *${reward.coins}*`,
  ].join('\n')
}

function endGame(chat: string) {
  games.delete(chat)
}

function requireGame(chat: string): Game | null {
  return games.get(chat) || null
}

function requireTurn(game: Game, sender: string): Player | null {
  const player = playerByJid(game, sender)
  if (!player) return null
  return currentPlayer(game).jid === player.jid ? player : null
}

export function handleUno(input: {
  chat: string
  sender: string
  name: string
  args: string[]
  isOwner?: boolean
}): UnoResponse {
  const chat = normalizeJid(input.chat)
  const sender = normalizeJid(input.sender)
  const name = String(input.name || '').trim().slice(0, 60) || jidNumber(sender)
  const args = input.args.map(arg => String(arg || '')).filter(Boolean)
  const sub = normalizeText(args[0] || '')
  let game = requireGame(chat)

  const createLobby = (): UnoResponse => {
    const lobby: Game = {
      chat,
      host: sender,
      players: [{ jid: sender, name, hand: [] }],
      deck: [],
      discard: [],
      currentColor: 'rojo',
      current: 0,
      direction: 1,
      started: false,
      drew: false,
      createdAt: Date.now(),
    }
    games.set(chat, lobby)
    return {
      ok: true,
      text: lobbyText(lobby),
      mentions: lobby.players.map(player => player.jid),
    }
  }

  if (!game) {
    if (!sub || ['crear', 'nuevo', 'nueva'].includes(sub)) return createLobby()
    return { ok: false, text: 'No hay una partida de UNO activa. Usa #uno para crear una sala.' }
  }

  if (!sub) {
    return game.started
      ? { ok: true, text: tableText(game), mentions: [currentPlayer(game).jid] }
      : { ok: true, text: lobbyText(game), mentions: game.players.map(player => player.jid) }
  }

  if (sub === 'unirse' || sub === 'join' || sub === 'entrar') {
    if (game.started) return { ok: false, text: 'La partida ya comenzó. Espera a la siguiente.' }
    if (playerByJid(game, sender)) return { ok: false, text: 'Ya estás en la sala.' }
    if (game.players.length >= MAX_PLAYERS) return { ok: false, text: 'La sala está llena.' }
    game.players.push({ jid: sender, name, hand: [] })
    return {
      ok: true,
      text: `✅ ${mention(game.players[game.players.length - 1])} se unió a UNO.\n\n${lobbyText(game)}`,
      mentions: game.players.map(player => player.jid),
    }
  }

  if (sub === 'salir' || sub === 'leave') {
    if (game.started) return { ok: false, text: 'No puedes salir con la partida en curso.' }
    const index = game.players.findIndex(player => player.jid === sender)
    if (index < 0) return { ok: false, text: 'No estás en la sala.' }
    game.players.splice(index, 1)
    if (!game.players.length) {
      endGame(chat)
      return { ok: true, text: 'La sala quedó vacía y se cerró.' }
    }
    if (game.host === sender) game.host = game.players[0].jid
    return {
      ok: true,
      text: `👋 Saliste de la sala.\n\n${lobbyText(game)}`,
      mentions: game.players.map(player => player.jid),
    }
  }

  if (sub === 'start' || sub === 'iniciar' || sub === 'comenzar') {
    if (game.started) return { ok: false, text: 'La partida ya está en curso.' }
    if (sender !== game.host && !input.isOwner) {
      return { ok: false, text: 'Solo el anfitrión puede iniciar la partida.' }
    }
    if (game.players.length < 2) {
      return { ok: false, text: 'Necesitas al menos 2 jugadores para iniciar UNO.' }
    }

    game.started = true
    game.deck = makeDeck()
    for (let round = 0; round < 7; round++) {
      for (const player of game.players) {
        const card = game.deck.pop()
        if (card) player.hand.push(card)
      }
    }

    let first = game.deck.pop()
    while (first && (first.color === 'negro' || ['skip', 'reverse', 'draw2'].includes(first.value))) {
      game.deck.unshift(first)
      first = game.deck.pop()
    }
    if (!first) {
      first = makeCard('rojo', '0')
    }
    game.discard = [first]
    game.currentColor = first.color === 'negro' ? COLORS[Math.floor(Math.random() * COLORS.length)] : first.color
    game.current = 0
    game.direction = 1
    game.drew = false

    return {
      ok: true,
      text: [
        '🃏 *¡Comienza UNO!*',
        `➛ Mesa inicial: ${cardText(first)}`,
        `➛ Color: ${COLOR_ICON[game.currentColor]} ${COLOR_LABEL[game.currentColor]}`,
        `➛ Turno: ${mention(currentPlayer(game))}`,
        '',
        tableText(game),
      ].join('\n'),
      mentions: game.players.map(player => player.jid),
    }
  }

  if (sub === 'cancelar' || sub === 'cancel') {
    if (sender !== game.host && !input.isOwner) {
      return { ok: false, text: 'Solo el anfitrión puede cancelar la sala.' }
    }
    endGame(chat)
    return { ok: true, text: '🧹 Sala de UNO cancelada.' }
  }

  if (sub === 'fin' || sub === 'terminar' || sub === 'end') {
    if (sender !== game.host && !input.isOwner) {
      return { ok: false, text: 'Solo el anfitrión puede terminar la partida.' }
    }
    endGame(chat)
    return { ok: true, text: '🛑 Partida de UNO terminada sin ganador.' }
  }

  if (!game.started) {
    return {
      ok: true,
      text: lobbyText(game),
      mentions: game.players.map(player => player.jid),
    }
  }

  const player = playerByJid(game, sender)
  if (!player) return { ok: false, text: 'No estás jugando esta partida.' }

  if (sub === 'mesa' || sub === 'table' || sub === 'ver') {
    return {
      ok: true,
      text: tableText(game),
      mentions: [currentPlayer(game).jid],
    }
  }

  if (sub === 'mano' || sub === 'hand' || sub === 'cartas') {
    return {
      ok: true,
      text: '📬 Te envié tu mano por privado.',
      privateText: handText(game, player),
    }
  }

  if (sub === 'robar' || sub === 'draw' || sub === 'tomar') {
    if (currentPlayer(game).jid !== player.jid) {
      return { ok: false, text: `No es tu turno. Le toca a ${mention(currentPlayer(game))}.`, mentions: [currentPlayer(game).jid] }
    }
    if (game.drew) return { ok: false, text: 'Ya robaste este turno. Juega la carta o usa #uno pasar.' }
    const card = drawFromDeck(game)
    if (!card) return { ok: false, text: 'No quedan cartas para robar. Usa #uno pasar.' }
    player.hand.push(card)
    game.drew = true

    if (isPlayable(game, card)) {
      return {
        ok: true,
        text: `🃏 Robaste ${cardText(card)}. Es jugable: usa #uno jugar <carta> o #uno pasar.`,
        privateText: handText(game, player),
        mentions: [player.jid],
      }
    }

    advance(game)
    return {
      ok: true,
      text: `🃏 Robaste ${cardText(card)}. No es jugable; el turno pasa a ${mention(currentPlayer(game))}.`,
      privateText: handText(game, player),
      mentions: [player.jid, currentPlayer(game).jid],
    }
  }

  if (sub === 'pasar' || sub === 'pass') {
    if (currentPlayer(game).jid !== player.jid) {
      return { ok: false, text: `No es tu turno. Le toca a ${mention(currentPlayer(game))}.`, mentions: [currentPlayer(game).jid] }
    }
    if (!game.drew) return { ok: false, text: 'Primero debes robar con #uno robar.' }
    advance(game)
    return {
      ok: true,
      text: `⏭️ Pasaste. Turno de ${mention(currentPlayer(game))}.`,
      mentions: [currentPlayer(game).jid],
    }
  }

  if (sub === 'uno') {
    return {
      ok: true,
      text:
        player.hand.length === 1
          ? `📣 ¡UNO! ${mention(player)} está a una carta.`
          : `Aún tienes ${player.hand.length} cartas.`,
      mentions: [player.jid],
    }
  }

  if (currentPlayer(game).jid !== player.jid) {
    return { ok: false, text: `No es tu turno. Le toca a ${mention(currentPlayer(game))}.`, mentions: [currentPlayer(game).jid] }
  }

  const query = sub === 'jugar' || sub === 'play' || sub === 'tirar' ? args.slice(1).join(' ') : args.join(' ')
  if (!query) {
    return {
      ok: false,
      text: 'Indica la carta. Ejemplo: #uno jugar rojo 7 · #uno jugar +2 · #uno jugar comodín azul.',
    }
  }
  const resolved = resolvePlayableCard(game, player, query)
  if (!resolved.card) return { ok: false, text: resolved.error || 'No pude jugar esa carta.' }

  const card = resolved.card
  const color = resolved.color || game.currentColor
  player.hand.splice(player.hand.indexOf(card), 1)
  game.discard.push(card)
  game.currentColor = color

  if (!player.hand.length) {
    const text = winnerText(game, player)
    endGame(chat)
    return { ok: true, text, mentions: [player.jid] }
  }

  const total = game.players.length
  const next = game.players[(game.current + game.direction + total) % total]
  let effectText = ''
  if (card.value === 'skip') {
    effectText = `⏭️ ${mention(next)} pierde su turno.`
    advance(game, 2)
  } else if (card.value === 'reverse') {
    if (total === 2) {
      effectText = `🔄 Reversa con 2 jugadores: ${mention(currentPlayer(game))} repite turno.`
      advance(game, 2)
    } else {
      game.direction = game.direction === 1 ? -1 : 1
      effectText = `🔄 Sentido invertido.`
      advance(game, 1)
    }
  } else if (card.value === 'draw2' || card.value === 'wild4') {
    const amount = card.value === 'draw2' ? 2 : 4
    for (let index = 0; index < amount; index++) {
      const draw = drawFromDeck(game)
      if (draw) next.hand.push(draw)
    }
    effectText = `➕ ${mention(next)} roba ${amount} cartas y pierde turno.`
    advance(game, 2)
  } else {
    advance(game, 1)
  }

  const turn = currentPlayer(game)
  const oneCard = player.hand.length === 1 ? `\n📣 ¡UNO! ${mention(player)} está a una carta.` : ''
  return {
    ok: true,
    text: [
      `🃏 ${mention(player)} jugó ${cardText(card)}.`,
      card.color === 'negro' ? `🎨 Color elegido: ${COLOR_ICON[color]} ${COLOR_LABEL[color]}.` : '',
      effectText,
      oneCard,
      '',
      `➛ Turno de ${mention(turn)}.`,
      `➛ Mesa: ${cardText(topCard(game))} · Color: ${COLOR_LABEL[game.currentColor]}`,
    ]
      .filter(Boolean)
      .join('\n'),
    mentions: [player.jid, turn.jid, ...(next.jid !== turn.jid ? [next.jid] : [])],
  }
}

export function activeUnoGames(): number {
  return games.size
}
