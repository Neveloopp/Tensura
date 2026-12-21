import fs from 'fs'
import http from 'http'
import path from 'path'
import crypto from 'crypto'
import { fileURLToPath } from 'url'
import type { PairingView, SubBotManager, SubBotView } from '../subbots/manager.ts'
import { webAccountStore, type WebAccount, type WebAccountRole } from './accounts.ts'
import { decryptSecret, encryptSecret, maskSecret } from './secrets.ts'
import { purgeEnforced, purgeUnregistered, preRegistrationDeadline } from './preRegistration.ts'
import { editMediaForSticker } from '../exif.ts'
import { allChats, getActivity, getChat, getSettings, updateChat, updateSettings } from '../system/database.ts'
import {
  checkStickerChannel,
  createPublicStickerRequest,
  getPublicStickerRequest,
  PUBLIC_STICKER_ACCOUNT_ID,
  publicStickerView,
  resumePublicStickerRequests,
  stickerRequestStore,
  stickerRequestView,
} from './stickerRequests.ts'

const WEB_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../web')
const DIST_ROOT = path.join(WEB_ROOT, 'dist')
const INDEX_FILE = path.join(DIST_ROOT, 'index.html')
const SESSION_COOKIE = 'tensura_subbots'
const SESSION_HOURS = 12
const MAX_LOGIN_ATTEMPTS = 8
const LOGIN_WINDOW = 10 * 60_000
const SESSION_FILE = path.resolve(
  process.env.SUBBOT_WEB_SESSIONS_FILE || path.join('database', 'web-sessions.json')
)
const OAUTH_STATE_TTL = 15 * 60_000
const MAX_STICKER_MEDIA_BYTES = 16 * 1024 * 1024
const MAX_STICKER_JSON_BYTES = 24 * 1024 * 1024
const MAX_ACTIVE_PUBLIC_STICKERS = 20
const PUBLIC_STICKER_WINDOW_MS = 10 * 60_000
const PUBLIC_STICKER_MAX_PER_WINDOW = 10
const publicStickerAttempts = new Map<string, { count: number; resetAt: number }>()

function allowPublicStickerSubmission(ip: string): boolean {
  const now = Date.now()
  for (const [key, entry] of publicStickerAttempts) {
    if (entry.resetAt <= now) publicStickerAttempts.delete(key)
  }
  const key = String(ip || '').trim() || 'unknown'
  const current = publicStickerAttempts.get(key)
  if (!current || current.resetAt <= now) {
    publicStickerAttempts.set(key, { count: 1, resetAt: now + PUBLIC_STICKER_WINDOW_MS })
    return true
  }
  if (current.count >= PUBLIC_STICKER_MAX_PER_WINDOW) return false
  current.count += 1
  return true
}

type OAuthState = {
  verifier: string
  createdAt: number
}

type OAuthConfig = {
  issuer: string
  clientId: string
  clientSecret: string
  redirectUri: string
  scopes: string
}

function oauthConfig(): OAuthConfig | null {
  const issuer = String(process.env.RAYLAIS_OAUTH_ISSUER || 'https://oahut.raylais.cc.cd')
    .trim()
    .replace(/\/+$/, '')
  const clientId = String(process.env.RAYLAIS_OAUTH_CLIENT_ID || '').trim()
  const clientSecret = String(process.env.RAYLAIS_OAUTH_CLIENT_SECRET || '').trim()
  const redirectUri = String(
    process.env.RAYLAIS_OAUTH_REDIRECT_URI || 'https://tensura.raylais.cc.cd/oauth/callback'
  ).trim()
  const scopes = String(
    process.env.RAYLAIS_OAUTH_SCOPES || 'ananta.v1 ananta.v2 ananta.v3'
  ).trim()
  if (!clientId || !clientSecret) return null
  return { issuer, clientId, clientSecret, redirectUri, scopes }
}

function oauthReason(data: any, status: number): string {
  const value = String(
    data?.error_description || data?.error || data?.message || `HTTP ${status}`
  )
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 180)
  return value || `HTTP ${status}`
}

function publicAccount(account: WebAccount | null) {
  if (!account) return null
  return {
    id: account.id,
    phone: account.phone,
    role: account.role,
    oauth: Boolean(account.oauthSub),
    oauthName: account.oauthName || '',
    oauthUsername: account.oauthUsername || '',
    oauthEmail: account.oauthEmail || '',
    oauthPicture: account.oauthPicture || '',
    preRegistered: Boolean(account.preRegisteredAt && account.oauthSub),
    raylaisKeyMasked: account.raylaisKeyMasked || '',
    raylaisKeyConfigured: Boolean(account.raylaisKeyEnc),
  }
}

async function validateRaylaisKey(key: string): Promise<{ ok: boolean; error?: string }> {
  const base = String(process.env.RAYLAIS_API_BASE || 'https://app.raylais.cc.cd').replace(
    /\/+$/,
    ''
  )
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 12_000)
  try {
    const response = await fetch(`${base}/api/dl/yt?url=x`, {
      headers: { 'x-api-key': key, accept: 'application/json' },
      signal: controller.signal,
    })
    if (response.status === 401 || response.status === 403) {
      return { ok: false, error: 'Raylais rechazó la key. Revísala e intenta de nuevo.' }
    }
    if (response.status === 400 || response.status === 200) return { ok: true }
    return { ok: false, error: `Raylais respondió HTTP ${response.status}.` }
  } catch (error: any) {
    return { ok: false, error: `No se pudo validar la key: ${error?.message || error}` }
  } finally {
    clearTimeout(timer)
  }
}

function pkceChallenge(verifier: string): string {
  return crypto.createHash('sha256').update(verifier).digest('base64url')
}

type RemoteBotView = {
  remote?: boolean
  status?: SubBotView['status']
  connected?: boolean
  lastStartedAt?: string | null
  lastError?: string | null
}

type PairingBackend = {
  createPairing: (input: {
    method: 'qr' | 'code'
    phone?: string
    managerPhone: string
    ownerAccountId: string
  }) => Promise<PairingView>
  getPairing: (sessionId: string, ownerAccountId?: string) => Promise<PairingView | null>
  cancelPairing: (sessionId: string, ownerAccountId?: string) => Promise<boolean>
}

type WebOptions = {
  manager: SubBotManager
  pairing?: PairingBackend
  host: string
  port: number
  ownerPhone?: string
  ownerPassword?: string
  removeRemoteBot?: (botId: string) => void | Promise<void>
  stopRemoteBot?: (botId: string) => void | Promise<void>
  applyAccountKey?: (accountId: string, key: string) => void | Promise<void>
  applyBotSettings?: (botId: string, settings: Record<string, any>) => void | Promise<void>
  remoteView?: (botId: string) => RemoteBotView | null
}

type Session = {
  tokenHash: string
  csrf: string
  accountId: string
  phone: string
  role: WebAccountRole
  expiresAt: number
  ip: string
}

const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
}

function hash(value: string): Buffer {
  return crypto.createHash('sha256').update(String(value)).digest()
}

function safeEqual(a: string, b: string): boolean {
  const left = hash(a)
  const right = hash(b)
  return crypto.timingSafeEqual(left, right)
}

function randomToken(): string {
  return crypto.randomBytes(32).toString('base64url')
}

function sessionHash(token: string): string {
  return hash(token).toString('hex')
}

function cookies(req: http.IncomingMessage): Record<string, string> {
  const out: Record<string, string> = {}
  for (const part of String(req.headers.cookie || '').split(';')) {
    const index = part.indexOf('=')
    if (index < 1) continue
    const key = part.slice(0, index).trim()
    const value = part.slice(index + 1).trim()
    if (!key) continue
    try {
      out[key] = decodeURIComponent(value)
    } catch {}
  }
  return out
}

function clientIp(req: http.IncomingMessage): string {
  return String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '')
    .split(',')[0]
    .trim()
    .slice(0, 120)
}

function isSecure(req: http.IncomingMessage): boolean {
  const forwarded = String(req.headers['x-forwarded-proto'] || '')
    .split(',')[0]
    .trim()
    .toLowerCase()
  return forwarded === 'https' || Boolean((req.socket as any)?.encrypted)
}

function sessionCookie(req: http.IncomingMessage, token: string, expiresAt: number): string {
  const secure = isSecure(req) ? '; Secure' : ''
  return `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; Expires=${new Date(
    expiresAt
  ).toUTCString()}; HttpOnly; SameSite=Strict${secure}`
}

function clearSessionCookie(req: http.IncomingMessage): string {
  const secure = isSecure(req) ? '; Secure' : ''
  return `${SESSION_COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict${secure}`
}

function json(res: http.ServerResponse, status: number, value: any, headers: Record<string, string> = {}) {
  const body = Buffer.from(JSON.stringify(value))
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': body.length,
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    ...headers,
  })
  res.end(body)
}

function text(res: http.ServerResponse, status: number, value: string) {
  const body = Buffer.from(String(value))
  res.writeHead(status, {
    'content-type': 'text/plain; charset=utf-8',
    'content-length': body.length,
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  })
  res.end(body)
}

async function readJson(req: http.IncomingMessage, limit = 64 * 1024): Promise<any> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > limit) {
      const error: any = new Error('La solicitud es demasiado grande.')
      error.statusCode = 413
      throw error
    }
    chunks.push(Buffer.from(chunk))
  }
  if (!chunks.length) return {}
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw new Error('El cuerpo de la solicitud no es JSON válido.')
  }
}

function stickerMimeAllowed(mime: string) {
  return [
    'image/jpeg',
    'image/png',
    'image/webp',
    'image/gif',
    'video/mp4',
    'video/quicktime',
    'video/webm',
  ].includes(mime)
}

function stickerMediaLooksValid(mime: string, data: Buffer) {
  if (mime === 'image/jpeg') return data.length > 3 && data[0] === 0xff && data[1] === 0xd8
  if (mime === 'image/png') {
    return data.length > 8 && data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  }
  if (mime === 'image/gif') {
    return data.length > 6 && [Buffer.from('GIF87a'), Buffer.from('GIF89a')].some(head => data.subarray(0, 6).equals(head))
  }
  if (mime === 'image/webp') {
    return data.length > 12 && data.toString('ascii', 0, 4) === 'RIFF' && data.toString('ascii', 8, 12) === 'WEBP'
  }
  if (mime.startsWith('video/')) {
    if (data.length < 12) return false
    if (data.toString('ascii', 4, 8) === 'ftyp') return true
    return data[0] === 0x1a && data[1] === 0x45 && data[2] === 0xdf && data[3] === 0xa3
  }
  return false
}

type ParsedStickerSubmission = {
  kind: 'normal' | 'audio'
  mime: string
  filename: string
  note: string
  media: Buffer
}

type ParsedStickerResult = {
  ok: boolean
  status?: number
  error?: string
  value?: ParsedStickerSubmission
}

async function parseStickerSubmission(
  body: any
): Promise<ParsedStickerResult> {
  const kind = body?.kind === 'audio' ? 'audio' : 'normal'
  let mime = String(body?.mime || '')
    .toLowerCase()
    .split(';')[0]
    .trim()
  if (mime === 'image/jpg') mime = 'image/jpeg'
  if (!stickerMimeAllowed(mime)) {
    return {
      ok: false,
      status: 400,
      error: 'Formato no compatible. Usa JPG, PNG, WEBP, GIF, MP4, MOV o WEBM.',
    }
  }
  if (kind === 'audio' && !mime.startsWith('video/')) {
    return {
      ok: false,
      status: 400,
      error: 'Los stickers con sonido deben ser un video con audio.',
    }
  }
  let data = String(body?.data || '')
  const comma = data.indexOf(',')
  if (data.startsWith('data:') && comma >= 0) data = data.slice(comma + 1)
  data = data.replace(/\s+/g, '')
  if (!data) return { ok: false, status: 400, error: 'Falta el archivo.' }
  if (Math.ceil((data.length * 3) / 4) > MAX_STICKER_MEDIA_BYTES) {
    return { ok: false, status: 413, error: 'El archivo supera el límite de 16 MB.' }
  }
  let media: Buffer = Buffer.from(data, 'base64')
  if (!media.length || media.length > MAX_STICKER_MEDIA_BYTES) {
    return {
      ok: false,
      status: 413,
      error: 'El archivo está vacío o supera el límite de 16 MB.',
    }
  }
  if (!stickerMediaLooksValid(mime, media)) {
    return {
      ok: false,
      status: 400,
      error: 'El archivo no coincide con su formato. Vuelve a seleccionarlo.',
    }
  }
  const edit = body?.edit && typeof body.edit === 'object' ? body.edit : null
  if (edit) {
    try {
      const edited = await editMediaForSticker(media, mime, edit)
      media = edited.data
      mime = edited.mime
    } catch (error: any) {
      return {
        ok: false,
        status: 400,
        error: String(error?.message || 'No se pudo aplicar el recorte al archivo.'),
      }
    }
  }
  return {
    ok: true,
    value: {
      kind,
      mime,
      filename: String(body?.filename || ''),
      note: String(body?.note || ''),
      media,
    },
  }
}

async function serveStickerMedia(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  file: string,
  mime: string
) {
  let stat: fs.Stats
  try {
    stat = await fs.promises.stat(file)
  } catch {
    return text(res, 404, 'Archivo no encontrado')
  }
  const total = stat.size
  const range = String(req.headers.range || '')
  let start = 0
  let end = Math.max(0, total - 1)
  let status = 200
  if (range) {
    if (!total) {
      res.writeHead(416, { 'content-range': 'bytes */0' })
      return res.end()
    }
    const match = range.match(/^bytes=(\d*)-(\d*)$/)
    if (!match || (!match[1] && !match[2])) {
      res.writeHead(416, { 'content-range': `bytes */${total}` })
      return res.end()
    }
    if (!match[1]) {
      const suffix = Number(match[2])
      if (!Number.isSafeInteger(suffix) || suffix <= 0) {
        res.writeHead(416, { 'content-range': `bytes */${total}` })
        return res.end()
      }
      start = Math.max(0, total - suffix)
      end = total - 1
    } else {
      start = Number(match[1])
      end = match[2] ? Number(match[2]) : total - 1
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start || start >= total) {
        res.writeHead(416, { 'content-range': `bytes */${total}` })
        return res.end()
      }
      end = Math.min(end, total - 1)
    }
    status = 206
  }
  const headers: Record<string, string | number> = {
    'content-type': mime || 'application/octet-stream',
    'content-length': Math.max(0, end - start + 1),
    'accept-ranges': 'bytes',
    'cache-control': 'private, max-age=300',
    'x-content-type-options': 'nosniff',
  }
  if (status === 206) headers['content-range'] = `bytes ${start}-${end}/${total}`
  res.writeHead(status, headers)
  if (req.method === 'HEAD') return res.end()
  const stream = fs.createReadStream(file, { start, end })
  stream.on('error', () => res.destroy())
  stream.pipe(res)
}

async function serveFile(res: http.ServerResponse, file: string, cache: 'none' | 'short' | 'immutable' = 'none') {
  const resolved = path.resolve(file)
  if (!resolved.startsWith(`${DIST_ROOT}${path.sep}`) && resolved !== INDEX_FILE) {
    return text(res, 404, 'Not found')
  }
  try {
    const body = await fs.promises.readFile(resolved)
    const headers: Record<string, string | number> = {
      'content-type': CONTENT_TYPES[path.extname(resolved)] || 'application/octet-stream',
      'content-length': body.length,
      'cache-control':
        cache === 'immutable'
          ? 'public, max-age=31536000, immutable'
          : cache === 'short'
            ? 'public, max-age=300'
            : 'no-store',
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
      'x-frame-options': 'DENY',
    }
    if (path.extname(resolved) === '.html') {
      headers['content-security-policy'] =
        "default-src 'self'; img-src 'self' data: https: http:; media-src 'self' https: http: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; font-src 'self' data:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
    }
    res.writeHead(200, headers)
    res.end(body)
  } catch {
    text(res, 404, 'Not found')
  }
}

let activeWebServer: SubBotWebServer | null = null

export class SubBotWebServer {
  private options: WebOptions
  private server: http.Server | null = null
  private sessions = new Map<string, Session>()
  private attempts = new Map<string, { count: number; reset: number }>()
  private oauthStates = new Map<string, OAuthState>()
  private cleanupTimer: NodeJS.Timeout | null = null
  private purgeTimer: NodeJS.Timeout | null = null
  private purgeRanAt = 0
  private persistQueue: Promise<void> = Promise.resolve()

  constructor(options: WebOptions) {
    const requestedPort = Number(options.port)
    this.options = {
      ...options,
      port:
        Number.isInteger(requestedPort) && requestedPort >= 0 && requestedPort <= 65535
          ? requestedPort
          : 3000,
    }
  }

  async start(): Promise<{ host: string; port: number }> {
    if (this.server) throw new Error('El panel web ya está iniciado.')
    await webAccountStore.init()
    await stickerRequestStore.init()
    await resumePublicStickerRequests()
    await this.loadSessions()
    if (this.options.ownerPhone && this.options.ownerPassword) {
      try {
        const owner = await webAccountStore.ensureOwner(
          this.options.ownerPhone,
          this.options.ownerPassword
        )
        if (typeof (this.options.manager as any).adoptLegacyBots === 'function') {
          const adopted = await (this.options.manager as any).adoptLegacyBots(owner.id, owner.phone)
          if (adopted > 0) console.log(`[web] ${adopted} sub bot(s) asignados a la cuenta administradora.`)
        }
        console.log(`[web] Cuenta administradora lista: +${owner.phone}`)
      } catch (error: any) {
        console.log(`[web] No se pudo crear la cuenta administradora: ${error?.message || error}`)
      }
    }
    this.server = http.createServer((req, res) => {
      void this.route(req, res)
    })
    this.server.requestTimeout = 90_000
    this.server.headersTimeout = 15_000
    try {
      await new Promise<void>((resolve, reject) => {
        const server = this.server!
        server.once('error', reject)
        server.listen(this.options.port, this.options.host, () => {
          server.off('error', reject)
          resolve()
        })
      })
    } catch (error) {
      this.server = null
      throw error
    }
    this.cleanupTimer = setInterval(() => this.cleanup(), 5 * 60_000)
    this.cleanupTimer.unref?.()
    this.purgeTimer = setInterval(() => void this.scheduledPurge(), 10 * 60_000)
    this.purgeTimer.unref?.()
    void this.scheduledPurge()
    const address = this.server.address()
    const port = typeof address === 'object' && address ? address.port : this.options.port
    activeWebServer = this
    console.log(
      `[web] Panel de sub bots disponible en http://${this.options.host}:${port}`
    )
    return { host: this.options.host, port }
  }

  async stop(): Promise<void> {
    if (activeWebServer === this) activeWebServer = null
    if (this.cleanupTimer) clearInterval(this.cleanupTimer)
    if (this.purgeTimer) clearInterval(this.purgeTimer)
    this.cleanupTimer = null
    this.purgeTimer = null
    await this.saveSessions().catch(() => undefined)
    const server = this.server
    this.server = null
    if (!server) return
    const closed = new Promise<void>(resolve => server.close(() => resolve())).catch(
      () => undefined
    )
    server.closeAllConnections?.()
    await Promise.race([closed, new Promise(resolve => setTimeout(resolve, 1000))])
  }

  private async loadSessions(): Promise<void> {
    let parsed: any = null
    try {
      parsed = JSON.parse(await fs.promises.readFile(SESSION_FILE, 'utf8'))
    } catch {
      return
    }
    const now = Date.now()
    for (const raw of Array.isArray(parsed?.sessions) ? parsed.sessions : []) {
      const tokenHash = String(raw?.tokenHash || '')
      const csrf = String(raw?.csrf || '')
      const accountId = String(raw?.accountId || '')
      const phone = String(raw?.phone || '')
      const expiresAt = Number(raw?.expiresAt || 0)
      if (
        !/^[a-f0-9]{64}$/.test(tokenHash) ||
        !csrf ||
        !accountId ||
        !phone ||
        !Number.isFinite(expiresAt) ||
        expiresAt <= now
      ) {
        continue
      }
      this.sessions.set(tokenHash, {
        tokenHash,
        csrf,
        accountId,
        phone,
        role: raw?.role === 'owner' ? 'owner' : 'user',
        expiresAt,
        ip: String(raw?.ip || ''),
      })
    }
    await this.saveSessions().catch(() => undefined)
  }

  private saveSessions(): Promise<void> {
    const operation = this.persistQueue.catch(() => undefined).then(async () => {
      const payload = JSON.stringify({ version: 1, sessions: [...this.sessions.values()] }, null, 2)
      fs.mkdirSync(path.dirname(SESSION_FILE), { recursive: true })
      const temporary = `${SESSION_FILE}.${process.pid}.${Date.now()}.tmp`
      await fs.promises.writeFile(temporary, `${payload}\n`, 'utf8')
      await fs.promises.rename(temporary, SESSION_FILE)
    })
    this.persistQueue = operation.catch(error => {
      console.log(`[web] No se pudieron guardar las sesiones: ${error?.message || error}`)
    })
    return operation
  }

  private cleanup() {
    const now = Date.now()
    let changed = false
    for (const [tokenHash, session] of this.sessions) {
      if (session.expiresAt <= now) {
        this.sessions.delete(tokenHash)
        changed = true
      }
    }
    if (changed) void this.saveSessions().catch(() => undefined)
    for (const [ip, entry] of this.attempts) {
      if (entry.reset <= now) this.attempts.delete(ip)
    }
    for (const [state, entry] of this.oauthStates) {
      if (entry.createdAt + OAUTH_STATE_TTL <= now) this.oauthStates.delete(state)
    }
  }

  private async scheduledPurge() {
    if (!purgeEnforced()) return
    if (Date.now() < preRegistrationDeadline()) return
    if (Date.now() - this.purgeRanAt < 6 * 60 * 60_000) return
    this.purgeRanAt = Date.now()
    try {
      const result = await purgeUnregistered({
        manager: this.options.manager,
        removeRemoteBot: this.options.removeRemoteBot,
      })
      console.log(
        `[web] Pre-registro: ${result.removedAccounts} cuenta(s) y ${result.removedBots} sub bot(s) eliminados.`
      )
      for (const account of result.accounts) this.removeAccountSessions(account.id)
      if (result.errors.length) {
        console.log(`[web] Pre-registro con ${result.errors.length} error(es).`)
      }
    } catch (error: any) {
      console.log(`[web] Falló la limpieza de pre-registro: ${error?.message || error}`)
    }
  }

  removeAccountSessionsFor(accountIds: Iterable<string>): void {
    const ids = new Set(accountIds)
    if (!ids.size) return
    let changed = false
    for (const [tokenHash, session] of this.sessions) {
      if (ids.has(session.accountId)) {
        this.sessions.delete(tokenHash)
        changed = true
      }
    }
    if (changed) void this.saveSessions().catch(() => undefined)
  }

  private removeAccountSessions(accountId: string): void {
    this.removeAccountSessionsFor([accountId])
  }

  private session(req: http.IncomingMessage): Session | null {
    const token = cookies(req)[SESSION_COOKIE] || ''
    if (!token) return null
    const tokenHash = sessionHash(token)
    const session = this.sessions.get(tokenHash)
    if (!session) return null
    if (session.expiresAt <= Date.now()) {
      this.sessions.delete(tokenHash)
      void this.saveSessions().catch(() => undefined)
      return null
    }
    return session
  }

  private loginBlocked(ip: string): boolean {
    const entry = this.attempts.get(ip)
    if (!entry) return false
    if (entry.reset <= Date.now()) {
      this.attempts.delete(ip)
      return false
    }
    return entry.count >= MAX_LOGIN_ATTEMPTS
  }

  private recordFailure(ip: string) {
    const now = Date.now()
    const entry = this.attempts.get(ip)
    if (!entry || entry.reset <= now) {
      this.attempts.set(ip, { count: 1, reset: now + LOGIN_WINDOW })
      return
    }
    entry.count += 1
  }

  private requireSession(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    mutation = false
  ): Session | null {
    const session = this.session(req)
    if (!session) {
      json(res, 401, { ok: false, error: 'Inicia sesión para continuar.' })
      return null
    }
    if (mutation) {
      const token = String(req.headers['x-csrf-token'] || '')
      if (!token || !safeEqual(token, session.csrf)) {
        json(res, 403, { ok: false, error: 'Token CSRF inválido.' })
        return null
      }
    }
    return session
  }

  private sessionScope(session: Session): string | undefined {
    return session.role === 'owner' ? undefined : session.accountId
  }

  private issueSession(req: http.IncomingMessage, account: WebAccount) {
    const token = randomToken()
    const tokenHash = sessionHash(token)
    const csrf = randomToken()
    const expiresAt = Date.now() + SESSION_HOURS * 60 * 60_000
    this.sessions.set(tokenHash, {
      tokenHash,
      csrf,
      accountId: account.id,
      phone: account.phone,
      role: account.role,
      expiresAt,
      ip: clientIp(req),
    })
    return { token, csrf, expiresAt }
  }

  private async beginSession(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    account: WebAccount,
    status = 200
  ) {
    const { token, csrf, expiresAt } = this.issueSession(req, account)
    await this.saveSessions().catch(() => undefined)
    return json(
      res,
      status,
      {
        ok: true,
        accountId: account.id,
        phone: account.phone,
        role: account.role,
        csrf,
        expiresAt,
        account: publicAccount(account),
      },
      { 'set-cookie': sessionCookie(req, token, expiresAt) }
    )
  }

  private redirect(res: http.ServerResponse, location: string, cookie?: string) {
    res.writeHead(302, {
      location,
      ...(cookie ? { 'set-cookie': cookie } : {}),
      'cache-control': 'no-store',
    })
    res.end()
  }

  private async oauthStart(req: http.IncomingMessage, res: http.ServerResponse) {
    const config = oauthConfig()
    if (!config) {
      return this.redirect(res, '/panel/login?oauth_error=El%20acceso%20con%20Raylais%20no%20est%C3%A1%20configurado.')
    }
    const state = randomToken()
    const verifier = randomToken()
    this.oauthStates.set(state, { verifier, createdAt: Date.now() })
    const target = new URL(`${config.issuer}/oauth/authorize`)
    target.searchParams.set('response_type', 'code')
    target.searchParams.set('client_id', config.clientId)
    target.searchParams.set('redirect_uri', config.redirectUri)
    target.searchParams.set('scope', config.scopes)
    target.searchParams.set('state', state)
    target.searchParams.set('code_challenge', pkceChallenge(verifier))
    target.searchParams.set('code_challenge_method', 'S256')
    return this.redirect(res, target.toString())
  }

  private async oauthCallback(req: http.IncomingMessage, res: http.ServerResponse, url: URL) {
    const fail = (message: string) =>
      this.redirect(res, `/panel/login?oauth_error=${encodeURIComponent(message)}`)
    const config = oauthConfig()
    if (!config) return fail('El acceso con Raylais no está configurado.')
    const state = String(url.searchParams.get('state') || '')
    const code = String(url.searchParams.get('code') || '')
    const oauthError = String(url.searchParams.get('error_description') || url.searchParams.get('error') || '')
    if (oauthError) return fail(`Raylais: ${oauthError}`)
    const entry = state ? this.oauthStates.get(state) : null
    if (entry) this.oauthStates.delete(state)
    if (!entry || Date.now() - entry.createdAt > OAUTH_STATE_TTL || !code) {
      return fail('La autorización venció o no es válida. Intenta de nuevo.')
    }
    try {
      const body = new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: config.redirectUri,
        client_id: config.clientId,
        client_secret: config.clientSecret,
        code_verifier: entry.verifier,
      })
      const tokenResponse = await fetch(`${config.issuer}/oauth/token`, {
        method: 'POST',
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          accept: 'application/json',
        },
        body,
        signal: AbortSignal.timeout(20_000),
      })
      const tokenText = await tokenResponse.text()
      let tokenData: any = {}
      try {
        tokenData = JSON.parse(tokenText)
      } catch {}
      if (!tokenResponse.ok || !tokenData?.access_token) {
        const reason = oauthReason(tokenData, tokenResponse.status)
        console.log(`[web/oauth] token rechazado (${tokenResponse.status}): ${reason}`)
        return fail(`No se pudo completar el acceso con Raylais: ${reason}`)
      }
      const userResponse = await fetch(`${config.issuer}/oauth/userinfo`, {
        headers: {
          authorization: `Bearer ${tokenData.access_token}`,
          accept: 'application/json',
        },
        signal: AbortSignal.timeout(20_000),
      })
      const userText = await userResponse.text()
      let user: any = {}
      try {
        user = JSON.parse(userText)
      } catch {}
      if (!userResponse.ok || !user?.sub) {
        const reason = oauthReason(user, userResponse.status)
        console.log(`[web/oauth] userinfo rechazado (${userResponse.status}): ${reason}`)
        return fail(`Raylais no devolvió tu identidad: ${reason}`)
      }
      let account = await webAccountStore.upsertOauth(
        {
          sub: user.sub,
          name: user.name || user.preferred_username,
          username: user.preferred_username,
          email: user.email,
          picture: user.picture,
        },
        { claimOwner: String(process.env.OWNER_RAYLAIS_FIRST_LOGIN || '0') === '1' }
      )
      const incomingKey = String(user.api_key || '').trim()
      if (/^rl_[A-Za-z0-9_-]{16,200}$/.test(incomingKey)) {
        let currentKey = ''
        try {
          currentKey = account.raylaisKeyEnc ? decryptSecret(account.raylaisKeyEnc) : ''
        } catch {}
        if (currentKey !== incomingKey) {
          account = await webAccountStore.setRaylaisKey(
            account.id,
            encryptSecret(incomingKey),
            maskSecret(incomingKey)
          )
        }
        try {
          await this.options.applyAccountKey?.(account.id, incomingKey)
        } catch (error: any) {
          console.log(
            `[web/oauth] no se pudo aplicar la key Raylais: ${error?.message || error}`
          )
        }
      }
      if (account.role === 'owner') {
        console.log(`[web/oauth] Cuenta owner por Raylais: ${account.id}`)
      }
      const { token, expiresAt } = this.issueSession(req, account)
      await this.saveSessions().catch(() => undefined)
      return this.redirect(res, '/panel', sessionCookie(req, token, expiresAt))
    } catch (error: any) {
      return fail(`Error de conexión con Raylais: ${error?.message || error}`)
    }
  }

  private async route(req: http.IncomingMessage, res: http.ServerResponse) {
    const url = new URL(req.url || '/', 'http://localhost')
    let pathname = '/'
    try {
      pathname = decodeURIComponent(url.pathname)
    } catch {
      return text(res, 400, 'Ruta no válida')
    }

    try {
      if (pathname === '/health') {
        return json(res, 200, { ok: true, service: 'Tensura Sub Bots', time: new Date().toISOString() })
      }
      if (pathname === '/oauth/login' && req.method === 'GET') {
        return await this.oauthStart(req, res)
      }
      if (pathname === '/oauth/callback' && req.method === 'GET') {
        return await this.oauthCallback(req, res, url)
      }
      if (pathname.startsWith('/api/')) return await this.api(req, res, pathname)
      if (req.method !== 'GET' && req.method !== 'HEAD') return text(res, 405, 'Método no permitido')

      if (pathname === '/') return this.redirect(res, '/panel')
      if (pathname === '/stickers') return this.redirect(res, '/panel/stickers')
      if (pathname === '/app.js' || pathname === '/style.css') return this.redirect(res, '/panel')
      if (pathname === '/favicon.svg') return this.redirect(res, '/panel/favicon.svg')
      if (pathname === '/panel' || pathname === '/panel/') return await serveFile(res, INDEX_FILE)
      if (pathname === '/panel/favicon.svg') {
        return await serveFile(res, path.join(DIST_ROOT, 'favicon.svg'), 'short')
      }
      if (pathname.startsWith('/panel/assets/')) {
        const relative = pathname.slice('/panel/assets/'.length)
        const asset = path.resolve(path.join(DIST_ROOT, 'assets'), relative)
        if (!asset.startsWith(`${path.join(DIST_ROOT, 'assets')}${path.sep}`)) {
          return text(res, 404, 'Not found')
        }
        return await serveFile(res, asset, 'immutable')
      }
      if (pathname.startsWith('/panel/') && !path.extname(pathname)) {
        return await serveFile(res, INDEX_FILE)
      }
      return text(res, 404, 'Not found')
    } catch (error: any) {
      if (!res.headersSent) {
        const requested = Number(error?.statusCode || error?.status || 500)
        const status = requested >= 400 && requested <= 599 ? requested : 500
        json(res, status, {
          ok: false,
          error: String(error?.message || error || 'Error inesperado.'),
        })
      } else {
        res.destroy()
      }
    }
  }

  private async api(req: http.IncomingMessage, res: http.ServerResponse, pathname: string) {
    const method = String(req.method || 'GET').toUpperCase()

    if (pathname === '/api/session' && method === 'GET') {
      const session = this.session(req)
      if (!session) return json(res, 200, { ok: true, authenticated: false })
      const account = await webAccountStore.getById(session.accountId)
      if (!account) {
        this.sessions.delete(session.tokenHash)
        await this.saveSessions().catch(() => undefined)
        return json(res, 200, { ok: true, authenticated: false })
      }
      return json(res, 200, {
        ok: true,
        authenticated: true,
        accountId: session.accountId,
        phone: session.phone,
        role: session.role,
        csrf: session.csrf,
        expiresAt: session.expiresAt,
        account: publicAccount(account),
      })
    }

    if (pathname === '/api/register' && method === 'POST') {
      return json(res, 410, {
        ok: false,
        error: 'El registro con teléfono y contraseña está deshabilitado. Entra con Raylais.',
      })
    }

    if (pathname === '/api/login' && method === 'POST') {
      return json(res, 410, {
        ok: false,
        error: 'El acceso con contraseña está deshabilitado. Entra con Raylais.',
      })
    }

    if (pathname === '/api/logout' && method === 'POST') {
      const session = this.session(req)
      if (session) {
        this.sessions.delete(session.tokenHash)
        await this.saveSessions().catch(() => undefined)
      }
      return json(res, 200, { ok: true }, { 'set-cookie': clearSessionCookie(req) })
    }

    if (pathname === '/api/stickers/public' && method === 'POST') {
      if (!allowPublicStickerSubmission(clientIp(req))) {
        return json(res, 429, {
          ok: false,
          error: 'Demasiados envíos seguidos. Espera unos minutos antes de intentar de nuevo.',
        })
      }
      const ready = checkStickerChannel()
      if (!ready.ok) return json(res, ready.status, { ok: false, error: ready.error })
      if (stickerRequestStore.countActive(PUBLIC_STICKER_ACCOUNT_ID) >= MAX_ACTIVE_PUBLIC_STICKERS) {
        return json(res, 429, {
          ok: false,
          error: 'Hay muchos stickers en análisis en este momento. Inténtalo de nuevo en unos minutos.',
        })
      }
      const body = await readJson(req, MAX_STICKER_JSON_BYTES)
      const parsed = await parseStickerSubmission(body)
      if (!parsed.ok || !parsed.value) {
        return json(res, parsed.status || 400, {
          ok: false,
          error: parsed.error || 'No se pudo procesar el archivo.',
        })
      }
      const request = await createPublicStickerRequest(
        {
          kind: parsed.value.kind,
          mime: parsed.value.mime,
          filename: parsed.value.filename,
          note: parsed.value.note,
        },
        parsed.value.media
      )
      return json(res, 201, { ok: true, request: publicStickerView(request) })
    }

    const publicStickerMatch = pathname.match(/^\/api\/stickers\/public\/([a-zA-Z0-9_-]+)$/)
    if (publicStickerMatch && method === 'GET') {
      const request = getPublicStickerRequest(publicStickerMatch[1])
      if (!request) return json(res, 404, { ok: false, error: 'Solicitud no encontrada.' })
      return json(res, 200, { ok: true, request })
    }

    const session = this.requireSession(req, res)
    if (!session) return
    const scope = this.sessionScope(session)

    if (pathname === '/api/account' && method === 'GET') {
      const account = await webAccountStore.getById(session.accountId)
      if (!account) return json(res, 404, { ok: false, error: 'Cuenta no encontrada.' })
      return json(res, 200, { ok: true, account: publicAccount(account) })
    }

    if (pathname === '/api/stickers/admin/requests' && method === 'GET') {
      if (session.role !== 'owner') {
        return json(res, 403, { ok: false, error: 'Solo el administrador puede revisar solicitudes.' })
      }
      return json(res, 200, {
        ok: true,
        requests: stickerRequestStore.listAll().map(stickerRequestView),
      })
    }

    const stickerMediaMatch = pathname.match(/^\/api\/stickers\/requests\/([a-zA-Z0-9_-]+)\/media$/)
    if (stickerMediaMatch && (method === 'GET' || method === 'HEAD')) {
      if (session.role !== 'owner') {
        return json(res, 403, { ok: false, error: 'No puedes ver este archivo.' })
      }
      const request = stickerRequestStore.get(stickerMediaMatch[1])
      if (!request) return json(res, 404, { ok: false, error: 'Solicitud no encontrada.' })
      return await serveStickerMedia(
        req,
        res,
        stickerRequestStore.mediaPath(request),
        request.mime
      )
    }

    if (pathname === '/api/raylais/key' && method === 'POST') {
      if (!this.requireSession(req, res, true)) return
      const body = await readJson(req, 8 * 1024)
      const key = String(body?.key || '').trim()
      if (!/^rl_[A-Za-z0-9_-]{16,200}$/.test(key)) {
        return json(res, 400, { ok: false, error: 'La key debe empezar con rl_ y tener el formato de Raylais.' })
      }
      const valid = await validateRaylaisKey(key)
      if (!valid.ok) return json(res, 400, { ok: false, error: valid.error })
      const account = await webAccountStore.setRaylaisKey(
        session.accountId,
        encryptSecret(key),
        maskSecret(key)
      )
      try {
        await this.options.applyAccountKey?.(account.id, key)
      } catch (error: any) {
        console.log(`[web] No se pudo aplicar la key a los sub bots: ${error?.message || error}`)
      }
      return json(res, 200, { ok: true, account: publicAccount(account) })
    }

    if (pathname === '/api/admin/purge' && method === 'POST') {
      if (session.role !== 'owner') {
        return json(res, 403, { ok: false, error: 'Solo el administrador puede ejecutar la limpieza.' })
      }
      if (!this.requireSession(req, res, true)) return
      const body = await readJson(req, 8 * 1024)
      if (body?.confirm !== 'BORRAR') {
        return json(res, 400, {
          ok: false,
          error: 'Envía confirm="BORRAR" para ejecutar. Sin eso solo se muestra la simulación.',
        })
      }
      const result = await purgeUnregistered({
        dryRun: Boolean(body.dryRun),
        manager: this.options.manager,
        removeRemoteBot: this.options.removeRemoteBot,
      })
      if (!result.dryRun) {
        for (const account of result.accounts) this.removeAccountSessions(account.id)
      }
      return json(res, 200, { ok: true, result })
    }

    const botSettingsMatch = pathname.match(/^\/api\/bots\/(\d+)\/settings$/)
    if (botSettingsMatch) {
      if (!this.requireSession(req, res, method !== 'GET')) return
      const botId = botSettingsMatch[1]
      const snapshot = await this.options.manager.snapshot(scope)
      const isMain = snapshot.main.botId === botId
      const bot = snapshot.bots.find(item => item.botId === botId)
      if (isMain ? session.role !== 'owner' : !bot) {
        return json(res, 404, { ok: false, error: 'Bot no encontrado.' })
      }
      if (method === 'GET') {
        return json(res, 200, {
          ok: true,
          data: {
            botId,
            main: isMain,
            name: isMain ? snapshot.main.name : bot?.name || botId,
            phone: isMain ? botId : bot?.phone || botId,
            settings: getSettings(botId),
          },
        })
      }
      if (method === 'PATCH' || method === 'PUT') {
        const body = await readJson(req, 32 * 1024)
        const patch: Record<string, any> = {}

        const textValue = (value: any, max: number) =>
          String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
        const httpUrl = (value: any, max = 1200) => {
          const text = String(value ?? '').trim()
          if (!text) return ''
          try {
            const parsed = new URL(text)
            if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
            return text.slice(0, max)
          } catch {
            return null
          }
        }

        if ('namebot' in body) {
          const value = textValue(body.namebot, 60)
          if (!value) return json(res, 400, { ok: false, error: 'El nombre no puede estar vacío.' })
          patch.namebot = value
        }
        if ('namebot2' in body) patch.namebot2 = textValue(body.namebot2, 60)
        if ('owner' in body) {
          const value = String(body.owner ?? '').replace(/[^\d]/g, '').slice(0, 20)
          patch.owner = value
        }
        if ('link' in body) {
          const value = body.link ? httpUrl(body.link, 300) : ''
          if (value === null) return json(res, 400, { ok: false, error: 'El enlace debe usar http o https.' })
          patch.link = value
        }
        if ('banner' in body) {
          const value = body.banner ? httpUrl(body.banner) : ''
          if (value === null) return json(res, 400, { ok: false, error: 'El banner debe ser una URL http o https.' })
          patch.banner = value
        }
        if ('menuGif' in body) {
          const value = body.menuGif ? httpUrl(body.menuGif) : ''
          if (value === null) return json(res, 400, { ok: false, error: 'El video/imagen del menú debe ser una URL http o https.' })
          patch.menuGif = value
        }
        if ('menuType' in body) {
          patch.menuType = ['auto', 'video', 'image'].includes(String(body.menuType))
            ? String(body.menuType)
            : 'auto'
        }
        if ('menuStyle' in body) {
          patch.menuStyle = ['clasico', 'minimal', 'tarjetas'].includes(String(body.menuStyle))
            ? String(body.menuStyle)
            : 'clasico'
        }
        if ('menuCustom' in body) {
          patch.menuCustom = String(body.menuCustom ?? '')
            .replace(/\r\n?/g, '\n')
            .slice(0, 6000)
        }
        if ('antiprivado' in body) patch.antiprivado = Boolean(body.antiprivado)
        if ('prefijo' in body) {
          const source = Array.isArray(body.prefijo) ? body.prefijo : String(body.prefijo || '').split(',')
          const values = [...new Set(source.map((item: any) => String(item).trim()).filter(Boolean))]
          if (!values.length) return json(res, 400, { ok: false, error: 'Agrega al menos un prefijo.' })
          patch.prefijo = values.slice(0, 5).map((item: string) => item.slice(0, 5))
        }
        if ('idcanal' in body) patch.idcanal = textValue(body.idcanal, 120)
        if ('namecanal' in body) patch.namecanal = textValue(body.namecanal, 120)

        if (!Object.keys(patch).length) {
          return json(res, 400, { ok: false, error: 'No hay cambios para guardar.' })
        }
        for (const [key, value] of Object.entries(patch)) updateSettings(botId, key, value)
        const settings = getSettings(botId)
        let remoteApplied: boolean | null = null
        if (!isMain) {
          remoteApplied = false
          try {
            remoteApplied = Boolean(await this.options.applyBotSettings?.(botId, settings))
          } catch (error: any) {
            console.log(`[web] no se pudieron aplicar los ajustes a ${botId}: ${error?.message || error}`)
          }
        }
        return json(res, 200, { ok: true, data: { botId, main: isMain, settings, remoteApplied } })
      }
      return json(res, 405, { ok: false, error: 'Método no permitido.' })
    }

    if (pathname === '/api/groups' && method === 'GET') {
      const chats = allChats()
      let ids: string[]
      if (session.role === 'owner') {
        ids = Object.keys(chats).filter(id => id.endsWith('@g.us'))
      } else {
        const owned = await this.options.manager.snapshot(scope)
        const set = new Set<string>()
        for (const bot of owned.bots) {
          const activity = getActivity(bot.botId)
          for (const id of Object.keys(activity.chats || {})) {
            if (id.endsWith('@g.us')) set.add(id)
          }
        }
        ids = [...set]
      }
      const groups = ids
        .map(id => getChat(id))
        .sort((a, b) => String(a.title || a.id).localeCompare(String(b.title || b.id), 'es'))
        .slice(0, 300)
        .map(chat => ({
          id: chat.id,
          title: chat.title || chat.id,
          antiLinks: Boolean(chat.moderation?.antiLinks),
          warnLimit: Number(chat.moderation?.warnLimit || 3),
          welcomeEnabled: Boolean(chat.welcome?.enabled),
          welcomeMessage: String(chat.welcome?.message || ''),
          farewellEnabled: Boolean(chat.farewell?.enabled),
          farewellMessage: String(chat.farewell?.message || ''),
          rules: String(chat.rules || ''),
          schedule: {
            enabled: Boolean(chat.schedule?.enabled),
            closeTime: String(chat.schedule?.closeTime || '22:00'),
            openTime: String(chat.schedule?.openTime || '08:00'),
            timezone: String(chat.schedule?.timezone || 'America/Bogota'),
            state: String(chat.schedule?.state || 'open'),
          },
        }))
      return json(res, 200, { ok: true, data: { groups } })
    }

    if (pathname.startsWith('/api/groups/') && (method === 'PATCH' || method === 'PUT')) {
      if (!this.requireSession(req, res, true)) return
      if (session.role !== 'owner') {
        return json(res, 403, { ok: false, error: 'Solo el administrador puede cambiar grupos.' })
      }
      const jid = pathname.slice('/api/groups/'.length)
      if (!jid.endsWith('@g.us')) return json(res, 400, { ok: false, error: 'Grupo no válido.' })
      const body = await readJson(req, 32 * 1024)
      const chat = getChat(jid)
      const clean = (value: any, max: number) => String(value ?? '').slice(0, max)
      const time = (value: any, fallback: string) =>
        /^\d{2}:\d{2}$/.test(String(value || '')) ? String(value) : fallback

      updateChat(jid, (record: any) => {
        if ('antiLinks' in body) {
          record.moderation = { ...(record.moderation || {}), antiLinks: Boolean(body.antiLinks) }
        }
        if ('warnLimit' in body) {
          const limit = Math.max(1, Math.min(10, Number(body.warnLimit) || 3))
          record.moderation = { ...(record.moderation || {}), warnLimit: limit }
        }
        if ('welcome' in body && body.welcome && typeof body.welcome === 'object') {
          record.welcome = {
            ...(record.welcome || {}),
            enabled: Boolean(body.welcome.enabled),
            message: clean(body.welcome.message ?? record.welcome?.message ?? '', 4000),
          }
        }
        if ('farewell' in body && body.farewell && typeof body.farewell === 'object') {
          record.farewell = {
            ...(record.farewell || {}),
            enabled: Boolean(body.farewell.enabled),
            message: clean(body.farewell.message ?? record.farewell?.message ?? '', 4000),
          }
        }
        if ('rules' in body) record.rules = clean(body.rules, 4000)
        if ('schedule' in body && body.schedule && typeof body.schedule === 'object') {
          record.schedule = {
            ...(record.schedule || {}),
            enabled: Boolean(body.schedule.enabled),
            closeTime: time(body.schedule.closeTime, record.schedule?.closeTime || '22:00'),
            openTime: time(body.schedule.openTime, record.schedule?.openTime || '08:00'),
            timezone: clean(body.schedule.timezone || record.schedule?.timezone || 'America/Bogota', 80),
            state: ['open', 'closed'].includes(String(body.schedule.state))
              ? String(body.schedule.state)
              : record.schedule?.state || 'open',
          }
        }
        return record
      })
      return json(res, 200, { ok: true, data: { id: jid } })
    }

    if (pathname === '/api/overview' && method === 'GET') {
      const snapshot = await this.options.manager.snapshot(scope)
      const bots = snapshot.bots.map(bot => {
        const remote = this.options.remoteView?.(bot.botId)
        return remote ? { ...bot, ...remote } : bot
      })
      return json(res, 200, { ok: true, data: { ...snapshot, bots } })
    }

    if (pathname === '/api/pairings' && method === 'POST') {
      if (!this.requireSession(req, res, true)) return
      const body = await readJson(req, 8 * 1024)
      const pairings = this.options.pairing || this.options.manager
      const data = await pairings.createPairing({
        method: body.method === 'code' ? 'code' : 'qr',
        phone: body.phone,
        managerPhone: session.phone,
        ownerAccountId: session.accountId,
      })
      return json(res, 201, { ok: true, data })
    }

    const pairingMatch = pathname.match(/^\/api\/pairings\/([a-zA-Z0-9_-]+)$/)
    if (pairingMatch && method === 'GET') {
      const pairings = this.options.pairing || this.options.manager
      const data = await pairings.getPairing(pairingMatch[1], scope)
      if (!data) return json(res, 404, { ok: false, error: 'Vinculación no encontrada.' })
      return json(res, 200, { ok: true, data })
    }
    if (pairingMatch && method === 'DELETE') {
      if (!this.requireSession(req, res, true)) return
      const pairings = this.options.pairing || this.options.manager
      const removed = await pairings.cancelPairing(pairingMatch[1], scope)
      if (!removed) return json(res, 404, { ok: false, error: 'Vinculación no encontrada.' })
      return json(res, 200, { ok: true })
    }

    const botAction = pathname.match(/^\/api\/bots\/(\d+)\/(start|stop)$/)
    if (botAction && method === 'POST') {
      if (!this.requireSession(req, res, true)) return
      const botId = botAction[1]
      if (botAction[2] === 'start') {
        await this.options.manager.startBot(botId, scope)
      } else {
        await this.options.manager.stopBot(botId, scope)
        try {
          await this.options.stopRemoteBot?.(botId)
        } catch (error: any) {
          console.log(`[web] no se pudo detener el sub bot remoto ${botId}: ${error?.message || error}`)
        }
      }
      return json(res, 200, { ok: true, data: await this.options.manager.snapshot(scope) })
    }

    const botMatch = pathname.match(/^\/api\/bots\/(\d+)$/)
    if (botMatch && method === 'DELETE') {
      if (!this.requireSession(req, res, true)) return
      await this.options.manager.removeBot(botMatch[1], scope)
      try {
        await this.options.removeRemoteBot?.(botMatch[1])
      } catch (error: any) {
        console.log(`[web] no se pudo limpiar el sub bot remoto ${botMatch[1]}: ${error?.message || error}`)
      }
      return json(res, 200, { ok: true, data: await this.options.manager.snapshot(scope) })
    }

    return json(res, 404, { ok: false, error: 'Ruta no encontrada.' })
  }
}

export function removeWebAccountSessions(accountIds: Iterable<string>): void {
  activeWebServer?.removeAccountSessionsFor(accountIds)
}

export async function startSubBotWebServer(options: WebOptions) {
  const server = new SubBotWebServer(options)
  const address = await server.start()
  return {
    server,
    ...address,
    stop: () => server.stop(),
  }
}
