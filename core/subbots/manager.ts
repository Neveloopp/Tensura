import fs from 'fs'
import path from 'path'
import crypto from 'crypto'
import { createRequire } from 'module'
import pino from 'pino'
import {
  Browsers,
  DisconnectReason,
  makeCacheableSignalKeyStore,
  makeWASocket,
  useMultiFileAuthState,
} from '@whiskeysockets/baileys'
import handler from '../../handler.ts'
import groupEvents from '../../cmds/events.ts'
import { patchAudioStickerProtocol } from '../audioSticker.ts'
import { rememberAlbums } from '../album.ts'
import { handleAfkMessage } from '../afk.ts'
import { trackOutgoingMessages } from '../outgoingTracker.ts'
import { patchSocketForwardMarking } from '../forwarded.ts'
import { recordGroupMessage } from '../groupActivity.ts'
import { isSilenced } from '../moderation.ts'
import { smsg } from '../message.ts'
import { rememberAudioSticker } from '../messageCache.ts'
import { rememberViewOnce } from '../viewOnce.ts'
import { rememberQuotedMedia } from '../mediaCache.ts'
import { claimIncoming, shouldProcessIncoming } from '../incoming.ts'
import { invalidateGroupMeta, isGroupJid, jidNumber, normalizeJid } from '../utils.ts'
import { androidPhoneBrowser, chromeWebBrowser, resolveBaileysVersion } from '../baileys.ts'
import { describePairingError } from '../pairing.ts'
import { mainBotIsInGroup } from './mainGroups.ts'
import {
  normalizeSubBotBrowser,
  normalizeSubBotId,
  normalizeSubBotPhone,
  subBotStore,
  type SubBotBrowser,
  type SubBotRecord,
} from './store.ts'

const require = createRequire(import.meta.url)
const QRCode: any = require('qrcode')
const logger = pino({ level: 'silent' })
const SESSION_ROOT = path.resolve(process.env.SUBBOT_SESSION_DIR || path.join('Sessions', 'SubBots'))
const PAIRING_TTL = Math.max(60_000, Number(process.env.SUBBOT_PAIRING_TTL_MS || 180_000))
const SUPERVISOR_INTERVAL = Math.max(15_000, Number(process.env.SUBBOT_SUPERVISOR_MS || 30_000))
const CONFLICT_GRACE_MS = 120_000
const CONFLICT_SETTLE_MS = 60_000
const MAX_CONFLICT_RECONNECTS = 8
function subBotBrowser(browser?: SubBotBrowser) {
  const value = browser || normalizeSubBotBrowser(process.env.SUBBOT_BROWSER) || 'android'
  if (value === 'ubuntu') return Browsers.ubuntu('Chrome')
  if (value === 'macos') return Browsers.macOS('Chrome')
  if (value === 'windows') return Browsers.windows('Chrome')
  if (value === 'baileys') return Browsers.baileys('Chrome')
  return androidPhoneBrowser('Chrome')
}

function defaultPairingBrowser(): SubBotBrowser {
  return normalizeSubBotBrowser(process.env.SUBBOT_BROWSER) || 'android'
}

// La vinculación usa Chrome web; al reconectar con credenciales registradas
// se adopta la identidad configurada (Android Phone por defecto).
export function subBotSocketBrowser(
  registered: boolean,
  browser?: SubBotBrowser
): [string, string, string] {
  return registered ? subBotBrowser(browser) : chromeWebBrowser('Chrome')
}

const SUPERVISOR_ENABLED = !/^(0|false|no|off)$/i.test(
  String(process.env.SUBBOT_SUPERVISOR_ENABLED ?? '1').trim()
)
const FOLLOW_CHANNEL = String(
  process.env.SUBBOT_FOLLOW_CHANNEL ?? '120363414217688890@newsletter'
).trim()
const LOG_TIMES = new Map<string, number>()

function logSubbot(entry: Entry, message: unknown, key: string, intervalMs = 60_000) {
  const text = String(message || '').trim()
  if (!text) return
  const id = `${entry.botId || entry.sessionId}:${key}`
  const now = Date.now()
  const last = LOG_TIMES.get(id) || 0
  if (now - last < intervalMs) return
  LOG_TIMES.set(id, now)
  console.log(`[subbot:${entry.botId || entry.sessionId}] ${text}`)
}

function sanitizePairDiagnostic(value: unknown, max = 140): string {
  const text = String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\+?\d(?:[\d\s-]{5,})\d/g, '[num]')
    .replace(/\b[A-Z0-9]{8}\b/g, '[code]')
  return text.slice(0, max)
}

function pairErrorDiagnostic(error: unknown): string {
  const input = error as any
  const code = Number(
    input?.output?.statusCode ||
      input?.output?.payload?.statusCode ||
      input?.statusCode ||
      0
  )
  const message = sanitizePairDiagnostic(
    input?.output?.payload?.message || input?.message || input || 'sin-detalle',
    120
  )
  return `${code ? `code=${code} ` : ''}msg=${message || 'sin-detalle'}`
}

type PairingMethod = 'qr' | 'code'
type Status = 'pairing' | 'connecting' | 'online' | 'offline' | 'disabled' | 'error'

type Entry = {
  sessionId: string
  sessionDir: string
  botId: string
  name: string
  phone: string
  managerPhone: string
  ownerAccountId: string
  browser: SubBotBrowser
  method: PairingMethod | null
  sock: any
  status: Status
  qr: string
  code: string
  error: string
  paired: boolean
  stopRequested: boolean
  reconnectAttempts: number
  reconnectTimer: NodeJS.Timeout | null
  codeTimer: NodeJS.Timeout | null
  codeRequested: boolean
  codeInFlight: boolean
  pairingReady: boolean
  pairingTimer: NodeJS.Timeout | null
  startedAt: string | null
  openedAt: number
  lastConflictAt: number
  conflictReconnects: number
}

export type SubBotView = {
  botId: string
  name: string
  phone: string
  enabled: boolean
  status: Status
  connected: boolean
  createdAt: string
  lastStartedAt: string | null
  lastStoppedAt: string | null
  lastError: string | null
}

export type PairingView = {
  sessionId: string
  method: PairingMethod | null
  status: Status | 'completed'
  botId: string
  qr: string
  code: string
  error: string
}

export type SubBotSnapshot = {
  main: {
    connected: boolean
    botId: string
    name: string
  }
  stats: {
    total: number
    online: number
    enabled: number
    pairing: number
  }
  bots: SubBotView[]
}

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

function statusFromReason(reason: number): string {
  if (reason === DisconnectReason.loggedOut) return 'La sesión fue cerrada desde WhatsApp.'
  if (reason === DisconnectReason.forbidden) return 'WhatsApp rechazó esta sesión.'
  if (reason === DisconnectReason.badSession) return 'La sesión de WhatsApp no es válida.'
  if (reason === DisconnectReason.connectionReplaced) return 'Otra sesión reemplazó a este sub bot.'
  return reason ? `WhatsApp cerró la conexión (código ${reason}).` : 'Se perdió la conexión con WhatsApp.'
}

function pairingCloseMessage(reason: number, detail: string): string {
  if (reason === DisconnectReason.loggedOut) {
    return /unknown/i.test(detail)
      ? 'WhatsApp rechazó la vinculación antes de completarla (código 401, motivo desconocido). Verifica el número, espera unos minutos y genera un código nuevo.'
      : 'WhatsApp rechazó la vinculación antes de completarla (código 401). Verifica el número y genera un código nuevo.'
  }
  if (reason === DisconnectReason.forbidden) {
    return 'WhatsApp rechazó esta vinculación (código 403). Genera un código nuevo.'
  }
  return statusFromReason(reason)
}

function fatalReason(reason: number): boolean {
  return [DisconnectReason.loggedOut, DisconnectReason.forbidden].includes(reason)
}

export class SubBotManager {
  private instances = new Map<string, Entry>()
  private closing = new Map<string, Promise<void>>()
  private pending = new Map<string, Entry>()
  private completed = new Map<string, { botId: string; at: number }>()
  private external = new Set<string>()
  private pairedHook: ((botId: string) => void | Promise<void>) | null = null
  private version: [number, number, number] | null = null
  private supervisorTimer: NodeJS.Timeout | null = null
  private supervisorPaused = false
  private shuttingDown = false
  private ready = false

  async init(): Promise<void> {
    if (this.ready) return
    await subBotStore.init()
    this.ready = true
    if (SUPERVISOR_ENABLED) this.startSupervisor()
  }

  pauseSupervisor() {
    this.supervisorPaused = true
    if (this.supervisorTimer) clearInterval(this.supervisorTimer)
    this.supervisorTimer = null
  }

  resumeSupervisor() {
    this.supervisorPaused = false
    if (this.ready && SUPERVISOR_ENABLED) this.startSupervisor()
  }

  setExternalBot(botId: string, external: boolean) {
    const id = String(botId || '').replace(/\D/g, '')
    if (!id) return
    if (external) {
      this.external.add(id)
      if (this.instances.has(id)) void this.stopLocalBot(id).catch(() => undefined)
    } else {
      this.external.delete(id)
    }
  }

  setPairedHook(hook: ((botId: string) => void | Promise<void>) | null) {
    this.pairedHook = hook
  }

  isExternalBot(botId: string): boolean {
    return this.external.has(String(botId || '').replace(/\D/g, ''))
  }

  private mainBotId(): string {
    return jidNumber((global as any)?.sock?.user?.id || '')
  }

  private forbidden(): never {
    const error: any = new Error('No tienes permiso para administrar este sub bot.')
    error.statusCode = 403
    throw error
  }

  private assertCanManage(ownerAccountId: string | undefined, recordOwnerAccountId: string) {
    if (ownerAccountId !== undefined && String(recordOwnerAccountId || '') !== String(ownerAccountId)) {
      this.forbidden()
    }
  }

  private sessionDir(sessionId: string): string {
    return path.join(SESSION_ROOT, sessionId)
  }

  private async baileysVersion(): Promise<[number, number, number]> {
    if (this.version) return this.version
    this.version = await resolveBaileysVersion()
    return this.version
  }

  private createEntry(record: SubBotRecord): Entry {
    return {
      sessionId: record.sessionId,
      sessionDir: this.sessionDir(record.sessionId),
      botId: record.botId,
      name: record.name,
      phone: record.phone,
      managerPhone: record.managerPhone,
      ownerAccountId: record.ownerAccountId,
      browser:
        normalizeSubBotBrowser(record.browser) ||
        normalizeSubBotBrowser(process.env.SUBBOT_BROWSER) ||
        'android',
      method: null,
      sock: null,
      status: record.enabled ? 'offline' : 'disabled',
      qr: '',
      code: '',
      error: '',
      paired: true,
      stopRequested: false,
      reconnectAttempts: 0,
      reconnectTimer: null,
      codeTimer: null,
      codeRequested: false,
      codeInFlight: false,
      pairingReady: false,
      pairingTimer: null,
      startedAt: null,
      openedAt: 0,
      lastConflictAt: 0,
      conflictReconnects: 0,
    }
  }

  private clearConnectionTimers(entry: Entry) {
    if (entry.reconnectTimer) clearTimeout(entry.reconnectTimer)
    if (entry.codeTimer) clearTimeout(entry.codeTimer)
    entry.reconnectTimer = null
    entry.codeTimer = null
  }

  private clearPairingTimer(entry: Entry) {
    if (entry.pairingTimer) clearTimeout(entry.pairingTimer)
    entry.pairingTimer = null
  }

  private clearAllTimers(entry: Entry) {
    this.clearConnectionTimers(entry)
    this.clearPairingTimer(entry)
  }

  private closeSocket(entry: Entry, reason: string): Promise<void> {
    const sock = entry.sock
    entry.sock = null
    let closing: Promise<void> | null = null
    try {
      const result = sock?.end?.(new Error(reason))
      if (result && typeof result.then === 'function') {
        closing = Promise.resolve(result).catch(() => undefined)
      }
    } catch {}
    if (!closing) {
      try {
        sock?.ws?.close?.()
      } catch {}
    }
    return closing || Promise.resolve()
  }

  private async generateQr(entry: Entry, qr: string) {
    try {
      const image = await QRCode.toDataURL(qr, {
        width: 420,
        margin: 1,
        color: { dark: '#07101f', light: '#ffffff' },
        errorCorrectionLevel: 'M',
      })
      if (!entry.paired && !entry.stopRequested) {
        entry.qr = image
        entry.status = 'pairing'
      }
    } catch (error: any) {
      entry.error = `No se pudo generar el QR: ${error?.message || error}`
      entry.status = 'error'
    }
  }

  private async failPairing(entry: Entry, message: string, removeSession = true) {
    if (entry.stopRequested) return
    this.pairDiagnostic(entry, 'pairing-failed', {
      error: sanitizePairDiagnostic(message, 140),
    })
    entry.stopRequested = true
    entry.status = 'error'
    entry.error = String(message || 'No se pudo completar la vinculación.')
    entry.qr = ''
    entry.code = ''
    entry.codeInFlight = false
    entry.pairingReady = false
    this.clearAllTimers(entry)
    this.closeSocket(entry, entry.error)
    if (removeSession) {
      await fs.promises.rm(entry.sessionDir, { recursive: true, force: true }).catch(() => undefined)
    }
    entry.pairingTimer = setTimeout(() => {
      if (this.pending.get(entry.sessionId) === entry) this.pending.delete(entry.sessionId)
    }, 10 * 60_000)
    entry.pairingTimer.unref?.()
  }

  private async fatal(entry: Entry, message: string, removeSession = false) {
    entry.status = 'error'
    entry.error = message
    this.clearAllTimers(entry)
    this.closeSocket(entry, message)
    if (entry.botId) {
      await subBotStore.markError(entry.botId, message).catch(() => undefined)
      await subBotStore.setEnabled(entry.botId, false).catch(() => undefined)
      this.instances.delete(entry.botId)
    }
    if (removeSession) {
      await fs.promises.rm(entry.sessionDir, { recursive: true, force: true }).catch(() => undefined)
    }
  }

  private scheduleReconnect(entry: Entry, delayOverride?: number) {
    if (this.shuttingDown || entry.stopRequested || !entry.botId || entry.reconnectTimer) return
    entry.reconnectAttempts += 1
    const delay = delayOverride ?? Math.min(5000 * entry.reconnectAttempts, 60_000)
    entry.reconnectTimer = setTimeout(() => {
      entry.reconnectTimer = null
      void this.connect(entry).catch(error => {
        void this.fatal(entry, String(error?.message || error), false)
      })
    }, delay)
    entry.reconnectTimer.unref?.()
  }

  private async followChannel(entry: Entry, sock: any) {
    if (!/^\d+@newsletter$/.test(FOLLOW_CHANNEL)) return
    if (typeof sock?.newsletterFollow !== 'function') return
    try {
      await sock.newsletterFollow(FOLLOW_CHANNEL)
    } catch (error: any) {
      logSubbot(entry, `No se pudo seguir ${FOLLOW_CHANNEL}: ${error?.message || error}`, 'follow')
    }
  }

  private async markOnline(entry: Entry, sock: any) {
    entry.status = 'online'
    entry.error = ''
    entry.qr = ''
    entry.code = ''
    entry.startedAt = entry.startedAt || new Date().toISOString()
    entry.openedAt = Date.now()
    entry.reconnectAttempts = 0
    this.clearConnectionTimers(entry)
    this.clearPairingTimer(entry)
    const name = String(sock?.user?.name || entry.name || entry.botId)
    entry.name = name
    ;(sock as any).__subbot = {
      botId: entry.botId,
      managerPhone: entry.managerPhone,
      ownerAccountId: entry.ownerAccountId,
      sessionId: entry.sessionId,
    }
    ;(sock as any).__subbotManager = this
    patchAudioStickerProtocol()
    await subBotStore.markStarted(entry.botId).catch(() => undefined)
    await subBotStore.update(entry.botId, { name }).catch(() => undefined)
    void this.followChannel(entry, sock)
  }

  private async completePairing(entry: Entry, sock: any, botId: string) {
    if (this.mainBotId() && botId === this.mainBotId()) {
      await this.failPairing(entry, 'No puedes vincular la cuenta principal como sub bot.')
      return
    }

    if (!sock?.authState?.creds?.registered) {
      const deadline = Date.now() + 10_000
      while (!sock?.authState?.creds?.registered && Date.now() < deadline) await wait(200)
      if (!sock?.authState?.creds?.registered) {
        this.pairDiagnostic(entry, 'complete-unregistered')
        await this.failPairing(
          entry,
          'WhatsApp no confirmó la vinculación. Genera un código o QR nuevo.'
        )
        return
      }
      await wait(600)
    }
    this.pairDiagnostic(entry, 'complete-registered')

    const name = String(sock?.user?.name || botId)
    const existing = await subBotStore.get(botId)
    if (existing) {
      if (existing.ownerAccountId) {
        if (existing.ownerAccountId !== entry.ownerAccountId) {
          await this.failPairing(entry, 'Ese sub bot ya pertenece a otra cuenta.')
          return
        }
      } else if (
        existing.managerPhone &&
        entry.managerPhone &&
        existing.managerPhone !== entry.managerPhone
      ) {
        await this.failPairing(entry, 'Ese sub bot ya pertenece a otra cuenta.')
        return
      }
      const active = this.instances.get(botId)
      if (active && active !== entry) {
        if (active.status === 'online') {
          await this.failPairing(entry, 'Ese sub bot ya está conectado.')
          return
        }
        active.stopRequested = true
        this.clearAllTimers(active)
        this.closeSocket(active, 'Sub bot reemplazado por una nueva sesión')
        this.instances.delete(botId)
      }
      await subBotStore.replaceSession(botId, {
        sessionId: entry.sessionId,
        name,
        phone: botId,
        managerPhone: entry.managerPhone,
        ownerAccountId: entry.ownerAccountId,
        browser: entry.browser,
      })
      if (existing.sessionId !== entry.sessionId) {
        await fs.promises.rm(this.sessionDir(existing.sessionId), { recursive: true, force: true }).catch(() => undefined)
      }
    } else {
      await subBotStore.create({
        botId,
        name,
        phone: botId,
        sessionId: entry.sessionId,
        managerPhone: entry.managerPhone,
        ownerAccountId: entry.ownerAccountId,
        browser: entry.browser,
        enabled: true,
      })
    }

    entry.botId = botId
    entry.name = name
    entry.phone = botId
    entry.paired = true
    entry.stopRequested = false
    entry.status = 'online'
    entry.error = ''
    entry.qr = ''
    entry.code = ''
    entry.startedAt = new Date().toISOString()
    this.pending.delete(entry.sessionId)
    this.instances.set(botId, entry)
    this.completed.set(entry.sessionId, { botId, at: Date.now() })
    const hook = this.pairedHook
    if (hook) {
      entry.stopRequested = true
      this.clearAllTimers(entry)
      this.setExternalBot(botId, true)
      void (async () => {
        await this.stopLocalBot(botId).catch(() => undefined)
        await wait(1500)
        await hook(botId)
      })().catch(error => {
        console.error(
          `[subbot:${botId}] no se pudo asignar al multiserver: ${(error as any)?.message || error}`
        )
      })
    } else if (entry.sock === sock && !entry.stopRequested) {
      await this.markOnline(entry, sock)
    }
  }

  private async handleOpen(entry: Entry, sock: any) {
    let botId = ''
    try {
      botId = normalizeSubBotId(sock?.user?.id || '')
    } catch {
      await this.failPairing(entry, 'WhatsApp no devolvió un número válido para este sub bot.')
      return
    }
    if (!entry.paired) {
      this.pairDiagnostic(entry, 'complete-pairing')
      try {
        await this.completePairing(entry, sock, botId)
        this.pairDiagnostic(entry, 'complete-pairing-ok')
      } catch (error: any) {
        this.pairDiagnostic(entry, 'complete-pairing-error', {
          error: pairErrorDiagnostic(error),
        })
        await this.failPairing(entry, error?.message || 'No se pudo guardar el sub bot.')
      }
      return
    }
    logSubbot(entry, 'error=none connection-open', 'open', 10_000)
    await this.markOnline(entry, sock)
  }

  private handleClose(entry: Entry, sock: any, update: any) {
    if (entry.sock !== sock) return
    entry.sock = null
    entry.status = 'offline'
    this.clearConnectionTimers(entry)

    if (this.shuttingDown || entry.stopRequested) {
      this.clearPairingTimer(entry)
      return
    }

    const error = update?.lastDisconnect?.error as any
    const reason = Number(
      error?.output?.statusCode ||
        error?.output?.payload?.statusCode ||
        error?.statusCode ||
        0
    )
    const detail = String(error?.message || error?.output?.payload?.message || '')
      .replace(/\s+/g, ' ')
      .slice(0, 180)
    const message = entry.paired
      ? statusFromReason(reason)
      : pairingCloseMessage(reason, detail)
    const closeStage =
      !entry.paired && reason === DisconnectReason.restartRequired
        ? 'close-restart-515'
        : 'pairing-close'
    this.pairDiagnostic(entry, closeStage, {
      code: reason,
      detail: detail || error?.name || '',
    })
    logSubbot(
      entry,
      `error=connection-close code=${reason} ${message}${detail ? ` (${detail})` : ''}`,
      'close',
      30_000
    )

    if (!entry.paired) {
      if (reason === DisconnectReason.restartRequired) {
        this.restartPairing(entry)
        return
      }
      void this.failPairing(entry, message)
      return
    }

    if (reason === DisconnectReason.badSession) {
      entry.error = message
      this.scheduleReconnect(entry, Math.min(5000 * (entry.reconnectAttempts + 1), 60_000))
      return
    }

    const now = Date.now()
    if (entry.openedAt && now - entry.openedAt > CONFLICT_SETTLE_MS) {
      entry.conflictReconnects = 0
    }
    const explicitConflict =
      reason === DisconnectReason.connectionReplaced ||
      (reason === DisconnectReason.loggedOut && /conflict/i.test(detail))
    const recentConflict =
      reason === DisconnectReason.loggedOut &&
      entry.lastConflictAt > 0 &&
      now - entry.lastConflictAt <= CONFLICT_GRACE_MS

    if (explicitConflict || recentConflict) {
      if (explicitConflict) entry.lastConflictAt = now
      entry.conflictReconnects += 1
      entry.error = 'Reconectando después de un conflicto de sesión.'
      logSubbot(
        entry,
        `error=conflict code=${reason} intento=${entry.conflictReconnects}/${MAX_CONFLICT_RECONNECTS}${detail ? ` (${detail})` : ''}`,
        'conflict-close',
        5_000
      )
      if (entry.conflictReconnects > MAX_CONFLICT_RECONNECTS) {
        void this.fatal(
          entry,
          'Otro cliente está usando esta sesión de WhatsApp. Vuelve a vincular el sub bot.',
          false
        )
        return
      }
      this.scheduleReconnect(entry, 15_000)
      return
    }

    if (fatalReason(reason)) {
      console.log(
        `[subbot:${entry.botId || entry.sessionId}] session-fatal code=${reason} ${message}${detail ? ` (${detail})` : ''}`
      )
      void this.fatal(entry, message, false)
      return
    }

    if (reason === DisconnectReason.restartRequired) {
      entry.error = ''
      this.scheduleReconnect(entry, Math.min(1500 * (entry.reconnectAttempts + 1), 10_000))
      return
    }

    entry.error = message
    this.scheduleReconnect(entry)
  }

  private pairDiagnostic(
    entry: Entry,
    stage: string,
    fields: Record<string, string | number | boolean | undefined | null> = {}
  ) {
    if (entry.paired) return
    const parts = Object.entries(fields)
      .filter(([, value]) => value !== undefined && value !== null && value !== '')
      .map(
        ([key, value]) =>
          `${key}=${sanitizePairDiagnostic(value, 100).replace(/\s+/g, '_') || 'none'}`
      )
    console.log(
      `[subbot-pair:${entry.sessionId}] stage=${stage}${parts.length ? ` ${parts.join(' ')}` : ''}`
    )
  }

  private bindPairingDiagnostics(entry: Entry, sock: any) {
    const ws = sock?.ws
    if (!ws || typeof ws.on !== 'function') return
    const safeTag = (node: any) =>
      String(node?.tag || '')
        .replace(/[^a-zA-Z0-9_-]/g, '')
        .slice(0, 48)
    const tagList = (nodes: any) =>
      (Array.isArray(nodes) ? nodes : [])
        .map(safeTag)
        .filter(Boolean)
        .slice(0, 10)
    const on = (event: string, handler: (node: any) => void) => {
      try {
        ws.on(event, handler)
      } catch {}
    }
    on('CB:iq,type:set,pair-device', () => {
      if (entry.sock !== sock || entry.paired) return
      this.pairDiagnostic(entry, 'pair-device')
    })
    on('CB:iq,,pair-success', () => {
      if (entry.sock !== sock || entry.paired) return
      this.pairDiagnostic(entry, 'pair-success')
    })
    on('CB:success', () => {
      if (entry.sock !== sock || entry.paired) return
      this.pairDiagnostic(entry, 'login-success')
    })
    on('CB:failure', (node: any) => {
      if (entry.sock !== sock || entry.paired) return
      const reason = String(node?.attrs?.reason || '')
        .replace(/[^0-9]/g, '')
        .slice(0, 6)
      this.pairDiagnostic(entry, 'connection-failure', { reason })
    })
    on('CB:stream:error', (node: any) => {
      if (entry.sock !== sock || entry.paired) return
      const children = Array.isArray(node?.content) ? node.content : []
      const conflict = children.find((child: any) => child?.tag === 'conflict')
      const reasonNode = conflict || children[0]
      const innerReason =
        !conflict && Array.isArray(reasonNode?.content)
          ? reasonNode.content.find((child: any) => child?.tag)
          : null
      const code = String(node?.attrs?.code || '')
        .replace(/[^0-9]/g, '')
        .slice(0, 4)
      const conflictType = conflict
        ? String(conflict?.attrs?.type || '')
            .replace(/[^a-zA-Z0-9_-]/g, '')
            .slice(0, 40)
        : ''
      this.pairDiagnostic(entry, 'stream-error', {
        code,
        reason: safeTag(innerReason || reasonNode) || 'unknown',
        type: conflictType,
      })
    })
    on('CB:notification', (node: any) => {
      if (entry.sock !== sock || entry.paired) return
      const children = Array.isArray(node?.content) ? node.content : []
      const tags = tagList(children)
      const reg = children.find(
        (child: any) => child?.tag === 'link_code_companion_reg'
      )
      if (!reg) {
        const type = String(node?.attrs?.type || '')
          .replace(/[^a-zA-Z0-9_-]/g, '')
          .slice(0, 40)
        this.pairDiagnostic(entry, 'notification', {
          type,
          tags: tags.join(',') || 'none',
        })
        return
      }
      const regStage =
        String(reg?.attrs?.stage || '')
          .replace(/[^a-zA-Z0-9_-]/g, '')
          .slice(0, 40) || 'none'
      const fields = tagList(reg?.content)
      this.pairDiagnostic(entry, 'link-code-notification', {
        reg_stage: regStage,
        fields: fields.join(',') || 'none',
      })
    })
  }

  private bindEvents(entry: Entry, sock: any) {
    if (!entry.paired) this.bindPairingDiagnostics(entry, sock)
    let lastCredsSignature = ''
    sock.ev.on('creds.update', (creds: any) => {
      if (entry.sock !== sock || entry.paired) return
      const target = creds && typeof creds === 'object' ? creds : {}
      const registered = Boolean(
        target.registered ?? sock?.authState?.creds?.registered
      )
      const pairing = Boolean(
        target.pairingCode ?? sock?.authState?.creds?.pairingCode
      )
      const me = Boolean(target.me ?? sock?.authState?.creds?.me)
      const signature = `${registered}|${pairing}|${me}`
      if (signature === lastCredsSignature) return
      lastCredsSignature = signature
      this.pairDiagnostic(entry, 'creds-update', {
        registered,
        pairing,
        me,
      })
    })
    sock.ev.on('connection.update', (update: any) => {
      if (entry.sock !== sock) return
      if (update?.isNewLogin && !entry.paired) {
        this.pairDiagnostic(entry, 'pair-new-login')
      }
      if (update?.qr && !entry.paired) {
        this.pairDiagnostic(entry, 'qr-ready', { method: entry.method || '' })
        entry.pairingReady = true
        if (entry.method === 'qr') {
          void this.generateQr(entry, String(update.qr))
        } else if (entry.method === 'code') {
          void this.requestPairingCode(entry, sock)
        }
      }
      if (update?.connection === 'open') {
        if (!entry.paired) this.pairDiagnostic(entry, 'connection-open')
        if (this.isExternalBot(entry.botId)) {
          entry.stopRequested = true
          this.clearAllTimers(entry)
          this.closeSocket(entry, 'Sub bot movido a otro servidor')
          this.instances.delete(entry.botId)
          void subBotStore.markStopped(entry.botId).catch(() => undefined)
          return
        }
        void this.handleOpen(entry, sock)
      }
      if (update?.connection === 'close') {
        this.handleClose(entry, sock, update)
      }
    })

    sock.ev.on('messages.upsert', ({ messages, type }: any) => {
      if (!entry.paired || entry.sock !== sock || entry.stopRequested) return
      const isAppend = type === 'append'
      if (type !== 'notify' && !isAppend) return
      const list = messages || []
      rememberAlbums(list)
      for (const raw of list) {
        rememberAudioSticker(raw)
        rememberViewOnce(raw)
        rememberQuotedMedia(raw)
      }
      if (isAppend) {
        for (const raw of list) {
          if (!raw?.key?.fromMe || !raw?.message) continue
          const chat = normalizeJid(raw?.key?.remoteJid)
          if (!chat || chat === 'status@broadcast') continue
          const stamp =
            Number((raw?.messageTimestamp as any)?.toNumber?.() ?? raw?.messageTimestamp ?? 0) *
            1000
          if (!stamp || Date.now() - stamp > 15 * 60_000) continue
          void handleAfkMessage(sock, raw).catch(() => null)
        }
        return
      }
      if (type !== 'notify') return
      logSubbot(entry, 'error=none messages.upsert notify', 'notify', 5_000)
      for (const raw of list) {
        void (async () => {
          try {
            if (!raw?.message || entry.sock !== sock || entry.stopRequested) return
            const chat = normalizeJid(raw.key?.remoteJid)
            if (isGroupJid(chat) && (await mainBotIsInGroup(chat))) return
            const sender = normalizeJid(raw.key?.participant || raw.key?.remoteJid)
            if (isGroupJid(chat) && !raw?.key?.fromMe) {
              recordGroupMessage(chat, sender, raw?.pushName || '')
              if (isSilenced(chat, sender)) {
                await sock.sendMessage(chat, { delete: raw.key }).catch(() => null)
                return
              }
            }
            await handleAfkMessage(sock, raw)
            if (!shouldProcessIncoming(sock, raw)) return
            if (!claimIncoming(raw)) return
            const m = await smsg(sock, raw)
            await handler(sock, m)
          } catch (error: any) {
            const detail = String(error?.stack || error?.message || error)
              .split('\n')
              .slice(0, 3)
              .join(' | ')
            logSubbot(entry, `error=message-error ${detail}`, 'message-error', 10_000)
          }
        })()
      }
    })

    sock.ev.on('group-participants.update', async (update: any) => {
      if (!entry.paired || entry.sock !== sock || entry.stopRequested) return
      const groupJid = normalizeJid(update?.id)
      invalidateGroupMeta(groupJid)
      if (!isGroupJid(groupJid) || (await mainBotIsInGroup(groupJid))) return
      try {
        await groupEvents(sock, update)
      } catch (error: any) {
        logSubbot(entry, error?.message || error, 'group-event')
      }
    })
  }

  private restartPairing(entry: Entry) {
    if (this.shuttingDown || entry.stopRequested) return
    entry.reconnectAttempts += 1
    this.pairDiagnostic(entry, 'restart-515', {
      attempt: entry.reconnectAttempts,
    })
    if (entry.reconnectAttempts > 5) {
      this.pairDiagnostic(entry, 'restart-exhausted')
      void this.failPairing(entry, 'WhatsApp no completó la vinculación. Genera un QR o código nuevo.')
      return
    }
    entry.status = 'connecting'
    entry.error = ''
    const delay = Math.min(1200 * entry.reconnectAttempts, 5000)
    entry.reconnectTimer = setTimeout(() => {
      entry.reconnectTimer = null
      void this.connect(entry).catch(error => {
        void this.failPairing(entry, error?.message || 'No se pudo reintentar la vinculación.')
      })
    }, delay)
    entry.reconnectTimer.unref?.()
  }

  private async requestPairingCode(entry: Entry, sock: any) {
    if (
      entry.paired ||
      entry.stopRequested ||
      entry.sock !== sock ||
      entry.method !== 'code' ||
      !entry.phone ||
      entry.codeRequested ||
      entry.codeInFlight
    ) {
      return
    }
    entry.codeInFlight = true
    let lastError: unknown = null
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      if (entry.sock !== sock || entry.stopRequested || entry.paired) {
        entry.codeInFlight = false
        return
      }
      try {
        this.pairDiagnostic(entry, 'code-request-attempt', { attempt })
        const code = await sock.requestPairingCode(entry.phone)
        entry.codeInFlight = false
        if (entry.sock !== sock || entry.stopRequested || entry.paired) return
        entry.code = String(code || '')
        entry.codeRequested = true
        entry.error = ''
        entry.status = 'pairing'
        this.pairDiagnostic(entry, 'code-request-ok', { attempt })
        return
      } catch (error: any) {
        lastError = error
        if (entry.sock !== sock || entry.stopRequested || entry.paired) {
          entry.codeInFlight = false
          return
        }
        const info = describePairingError(error)
        this.pairDiagnostic(entry, 'code-request-error', {
          attempt,
          permanent: info.permanent,
          error: pairErrorDiagnostic(error),
        })
        if (info.permanent || attempt === 3) break
        await wait(4000)
      }
    }
    entry.codeInFlight = false
    if (entry.sock === sock && !entry.stopRequested && !entry.paired) {
      const info = describePairingError(lastError)
      this.pairDiagnostic(entry, 'code-request-failed', {
        permanent: info.permanent,
        error: pairErrorDiagnostic(lastError),
      })
      entry.error = info.message
      await this.failPairing(entry, info.message)
    }
  }

  private async connect(entry: Entry): Promise<void> {
    if (this.shuttingDown || entry.stopRequested) return
    this.clearConnectionTimers(entry)
    entry.status = 'connecting'
    entry.error = ''
    if (!entry.paired) {
      entry.qr = ''
      entry.code = ''
      entry.codeRequested = false
      entry.codeInFlight = false
      entry.pairingReady = false
      this.pairDiagnostic(entry, 'connect', {
        method: entry.method || '',
        browser: entry.browser,
        attempt: entry.reconnectAttempts,
      })
    }
    fs.mkdirSync(entry.sessionDir, { recursive: true })

    try {
      const { state, saveCreds } = await useMultiFileAuthState(entry.sessionDir)
      const registered = Boolean(state.creds.registered)
      const version = await this.baileysVersion()
      const sock: any = makeWASocket({
        version,
        logger,
        printQRInTerminal: false,
        browser: subBotSocketBrowser(registered, entry.browser),
        auth: {
          creds: state.creds,
          keys: makeCacheableSignalKeyStore(state.keys, logger),
        },
        markOnlineOnConnect: false,
        generateHighQualityLinkPreview: false,
        syncFullHistory: false,
        getMessage: async () => undefined,
      })
      entry.sock = sock
      if (!entry.paired) {
        this.pairDiagnostic(entry, 'socket-created', {
          browser: registered ? entry.browser : 'web-pairing',
          registered,
          version: version.join('.'),
        })
      }
      trackOutgoingMessages(sock)
      patchSocketForwardMarking(sock)
      sock.ev.on('creds.update', saveCreds)
      this.bindEvents(entry, sock)
    } catch (error: any) {
      if (!entry.paired) {
        this.pairDiagnostic(entry, 'connect-error', {
          error: pairErrorDiagnostic(error),
        })
        await this.failPairing(entry, error?.message || 'No se pudo iniciar la vinculación.')
      } else {
        entry.error = error?.message || 'No se pudo iniciar el sub bot.'
        this.scheduleReconnect(entry)
      }
    }
  }

  async startAll(skip?: (record: SubBotRecord) => boolean): Promise<void> {
    await this.init()
    const records = await subBotStore.getEnabled()
    await Promise.allSettled(
      records
        .filter(record => !this.isExternalBot(record.botId) && !skip?.(record))
        .map(record => this.startBot(record))
    )
  }

  async adoptLegacyBots(ownerAccountId: string, managerPhone: string): Promise<number> {
    await this.init()
    return subBotStore.adoptByManagerPhone(managerPhone, ownerAccountId)
  }

  async startBot(
    recordOrId: SubBotRecord | string,
    ownerAccountId?: string
  ): Promise<SubBotView | null> {
    await this.init()
    const record =
      typeof recordOrId === 'string' ? await subBotStore.get(recordOrId) : recordOrId
    if (!record) throw new Error('Sub bot no encontrado.')
    this.assertCanManage(ownerAccountId, record.ownerAccountId)
    if (this.isExternalBot(record.botId)) {
      throw new Error('El sub bot está asignado a un servidor remoto.')
    }
    const current = this.instances.get(record.botId)
    if (current && !current.stopRequested && current.status !== 'offline' && current.status !== 'error') {
      return this.publicBot(record, current)
    }
    if (current) {
      current.stopRequested = true
      this.clearAllTimers(current)
      this.closeSocket(current, 'Reiniciando sub bot')
      this.instances.delete(record.botId)
    }
    const credsFile = path.join(this.sessionDir(record.sessionId), 'creds.json')
    if (!fs.existsSync(credsFile)) {
      const message = 'La sesión de este sub bot no existe. Elimínalo y vuelve a vincularlo.'
      await subBotStore.markError(record.botId, message)
      await subBotStore.setEnabled(record.botId, false)
      throw new Error(message)
    }
    if (!record.enabled) await subBotStore.setEnabled(record.botId, true)
    const entry = this.createEntry({ ...record, enabled: true })
    entry.status = 'connecting'
    this.instances.set(record.botId, entry)
    await this.connect(entry)
    if (this.isExternalBot(record.botId)) {
      entry.stopRequested = true
      this.clearAllTimers(entry)
      this.closeSocket(entry, 'Sub bot movido a otro servidor')
      this.instances.delete(record.botId)
      await subBotStore.markStopped(record.botId).catch(() => undefined)
      return null
    }
    return this.publicBot({ ...record, enabled: true }, entry)
  }

  async createPairing(input: {
    method: PairingMethod
    phone?: string
    managerPhone: string
    ownerAccountId: string
  }): Promise<PairingView> {
    await this.init()
    if (this.shuttingDown) throw new Error('El sistema se está apagando.')
    const activePairings = [...this.pending.values()].filter(
      entry => !entry.paired && entry.status !== 'error'
    ).length
    if (activePairings >= 3) throw new Error('Hay demasiadas vinculaciones pendientes. Espera un momento.')
    const method: PairingMethod = input.method === 'code' ? 'code' : 'qr'
    const phone = method === 'code' ? normalizeSubBotPhone(input.phone) : ''
    const managerPhone = String(input.managerPhone || '').replace(/\D/g, '').slice(0, 15)
    const ownerAccountId = String(input.ownerAccountId || '').trim().slice(0, 80)
    if (!ownerAccountId) throw new Error('La cuenta no es válida.')
    const sessionId = `sub-${Date.now()}-${crypto.randomBytes(5).toString('hex')}`
    const entry: Entry = {
      sessionId,
      sessionDir: this.sessionDir(sessionId),
      botId: '',
      name: method === 'code' ? `Sub bot ${phone.slice(-4)}` : 'Nuevo sub bot',
      phone,
      managerPhone,
      ownerAccountId,
      browser: defaultPairingBrowser(),
      method,
      sock: null,
      status: 'pairing',
      qr: '',
      code: '',
      error: '',
      paired: false,
      stopRequested: false,
      reconnectAttempts: 0,
      reconnectTimer: null,
      codeTimer: null,
      codeRequested: false,
      codeInFlight: false,
      pairingReady: false,
      pairingTimer: null,
      startedAt: null,
      openedAt: 0,
      lastConflictAt: 0,
      conflictReconnects: 0,
    }
    this.pending.set(sessionId, entry)
    await this.connect(entry)
    if (!entry.stopRequested) {
      entry.pairingTimer = setTimeout(() => {
        if (!entry.paired && !entry.stopRequested) {
          void this.failPairing(entry, 'La vinculación venció. Genera un QR o código nuevo.')
        }
      }, PAIRING_TTL)
      entry.pairingTimer.unref?.()
    }
    return this.pairingView(entry)
  }

  async getPairing(sessionId: string, ownerAccountId?: string): Promise<PairingView | null> {
    await this.init()
    const id = String(sessionId || '')
    const entry = this.pending.get(id)
    if (entry) {
      if (ownerAccountId !== undefined && entry.ownerAccountId !== ownerAccountId) return null
      return this.pairingView(entry)
    }
    const completed = this.completed.get(id)
    if (completed) {
      const record = await subBotStore.get(completed.botId)
      if (!record || (ownerAccountId !== undefined && record.ownerAccountId !== ownerAccountId)) return null
      return {
        sessionId: id,
        method: null,
        status: 'completed',
        botId: completed.botId,
        qr: '',
        code: '',
        error: '',
      }
    }
    return null
  }

  async cancelPairing(sessionId: string, ownerAccountId?: string): Promise<boolean> {
    await this.init()
    const id = String(sessionId || '')
    const entry = this.pending.get(id)
    if (!entry) return false
    if (ownerAccountId !== undefined && entry.ownerAccountId !== ownerAccountId) return false
    this.pairDiagnostic(entry, 'pairing-cancelled')
    entry.stopRequested = true
    this.clearAllTimers(entry)
    this.closeSocket(entry, 'Vinculación cancelada')
    this.pending.delete(id)
    await fs.promises.rm(entry.sessionDir, { recursive: true, force: true }).catch(() => undefined)
    return true
  }

  async stopLocalBot(botId: string): Promise<boolean> {
    await this.init()
    const id = String(botId || '').replace(/\D/g, '')
    const pending = this.closing.get(id)
    if (pending) await pending.catch(() => undefined)
    const entry = this.instances.get(id)
    if (entry) {
      const task = (async () => {
        entry.stopRequested = true
        this.clearAllTimers(entry)
        const closed = this.closeSocket(entry, 'Sub bot movido a otro servidor')
        this.instances.delete(id)
        let timer: NodeJS.Timeout | null = null
        await Promise.race([
          closed,
          new Promise<void>(resolve => {
            timer = setTimeout(resolve, 5_000)
            timer.unref?.()
          }),
        ])
        if (timer) clearTimeout(timer)
      })()
      this.closing.set(id, task)
      try {
        await task
      } finally {
        if (this.closing.get(id) === task) this.closing.delete(id)
      }
    }
    await subBotStore.markStopped(id).catch(() => undefined)
    return true
  }

  async stopBot(botId: string, ownerAccountId?: string): Promise<boolean> {
    await this.init()
    const id = String(botId || '').replace(/\D/g, '')
    const record = await subBotStore.get(id)
    if (ownerAccountId !== undefined && (!record || record.ownerAccountId !== ownerAccountId)) this.forbidden()
    this.external.delete(id)
    const entry = this.instances.get(id)
    if (entry) {
      entry.stopRequested = true
      this.clearAllTimers(entry)
      this.closeSocket(entry, 'Sub bot desactivado')
      this.instances.delete(id)
    }
    await subBotStore.setEnabled(id, false).catch(() => undefined)
    await subBotStore.markStopped(id).catch(() => undefined)
    return true
  }

  async sendText(
    botId: string,
    chatId: string,
    text: string,
    ownerAccountId?: string
  ): Promise<boolean> {
    await this.init()
    const id = normalizeSubBotId(botId)
    const record = await subBotStore.get(id)
    if (!record) throw new Error('Sub bot no encontrado.')
    this.assertCanManage(ownerAccountId, record.ownerAccountId)
    const entry = this.instances.get(id)
    if (!entry?.sock || entry.status !== 'online') {
      throw new Error('El sub bot no está conectado.')
    }
    const jid = normalizeJid(chatId)
    if (!jid) throw new Error('Chat inválido.')
    const message = String(text || '').trim()
    if (!message) throw new Error('Mensaje vacío.')
    await entry.sock.sendMessage(jid, { text: message })
    return true
  }

  async removeBot(botId: string, ownerAccountId?: string): Promise<boolean> {
    await this.init()
    const id = String(botId || '').replace(/\D/g, '')
    const record = await subBotStore.get(id)
    if (!record) throw new Error('Sub bot no encontrado.')
    this.assertCanManage(ownerAccountId, record.ownerAccountId)
    const entry = this.instances.get(id)
    if (entry) {
      entry.stopRequested = true
      this.clearAllTimers(entry)
      this.closeSocket(entry, 'Sub bot eliminado')
      this.instances.delete(id)
    }
    await subBotStore.remove(id)
    await fs.promises.rm(this.sessionDir(record.sessionId), { recursive: true, force: true }).catch(() => undefined)
    return true
  }

  private publicBot(record: SubBotRecord, entry?: Entry): SubBotView {
    const connected = Boolean(entry?.paired && entry?.status === 'online' && entry?.sock)
    return {
      botId: record.botId,
      name: entry?.name || record.name,
      phone: record.phone || record.botId,
      enabled: record.enabled,
      status: entry?.status || (record.enabled ? 'offline' : 'disabled'),
      connected,
      createdAt: record.createdAt,
      lastStartedAt: record.lastStartedAt,
      lastStoppedAt: record.lastStoppedAt,
      lastError: entry?.error || record.lastError,
    }
  }

  private pairingView(entry: Entry): PairingView {
    return {
      sessionId: entry.sessionId,
      method: entry.method,
      status: entry.status,
      botId: entry.botId,
      qr: entry.qr,
      code: entry.code,
      error: entry.error,
    }
  }

  async snapshot(ownerAccountId?: string): Promise<SubBotSnapshot> {
    await this.init()
    const all = await subBotStore.list()
    const records = ownerAccountId !== undefined
      ? all.filter(record => record.ownerAccountId === ownerAccountId)
      : all
    const bots = records.map(record => this.publicBot(record, this.instances.get(record.botId)))
    const mainSock = (global as any)?.sock
    const pending = [...this.pending.values()].filter(
      entry =>
        !entry.paired &&
        entry.status !== 'error' &&
        (ownerAccountId === undefined || entry.ownerAccountId === ownerAccountId)
    )
    return {
      main: {
        connected: Boolean(mainSock?.user?.id),
        botId: jidNumber(mainSock?.user?.id || ''),
        name: String(mainSock?.user?.name || 'Tensura'),
      },
      stats: {
        total: records.length,
        online: bots.filter(bot => bot.connected).length,
        enabled: records.filter(bot => bot.enabled).length,
        pairing: pending.length,
      },
      bots,
    }
  }

  startSupervisor() {
    if (this.supervisorPaused || this.supervisorTimer) return
    this.supervisorTimer = setInterval(() => {
      if (this.shuttingDown) return
      void subBotStore
        .getEnabled()
        .then(records => {
          for (const record of records) {
            if (this.isExternalBot(record.botId)) continue
            const entry = this.instances.get(record.botId)
            if (entry && entry.status !== 'offline' && entry.status !== 'error') continue
            if (entry?.reconnectTimer) continue
            void this.startBot(record).catch(() => undefined)
          }
        })
        .catch(() => undefined)
    }, SUPERVISOR_INTERVAL)
    this.supervisorTimer.unref?.()
  }

  async shutdown(): Promise<void> {
    this.shuttingDown = true
    if (this.supervisorTimer) clearInterval(this.supervisorTimer)
    this.supervisorTimer = null
    for (const entry of [...this.pending.values()]) {
      entry.stopRequested = true
      this.clearAllTimers(entry)
      this.closeSocket(entry, 'Apagado')
      await fs.promises.rm(entry.sessionDir, { recursive: true, force: true }).catch(() => undefined)
    }
    this.pending.clear()
    for (const entry of [...this.instances.values()]) {
      entry.stopRequested = true
      this.clearAllTimers(entry)
      this.closeSocket(entry, 'Apagado')
    }
    this.instances.clear()
  }
}

export const subBotManager = new SubBotManager()
