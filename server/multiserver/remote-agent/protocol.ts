import crypto from 'node:crypto'

export const MULTISERVER_VERSION = '1.0.0'
export const DEFAULT_HEARTBEAT_MS = 5_000
export const DEFAULT_STALE_MS = 20_000
export const DEFAULT_MAX_BOTS = 10
export const DEFAULT_RESERVE_MEM_MB = 512
export const DEFAULT_MAX_LOAD_PER_CORE = 1.2
export const DEFAULT_AGENT_PORT = 4100
export const DEFAULT_SESSION_MAX_BYTES = 32 * 1024 * 1024
export const DEFAULT_SESSION_MAX_FILES = 20_000
export const MAX_SESSION_MAX_FILES = 100_000
export const SUBBOT_FATAL_EXIT_CODE = 42

export type NodeRuntimeStatus = 'connecting' | 'online' | 'offline' | 'draining' | 'error'
export type BotRuntimeStatus = 'starting' | 'running' | 'stopping' | 'stopped' | 'exited' | 'error'

export type AgentSubBotBrowser = 'android' | 'ubuntu' | 'macos' | 'windows' | 'baileys'

export type AgentSubBotRecord = {
  botId: string
  name: string
  phone: string
  sessionId: string
  managerPhone: string
  ownerAccountId: string
  enabled: boolean
  createdAt: string
  lastStartedAt: string | null
  lastStoppedAt: string | null
  lastError: string | null
  browser?: AgentSubBotBrowser
}

export type SessionFile = {
  path: string
  data: string
  mode?: number
}

export type SessionBundle = {
  sessionId: string
  files: SessionFile[]
}

export type AgentSessionExport = {
  record: AgentSubBotRecord | null
  session: SessionBundle | null
}

export type NodeMetrics = {
  cpuCores: number
  load1: number
  load5: number
  load15: number
  cpuPercent: number
  cpuLoadPerCore: number
  memTotal: number
  memFree: number
  memUsed: number
  memPercent: number
  diskTotal: number
  diskFree: number
  diskPercent: number
  uptimeSec: number
  sampledAt: string
}

export type BotRuntime = {
  botId: string
  name: string
  status: BotRuntimeStatus
  pid: number | null
  startedAt: string | null
  stoppedAt: string | null
  restarts: number
  exitCode: number | null
  lastError: string | null
  sessionId?: string | null
}

export type AgentState = {
  nodeId: string
  name: string
  version: string
  hostname: string
  platform: string
  arch: string
  pid: number
  startedAt: string
  uptimeSec: number
  drain: boolean
  maxBots: number
  reserveMemMb: number
  maxLoadPerCore: number
  realBots: boolean
  metrics: NodeMetrics
  bots: BotRuntime[]
}

export type NodeConfig = {
  id: string
  name: string
  host: string
  port: number
  token: string
  secure: boolean
  enabled: boolean
  maxBots: number
  reserveMemMb: number
  maxLoadPerCore: number
  createdAt: string
  updatedAt: string
}

export type Assignment = {
  botId: string
  nodeId: string
  name: string
  env: Record<string, string>
  status: BotRuntimeStatus | 'assigned'
  createdAt: string
  updatedAt: string
  movedAt: string | null
  lastError: string | null
  restartAttempts?: number
  nextRestartAt?: string | null
  sessionMode?: 'main' | 'node'
}

export type NodeView = Omit<NodeConfig, 'token'> & {
  status: NodeRuntimeStatus
  lastSeenAt: string | null
  lastError: string | null
  metrics: NodeMetrics | null
  bots: BotRuntime[]
  assignments: number
  score: number | null
  realBots: boolean
}

export type ControllerSnapshot = {
  version: string
  now: string
  nodes: NodeView[]
  assignments: Assignment[]
}

export type AgentIdentity = {
  nodeId: string
  name: string
  token: string
  createdAt: string
}

export type AddNodeInput = {
  host: string
  port: number
  token: string
  name: string
  secure?: boolean
  maxBots?: number
  reserveMemMb?: number
  maxLoadPerCore?: number
}

export type AssignBotInput = {
  botId: string
  name?: string
  env?: Record<string, string>
  nodeId?: string
  record?: AgentSubBotRecord
  session?: SessionBundle
  remoteSession?: boolean
  sessionMode?: 'main' | 'node'
}

export type RemotePairingView = {
  sessionId: string
  pairId?: string
  method: 'qr' | 'code' | null
  status: 'pairing' | 'connecting' | 'online' | 'offline' | 'disabled' | 'error' | 'completed'
  botId: string
  qr: string
  code: string
  error: string
  ownerAccountId?: string
  record?: AgentSubBotRecord | null
}

export type AgentAssignInput = {
  botId: string
  name?: string
  env?: Record<string, string>
  record?: AgentSubBotRecord
  session?: SessionBundle
}

export type WsLogEntry = {
  at: string
  level: 'info' | 'warn' | 'error'
  scope: string
  event: string
  nodeId?: string
  nodeName?: string
  botId?: string
  message?: string
  data?: unknown
}

export type WsAgentMessage =
  | { type: 'hello'; state: AgentState }
  | { type: 'state'; state: AgentState }
  | { type: 'pong'; at: string }
  | { type: 'log'; entry: WsLogEntry }

export type WsControllerMessage =
  | { type: 'ping'; at: string }
  | { type: 'hello'; controller: string; version: string }

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

export function toErrorMessage(error: unknown): string {
  return String((error as any)?.message || error || 'Error desconocido').slice(0, 500)
}

export function toNumber(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) return fallback
  return clamp(parsed, min, max)
}

export function toBoolean(value: unknown, fallback = false): boolean {
  if (typeof value === 'boolean') return value
  if (typeof value === 'number') return value !== 0
  if (typeof value === 'string') {
    if (/^(1|true|yes|on|si|sí)$/i.test(value.trim())) return true
    if (/^(0|false|no|off)$/i.test(value.trim())) return false
  }
  return fallback
}

export function normalizeHost(value: unknown): string {
  let raw = String(value || '').trim()
  raw = raw.replace(/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//, '')
  raw = raw.replace(/\/.*$/, '')
  if (raw.startsWith('[')) {
    const end = raw.indexOf(']')
    if (end > 0) raw = raw.slice(1, end)
  } else if ((raw.match(/:/g) || []).length === 1) {
    raw = raw.replace(/:\d+$/, '')
  }
  raw = raw.trim()
  if (!raw || raw.length > 255 || /\s/.test(raw)) throw new Error('Host inválido.')
  return raw
}

export function normalizePort(value: unknown): number {
  const port = Number(value)
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Puerto inválido.')
  return port
}

export function parseEndpoint(value: unknown, fallbackPort = DEFAULT_AGENT_PORT): { host: string; port: number } {
  const raw = String(value || '').trim()
  if (!raw) throw new Error('Indica la IP o el host del servidor.')
  const ipv6 = raw.match(/^\[([^\]]+)\](?::(\d+))?$/)
  if (ipv6) return { host: normalizeHost(ipv6[1]), port: normalizePort(ipv6[2] || fallbackPort) }
  const match = raw.match(/^([^:]+):(\d+)$/)
  if (match && !raw.includes('::')) return { host: normalizeHost(match[1]), port: normalizePort(match[2]) }
  return { host: normalizeHost(raw), port: normalizePort(fallbackPort) }
}

export function normalizeNodeName(value: unknown, fallback = ''): string {
  const name = String(value || fallback || '').trim().replace(/\s+/g, ' ').slice(0, 60)
  if (!name) throw new Error('El nombre del servidor es obligatorio.')
  return name
}

export function normalizeToken(value: unknown): string {
  const token = String(value || '').trim()
  if (!token) throw new Error('El token es obligatorio.')
  if (token.length < 12 || token.length > 512) throw new Error('El token debe tener entre 12 y 512 caracteres.')
  return token
}

export function normalizeBotId(value: unknown): string {
  const botId = String(value || '').trim()
  if (!/^[a-zA-Z0-9_-]{1,80}$/.test(botId)) throw new Error('ID de sub bot inválido.')
  return botId
}

export function normalizeSessionId(value: unknown): string {
  const sessionId = String(value || '').trim()
  if (!/^[a-zA-Z0-9_-]{8,80}$/.test(sessionId)) throw new Error('ID de sesión inválido.')
  return sessionId
}

function text(value: unknown, max = 160): string {
  return String(value ?? '').trim().slice(0, max)
}

function optionalDate(value: unknown): string | null {
  const raw = String(value || '').trim()
  if (!raw) return null
  const date = new Date(raw)
  return Number.isNaN(date.getTime()) ? null : date.toISOString()
}

export function normalizeAgentRecord(value: unknown): AgentSubBotRecord | null {
  try {
    const input = value as Partial<AgentSubBotRecord>
    const botId = normalizeBotId(input?.botId)
    const rawBrowser = String(input?.browser || '').trim().toLowerCase()
    const browser = rawBrowser === 'desktop' ? 'ubuntu' : rawBrowser
    const validBrowser: AgentSubBotBrowser | null =
      browser === 'android' || browser === 'ubuntu' || browser === 'macos' || browser === 'windows' || browser === 'baileys'
        ? browser
        : null
    return {
      botId,
      name: text(input?.name, 80) || botId,
      phone: String(input?.phone || botId).replace(/\D/g, '').slice(0, 15) || botId,
      sessionId: normalizeSessionId(input?.sessionId),
      managerPhone: String(input?.managerPhone || '').replace(/\D/g, '').slice(0, 15),
      ownerAccountId: text(input?.ownerAccountId, 80),
      enabled: input?.enabled !== false,
      createdAt: optionalDate(input?.createdAt) || new Date().toISOString(),
      lastStartedAt: optionalDate(input?.lastStartedAt),
      lastStoppedAt: optionalDate(input?.lastStoppedAt),
      lastError: input?.lastError ? text(input.lastError, 500) : null,
      ...(validBrowser ? { browser: validBrowser } : {}),
    }
  } catch {
    return null
  }
}

export function normalizeSessionBundle(
  value: unknown,
  expectedSessionId?: string,
  maxFiles = DEFAULT_SESSION_MAX_FILES
): SessionBundle | null {
  if (!value || typeof value !== 'object') return null
  const input = value as Partial<SessionBundle>
  let sessionId: string
  try {
    sessionId = normalizeSessionId(input.sessionId)
  } catch {
    return null
  }
  if (expectedSessionId && sessionId !== expectedSessionId) return null
  if (!Array.isArray(input.files)) return { sessionId, files: [] }
  const limit = Math.max(1, Math.min(MAX_SESSION_MAX_FILES, Math.round(maxFiles)))
  if (input.files.length > limit) return null
  const files: SessionFile[] = []
  for (const raw of input.files) {
    if (!raw || typeof raw !== 'object') continue
    const file = raw as Partial<SessionFile>
    const relative = String(file.path || '').replace(/\\/g, '/').trim()
    if (!relative || relative.length > 300 || relative.startsWith('/')) continue
    if (relative.split('/').some(part => !part || part === '.' || part === '..')) continue
    if (typeof file.data !== 'string' || !file.data) continue
    files.push({
      path: relative,
      data: file.data,
      mode: Number.isInteger(file.mode) ? Number(file.mode) & 0o777 : 0o600,
    })
  }
  return { sessionId, files }
}

export function normalizeEnv(value: unknown): Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const env: Record<string, string> = {}
  for (const [key, raw] of Object.entries(value as Record<string, unknown>).slice(0, 64)) {
    if (!/^[A-Za-z_][A-Za-z0-9_]{0,80}$/.test(key)) continue
    if (raw === null || raw === undefined) continue
    env[key] = String(raw).slice(0, 2_000)
  }
  return env
}

export function tokensEqual(left: unknown, right: unknown): boolean {
  const a = Buffer.from(String(left || ''), 'utf8')
  const b = Buffer.from(String(right || ''), 'utf8')
  if (!a.length || a.length !== b.length) return false
  return crypto.timingSafeEqual(a, b)
}

export function bearerToken(header: unknown): string {
  const raw = String(header || '').trim()
  const match = raw.match(/^Bearer\s+(.+)$/i)
  return match ? match[1].trim() : ''
}

export function requestToken(req: { headers?: Record<string, unknown>; url?: string }): string {
  const header = bearerToken(req.headers?.authorization)
  if (header) return header
  try {
    const url = new URL(String(req.url || ''), 'http://localhost')
    return String(url.searchParams.get('token') || '')
  } catch {
    return ''
  }
}

export function randomToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('base64url')
}

export function randomNodeId(): string {
  return `node-${crypto.randomBytes(6).toString('hex')}`
}

export function isBotOnline(bot: BotRuntime | undefined): boolean {
  return bot?.status === 'running' || bot?.status === 'starting'
}

export function nodeLoadPerCore(state: AgentState | null): number {
  if (!state) return 0
  const measured = Number(state.metrics.cpuLoadPerCore)
  if (Number.isFinite(measured) && measured >= 0) return measured
  return state.metrics.load1 / Math.max(1, state.metrics.cpuCores)
}

export function nodeScore(state: AgentState | null, config: Pick<NodeConfig, 'maxBots' | 'reserveMemMb' | 'maxLoadPerCore'>): number {
  if (!state) return 0
  const totalMb = state.metrics.memTotal / 1_000_000
  const freeMb = state.metrics.memFree / 1_000_000
  const usable = Math.max(1, totalMb - config.reserveMemMb)
  const memHeadroom = clamp((freeMb - config.reserveMemMb) / usable, 0, 1)
  const loadHeadroom = clamp(1 - nodeLoadPerCore(state) / Math.max(0.1, config.maxLoadPerCore), 0, 1)
  const maxBots = Math.min(config.maxBots, state.maxBots)
  const slotHeadroom = clamp(1 - state.bots.length / Math.max(1, maxBots), 0, 1)
  return Number((memHeadroom * 0.45 + loadHeadroom * 0.35 + slotHeadroom * 0.2).toFixed(4))
}

export function nodeHasCapacity(
  state: AgentState | null,
  config: Pick<NodeConfig, 'maxBots' | 'reserveMemMb' | 'maxLoadPerCore'>
): boolean {
  if (!state || state.drain) return false
  const maxBots = Math.min(config.maxBots, state.maxBots)
  if (state.bots.length >= maxBots) return false
  const freeMb = state.metrics.memFree / 1_000_000
  if (freeMb < config.reserveMemMb) return false
  return nodeLoadPerCore(state) <= config.maxLoadPerCore
}

export function nodeIsOverloaded(
  state: AgentState | null,
  config: Pick<NodeConfig, 'maxBots' | 'reserveMemMb' | 'maxLoadPerCore'>
): boolean {
  if (!state) return true
  const maxBots = Math.min(config.maxBots, state.maxBots)
  if (state.bots.length > maxBots) return true
  const freeMb = state.metrics.memFree / 1_000_000
  if (freeMb < config.reserveMemMb) return true
  return nodeLoadPerCore(state) > config.maxLoadPerCore
}
