import crypto from 'crypto'
import fs from 'node:fs'
import path from 'node:path'
import readline from 'node:readline'
import botConfig from '../settings.ts'
import handler from '../handler.ts'
import { handleAfkMessage } from './afk.ts'
import { albumForMessage, rememberAlbums } from './album.ts'
import { claimIncoming, shouldProcessIncoming } from './incoming.ts'
import { installedBaileysVersion } from './baileys.ts'
import { getQuotedMedia, rememberQuotedMedia } from './mediaCache.ts'
import { rememberAudioSticker } from './messageCache.ts'
import { smsg } from './message.ts'
import { rememberMainGroup } from './subbots/mainGroups.ts'
import { getViewOnce, rememberViewOnce } from './viewOnce.ts'
import {
  getMessageText,
  jidNumber,
  messageType,
  normalizeJid,
  unwrapMessage,
} from './utils.ts'

export const MAIN_TEST_PREFIX = 'tensura:test'
export const MAIN_TEST_GROUP = normalizeJid(
  process.env.TENSURA_TEST_GROUP || '120363431175089392@g.us'
)
const SYNTHETIC_ID_PREFIX = 'TENSURA-TEST-'
const RECENT_LIMIT = 80
const MAX_TEXT_LENGTH = 4000
const CONTROL_LOG = path.resolve('database', 'logs', 'main-test-control.log')
const TEST_IMAGE_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAIAAAABgCAIAAABaGO0eAAAACXBIWXMAAAABAAAAAQBPJcTWAAAA7ElEQVR4nO3RQQkAIADAQAWjmMz4pjDGPdwlGGzuc0ecpQN+1wCsAVgDsAZgDcAagDUAawDWAKwBWAOwBmANwBqANQBrANYArAFYA7AGYA3AGoA1AGsA1gCsAVgDsAZgDcAagDUAawDWAKwBWAOwBmANwBqANQBrANYArAFYA7AGYA3AGoA1AGsA1gCsAVgDsAZgDcAagDUAawDWAKwBWAOwBmANwBqANQBrANYArAFYA7AGYA3AGoA1AGsA1gCsAVgDsAZgDcAagDUAawDWAKwBWAOwBmANwBqANQBrANYArAFYA7AGYA3AGoA94M8C7rWi7IEAAAAASUVORK5CYII='
const TEST_PACK_COVER_BASE64 = [
  'UklGRhICAABXRUJQVlA4IAYCAABQOgCdASoAAgACPm02mUmkIyKhIAgAgA2J',
  'aW7hd2EbQAwwi5OQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfb',
  'JyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkP',
  'fbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2T',
  'kPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+',
  '2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snI',
  'e+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99s',
  'nIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ9',
  '9snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZO',
  'Q99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77',
  'ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32xwA',
  'AP7I///2M3//Rm//6M39u4AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==',
].join('')

type TestAction = {
  action: string
  value: string
}

type TestFlags = {
  from: string
  quote: string
  text: string
}

type RecentEntry = {
  raw: any
  observedAt: number
}

const recent: RecentEntry[] = []
const recentById = new Map<string, RecentEntry>()
let consoleStarted = false

export function parseMainTestCommand(line: string): TestAction | null {
  const trimmed = String(line || '')
    .replace(/\r+$/g, '')
    .trim()
  if (!trimmed.startsWith(MAIN_TEST_PREFIX)) return null
  const rest = trimmed.slice(MAIN_TEST_PREFIX.length).trim()
  if (!rest) return { action: 'help', value: '' }
  const match = rest.match(/^(\S+)(?:\s+([\s\S]*))?$/)
  return {
    action: String(match?.[1] || 'help').toLowerCase(),
    value: String(match?.[2] || '').trim(),
  }
}

function parseFlags(value: string): TestFlags {
  let rest = String(value || '').trim()
  let from = ''
  let quote = ''

  const take = (pattern: RegExp) => {
    const match = rest.match(pattern)
    if (!match) return ''
    rest = `${rest.slice(0, match.index || 0)} ${rest.slice((match.index || 0) + match[0].length)}`
      .replace(/\s+/g, ' ')
      .trim()
    return String(match[1] || match[2] || '').trim()
  }

  while (true) {
    const nextFrom = take(/(?:^|\s)--from(?:=|\s+)(\S+)/i)
    if (nextFrom) {
      from = nextFrom
      continue
    }
    const nextQuote = take(/(?:^|\s)--quote(?:=|\s+)(\S+)/i)
    if (nextQuote) {
      quote = nextQuote
      continue
    }
    break
  }

  return { from, quote, text: rest.slice(0, MAX_TEXT_LENGTH).trim() }
}

function writeControlLog(status: string, input: string, output: string) {
  try {
    fs.mkdirSync(path.dirname(CONTROL_LOG), { recursive: true })
    const safeInput = String(input || '').trim().slice(0, 1000)
    const safeOutput = String(output || '').trim().slice(0, 12000)
    const block = `[${new Date().toISOString()}] ${status} ${safeInput}\n${safeOutput}\n---\n`
    fs.appendFileSync(CONTROL_LOG, block, 'utf8')
  } catch {}
}

function ownerJid(): string {
  const raw = String(botConfig.owner?.[0] || process.env.OWNER_NUMBER || '').trim()
  if (!raw) throw new Error('No hay OWNER_NUMBER configurado.')
  const normalized = normalizeJid(raw)
  if (!normalized) throw new Error('OWNER_NUMBER no es válido.')
  return normalized
}

function mainSock(): any {
  return (global as any)?.sock
}

function ensureConnected(): any {
  const sock = mainSock()
  if (!sock?.user?.id) throw new Error('El bot principal no está conectado a WhatsApp.')
  if (sock?.ws && sock.ws.isOpen === false) throw new Error('El socket del bot principal está cerrado.')
  return sock
}

function recordRecent(raw: any) {
  try {
    const id = String(raw?.key?.id || '')
    if (!id) return
    const chat = normalizeJid(raw?.key?.remoteJid)
    if (chat !== MAIN_TEST_GROUP) return
    const existing = recentById.get(id)
    if (existing) {
      existing.raw = raw
      existing.observedAt = Date.now()
      return
    }
    const entry = { raw, observedAt: Date.now() }
    recent.push(entry)
    recentById.set(id, entry)
    while (recent.length > RECENT_LIMIT) {
      const oldest = recent.shift()
      if (oldest?.raw?.key?.id) recentById.delete(String(oldest.raw.key.id))
    }
  } catch {}
}

export function observeMainTestMessage(raw: any) {
  try {
    if (!raw?.key?.id) return
    if (normalizeJid(raw?.key?.remoteJid) !== MAIN_TEST_GROUP) return
    recordRecent(raw)
  } catch {}
}

function quoteSource(id: string): any | null {
  const recentEntry = recentById.get(id)
  if (recentEntry?.raw?.message) return recentEntry.raw
  const cached = getQuotedMedia(id, MAIN_TEST_GROUP) || getViewOnce(id)
  if (cached?.message) return cached
  if (albumForMessage(id).length) {
    return {
      key: {
        remoteJid: MAIN_TEST_GROUP,
        fromMe: false,
        id,
      },
      message: { albumMessage: {} },
    }
  }
  return null
}

function buildInjectedRaw(
  sock: any,
  text: string,
  options: { from?: string; quote?: string } = {}
): any {
  const sender = normalizeJid(options.from || ownerJid())
  if (!sender) throw new Error('El remitente de prueba no es válido.')
  let quotedMessage: any = null
  let quotedKey: any = null
  if (options.quote) {
    const source = quoteSource(String(options.quote))
    if (!source?.message) {
      throw new Error(
        `No encontré el mensaje citado ${options.quote} en la caché de pruebas. Usa tensura:test recent.`
      )
    }
    quotedKey = source.key || {}
    quotedMessage = unwrapMessage(source.message) || source.message
  }

  const id = `${SYNTHETIC_ID_PREFIX}${Date.now()}-${crypto.randomBytes(4).toString('hex')}`
  const extendedTextMessage: any = { text }
  if (quotedKey && quotedMessage) {
    extendedTextMessage.contextInfo = {
      stanzaId: String(quotedKey.id || options.quote),
      participant: normalizeJid(
        quotedKey.participant || quotedKey.remoteJid || options.from || ownerJid()
      ),
      quotedMessage,
    }
  }

  const raw = {
    key: {
      remoteJid: MAIN_TEST_GROUP,
      fromMe: false,
      id,
      participant: sender,
    },
    message: { extendedTextMessage },
    pushName: options.from ? `Prueba ${jidNumber(sender)}` : 'Owner',
    messageTimestamp: Math.floor(Date.now() / 1000),
  }
  recordRecent(raw)
  return raw
}

function sentSummary(content: any): string {
  const parts: string[] = []
  if (typeof content?.text === 'string') {
    const text = content.text.replace(/\s+/g, ' ').trim()
    parts.push(`text="${text.length > 300 ? `${text.slice(0, 300)}...` : text}"`)
  }
  for (const kind of ['sticker', 'image', 'video', 'audio', 'document']) {
    if (content?.[kind]) parts.push(kind)
  }
  if (!parts.length) parts.push(`keys=${Object.keys(content || {}).join(',') || 'none'}`)
  return parts.join(' ')
}

function wrapSock(sock: any, outgoing: string[] = []): any {
  return new Proxy(sock, {
    get(target, prop) {
      if (prop === 'sendMessage') {
        return async (jid: string, content: any, options: any = {}) => {
          const record = (sent: any, fallback = false) => {
            const id = String(sent?.key?.id || '')
            const summary = sentSummary(content)
            outgoing.push(`${id ? `id=${id} ` : ''}${summary}${fallback ? ' fallback=sin-cita' : ''}`)
            return sent
          }
          try {
            return record(await target.sendMessage(jid, content, options))
          } catch (error: any) {
            const quotedId = String(options?.quoted?.key?.id || '')
            if (!quotedId.startsWith(SYNTHETIC_ID_PREFIX)) throw error
            const detail = String(error?.message || error || '')
            if (!/replied|not found|quote|invalid/i.test(detail)) throw error
            const next = { ...(options || {}) }
            delete next.quoted
            return record(await target.sendMessage(jid, content, next), true)
          }
        }
      }
      const value = target[prop]
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
}

function recentLine(entry: RecentEntry): string {
  const raw = entry.raw || {}
  const key = raw.key || {}
  const id = String(key.id || '')
  const type = messageType(raw.message) || 'unknown'
  const text = String(getMessageText(raw.message) || '')
    .replace(/\s+/g, ' ')
    .trim()
  const preview = text.length > 90 ? `${text.slice(0, 90)}...` : text
  const ts = Number(raw.messageTimestamp || 0)
  const at = Number.isFinite(ts) && ts > 0 ? new Date(ts * 1000).toISOString() : new Date(entry.observedAt).toISOString()
  const sender = normalizeJid(key.participant || key.remoteJid || '')
  const album = albumForMessage(id).length
  const parts = [
    id,
    `at=${at}`,
    `from=${sender}`,
    `fromMe=${Boolean(key.fromMe)}`,
    `type=${type}`,
    `album=${album}`,
  ]
  if (preview) parts.push(`text="${preview}"`)
  return parts.join(' | ')
}

function helpText(): string {
  return [
    'Comandos de consola del bot principal:',
    `${MAIN_TEST_PREFIX} status`,
    `${MAIN_TEST_PREFIX} recent [limite]`,
    `${MAIN_TEST_PREFIX} nodes`,
    `${MAIN_TEST_PREFIX} send <texto>`,
    `${MAIN_TEST_PREFIX} sendimage [pie]`,
    `${MAIN_TEST_PREFIX} pack [nombre]`,
    `${MAIN_TEST_PREFIX} inject [--from <jid|numero>] [--quote <id>] <texto>`,
    `Grupo de pruebas fijo: ${MAIN_TEST_GROUP}`,
  ].join('\n')
}

async function statusText(): Promise<string> {
  const sock = mainSock()
  const connected = Boolean(sock?.user?.id && sock?.ws?.isOpen !== false)
  let groupSubject = ''
  if (connected) {
    try {
      const meta = await sock.groupMetadata(MAIN_TEST_GROUP)
      groupSubject = String(meta?.subject || '')
    } catch {}
  }
  return [
    'main.connected=' + (connected ? 'yes' : 'no'),
    'main.user=' + String(sock?.user?.id || ''),
    'main.name=' + String(sock?.user?.name || ''),
    'main.ws.open=' + String(Boolean(sock?.ws?.isOpen)),
    'baileys.version=' + installedBaileysVersion(),
    'test.group=' + MAIN_TEST_GROUP,
    'test.group.subject=' + groupSubject,
    'test.recent=' + recent.length,
    'test.owner=' + String((() => { try { return ownerJid() } catch { return '' } })()),
  ].join('\n')
}

export async function runMainTestCommand(line: string): Promise<string | null> {
  const parsed = parseMainTestCommand(line)
  if (!parsed) return null
  const { action, value } = parsed

  if (['help', 'ayuda'].includes(action)) return helpText()
  if (action === 'status') return statusText()

  if (action === 'recent' || action === 'mensajes') {
    const requested = Number(value.split(/\s+/)[0] || 20)
    const limit = Math.max(1, Math.min(RECENT_LIMIT, Number.isFinite(requested) ? Math.floor(requested) : 20))
    if (!recent.length) return 'No hay mensajes recientes del grupo de pruebas en memoria.'
    return recent
      .slice(-limit)
      .map((entry, index) => `${index + 1}. ${recentLine(entry)}`)
      .join('\n')
  }

  if (action === 'nodes' || action === 'servidores') {
    const { getRunningMultiServerController } = await import('../server/multiserver/service.ts')
    const controller = getRunningMultiServerController()
    if (!controller) return 'multiserver=no'
    const snapshot = controller.snapshot()
    const nodes = snapshot.nodes || []
    if (!nodes.length) return 'No hay nodos de multiserver configurados.'
    return nodes
      .map(node => {
        const bots = node.bots || []
        const running = bots.filter(bot => bot.status === 'running').length
        const errors = bots.filter(bot => bot.status === 'error' || bot.status === 'exited').length
        const statusCounts: Record<string, number> = {}
        const errorCounts: Record<string, number> = {}
        for (const assignment of snapshot.assignments || []) {
          if (assignment.nodeId !== node.id) continue
          const key = String(assignment.status || 'unknown')
          statusCounts[key] = (statusCounts[key] || 0) + 1
          if (assignment.lastError) {
            const detail = String(assignment.lastError).replace(/\s+/g, ' ').trim().slice(0, 140)
            errorCounts[detail] = (errorCounts[detail] || 0) + 1
          }
        }
        const states =
          Object.entries(statusCounts)
            .sort(([left], [right]) => left.localeCompare(right))
            .map(([key, count]) => `${key}:${count}`)
            .join(',') || 'none'
        const parts = [
          `node=${node.name}`,
          `status=${node.status}`,
          `realBots=${node.realBots ? 'yes' : 'no'}`,
          `running=${running}/${bots.length}`,
          `maxBots=${node.maxBots}`,
          `errors=${errors}`,
          `assigned=${node.assignments}`,
          `states=${states}`,
          `score=${typeof node.score === 'number' ? node.score.toFixed(3) : '-'}`,
          `seen=${node.lastSeenAt || ''}`,
        ]
        if (node.lastError) parts.push(`lastError=${String(node.lastError).slice(0, 180)}`)
        const lastErrors = Object.entries(errorCounts)
          .sort(([left], [right]) => left.localeCompare(right))
          .map(([detail, count]) => `${count}x "${detail}"`)
          .join(' | ')
        if (lastErrors) parts.push(`lastErrors=${lastErrors}`)
        return parts.join(' ')
      })
      .join('\n')
  }

  if (action === 'send' || action === 'enviar') {
    const text = value.slice(0, MAX_TEXT_LENGTH).trim()
    if (!text) throw new Error(`Uso: ${MAIN_TEST_PREFIX} send <texto>`)
    const sock = ensureConnected()
    const sent = await sock.sendMessage(MAIN_TEST_GROUP, { text })
    return `texto enviado al grupo de pruebas${sent?.key?.id ? ` id=${sent.key.id}` : ''}`
  }

  if (action === 'sendimage' || action === 'imagen') {
    const sock = ensureConnected()
    const caption = value.slice(0, MAX_TEXT_LENGTH).trim() || 'Prueba multimedia Tensura'
    const sent = await sock.sendMessage(MAIN_TEST_GROUP, {
      image: Buffer.from(TEST_IMAGE_BASE64, 'base64'),
      caption,
    })
    const raw = {
      key: sent?.key || {},
      message: sent?.message || {},
      messageTimestamp: sent?.messageTimestamp || Math.floor(Date.now() / 1000),
      pushName: 'Tensura Test',
    }
    recordRecent(raw)
    return `imagen enviada id=${sent?.key?.id || ''} caption="${caption}"`
  }

  if (action === 'pack' || action === 'stickerpack') {
    const sock = ensureConnected()
    const { sendStickerPack } = await import('./stickerPack.ts')
    const cover = Buffer.from(TEST_PACK_COVER_BASE64, 'base64')
    const name = value.slice(0, 60).trim() || 'Prueba Tensura'
    const result = await sendStickerPack(
      sock,
      MAIN_TEST_GROUP,
      {
        stickers: [cover],
        cover,
        name,
        publisher: 'Tensura Test',
        emojis: ['😀'],
      },
      {}
    )
    recordRecent({
      key: { remoteJid: MAIN_TEST_GROUP, fromMe: true, id: result.messageId },
      message: { stickerPackMessage: result.stickerPackMessage },
      messageTimestamp: Math.floor(Date.now() / 1000),
      pushName: 'Tensura Test',
    })
    return `pack enviado id=${result.messageId} name="${name}"`
  }

  if (action === 'inject' || action === 'cmd' || action === 'reply') {
    if (!value) {
      throw new Error(
        `Uso: ${MAIN_TEST_PREFIX} inject [--from <jid|numero>] [--quote <id>] <texto>`
      )
    }
    const flags = parseFlags(value)
    if (!flags.text) throw new Error('Falta el texto a inyectar.')
    const sock = ensureConnected()
    const outgoing: string[] = []
    const safeSock = wrapSock(sock, outgoing)
    const raw = buildInjectedRaw(sock, flags.text, { from: flags.from, quote: flags.quote })
    rememberMainGroup(MAIN_TEST_GROUP)
    rememberAlbums([raw])
    rememberAudioSticker(raw)
    rememberViewOnce(raw)
    rememberQuotedMedia(raw)
    await handleAfkMessage(safeSock, raw)
    let processed = false
    if (shouldProcessIncoming(safeSock, raw)) {
      if (claimIncoming(raw) || String(raw.key?.id || '').startsWith(SYNTHETIC_ID_PREFIX)) {
        const m = await smsg(safeSock, raw)
        await handler(safeSock, m)
        processed = true
      }
    }
    return [
      `inyectado id=${raw.key.id}`,
      `from=${raw.key.participant}`,
      `quote=${flags.quote || ''}`,
      `processed=${processed ? 'yes' : 'no'}`,
      `replies=${outgoing.length}`,
      ...outgoing.slice(-5).map(item => `reply: ${item}`),
    ].join('\n')
  }

  return `Acción desconocida: ${action}\n${helpText()}`
}

export function startMainTestConsole(): void {
  if (consoleStarted) return
  consoleStarted = true
  const rl = readline.createInterface({ input: process.stdin, terminal: false })
  rl.on('line', line => {
    const parsed = parseMainTestCommand(line)
    if (!parsed) return
    void runMainTestCommand(line)
      .then(output => {
        if (!output) return
        console.log(`[test-control] ${output}`)
        writeControlLog('OK', line, output)
      })
      .catch(error => {
        const detail = String(error?.message || error)
        console.log(`[test-control] error: ${detail}`)
        writeControlLog('ERROR', line, detail)
      })
  })
  console.log(
    `[test-control] consola lista (${MAIN_TEST_PREFIX} help) · grupo=${MAIN_TEST_GROUP}`
  )
  writeControlLog('READY', '', `grupo=${MAIN_TEST_GROUP}`)
}
