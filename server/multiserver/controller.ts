import fs from 'node:fs'
import path from 'node:path'
import readline from 'node:readline/promises'
import { stdin as input, stdout as output } from 'node:process'
import { pathToFileURL } from 'node:url'
import WebSocket from 'ws'
import { subBotStore, type SubBotRecord } from '../../core/subbots/store.ts'
import { SUBBOT_SHARED_ENV_KEYS } from '../../core/subbots/sharedEnv.ts'
import { multiServerStore } from './store.ts'
import { logEvent } from './logger.ts'
import {
  DEFAULT_HEARTBEAT_MS,
  DEFAULT_MAX_BOTS,
  DEFAULT_MAX_LOAD_PER_CORE,
  DEFAULT_RESERVE_MEM_MB,
  DEFAULT_SESSION_MAX_BYTES,
  DEFAULT_SESSION_MAX_FILES,
  MAX_SESSION_MAX_FILES,
  MULTISERVER_VERSION,
  normalizeBotId,
  normalizeEnv,
  normalizeHost,
  normalizeNodeName,
  normalizePort,
  normalizeSessionId,
  normalizeToken,
  nodeHasCapacity,
  nodeIsOverloaded,
  nodeScore,
  randomNodeId,
  toBoolean,
  toErrorMessage,
  toNumber,
  type AddNodeInput,
  type AgentState,
  type Assignment,
  type AssignBotInput,
  type BotRuntimeStatus,
  type ControllerSnapshot,
  type NodeConfig,
  type NodeRuntimeStatus,
  type NodeView,
  type SessionBundle,
  type SessionFile,
  type RemotePairingView,
  type WsAgentMessage,
} from './remote-agent/protocol.ts'

type NodeRuntime = {
  config: NodeConfig
  status: NodeRuntimeStatus
  state: AgentState | null
  socket: any
  lastSeenAt: number | null
  lastError: string | null
  reconnectTimer: NodeJS.Timeout | null
  reconnectAttempts: number
  refreshing: boolean
}

export type ControllerHooks = {
  setExternalBot?: (botId: string, external: boolean) => void | Promise<void>
  stopLocalBot?: (botId: string) => void | Promise<void>
  startLocalBot?: (botId: string) => void | Promise<void>
  disableLocalBot?: (botId: string) => void | Promise<void>
}

type ControllerOptions = {
  maintainMs: number
  staleMs: number
  requestTimeoutMs: number
  moveCooldownMs: number
  importIntervalMs: number
  rebalanceThreshold: number
  autoImport: boolean
  autoRebalance: boolean
  hooks: ControllerHooks
}

type ParsedArgs = {
  command: string
  target: string
  flags: Map<string, string | true>
}

const LOCAL_SESSION_ROOT = path.resolve(
  process.env.SUBBOT_SESSION_DIR || path.join('Sessions', 'SubBots')
)
const SESSION_MAX_BYTES = Math.round(
  toNumber(process.env.MULTISERVER_SESSION_MAX_MB, DEFAULT_SESSION_MAX_BYTES / 1_000_000, 1, 256) *
    1_000_000
)
const SESSION_MAX_FILES = Math.round(
  toNumber(
    process.env.MULTISERVER_SESSION_MAX_FILES,
    DEFAULT_SESSION_MAX_FILES,
    1,
    MAX_SESSION_MAX_FILES
  )
)

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

function isPermanentBotError(value: unknown): boolean {
  const text = String(value || '').toLowerCase()
  if (!text) return false
  return /(deshabilitó|volver a vincular|cerrada desde whatsapp|rechazó esta sesión|logged out|forbidden|sesión de este sub bot no existe)/i.test(
    text
  )
}

function isWorkerResourceError(value: unknown): boolean {
  const text = String(value || '').toLowerCase()
  if (!text) return false
  return /(newosproc|failed to create new os thread|errno=11|transformerror|service was stopped|eagain|no hay memoria|sin recursos)/i.test(
    text
  )
}

const MAX_RESTART_ATTEMPTS = 3
const RESTART_BACKOFF_MS = [30_000, 120_000, 600_000]

function formatMb(bytes: number): string {
  const mb = Number(bytes || 0) / 1_000_000
  if (mb >= 1_000) return `${(mb / 1_000).toFixed(1)} GB`
  return `${Math.round(mb)} MB`
}

function formatUptime(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds))
  const days = Math.floor(total / 86_400)
  const hours = Math.floor((total % 86_400) / 3_600)
  const minutes = Math.floor((total % 3_600) / 60)
  if (days) return `${days}d ${hours}h`
  if (hours) return `${hours}h ${minutes}m`
  return `${minutes}m`
}


function safeSessionFile(value: unknown): string {
  const relative = String(value || '').replace(/\\/g, '/').trim()
  if (!relative || relative.length > 300 || relative.startsWith('/')) {
    throw new Error('Ruta de sesión inválida.')
  }
  const parts = relative.split('/')
  if (parts.some(part => !part || part === '.' || part === '..' || part.includes(':'))) {
    throw new Error('Ruta de sesión inválida.')
  }
  return parts.join(path.sep)
}

async function readLocalSession(sessionId: string): Promise<SessionBundle> {
  const id = normalizeSessionId(sessionId)
  const root = path.join(LOCAL_SESSION_ROOT, id)
  if (!fs.existsSync(root)) throw new Error('La sesión del sub bot no existe en el servidor principal.')
  const files: SessionFile[] = []
  let total = 0
  const walk = async (dir: string, prefix = '') => {
    for (const entry of await fs.promises.readdir(dir, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) continue
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        await walk(full, relative)
        continue
      }
      if (!entry.isFile()) continue
      if (files.length >= SESSION_MAX_FILES) {
        throw new Error('La sesión tiene demasiados archivos.')
      }
      const stat = await fs.promises.stat(full)
      if (total + stat.size > SESSION_MAX_BYTES) {
        throw new Error('La sesión del sub bot es demasiado grande para sincronizarla.')
      }
      total += stat.size
      files.push({
        path: relative,
        data: (await fs.promises.readFile(full)).toString('base64'),
        mode: stat.mode & 0o777,
      })
    }
  }
  await walk(root)
  if (!files.some(file => file.path === 'creds.json')) {
    throw new Error('La sesión no tiene creds.json; el sub bot no puede moverse.')
  }
  return { sessionId: id, files }
}

async function writeLocalSession(bundle: SessionBundle): Promise<void> {
  const id = normalizeSessionId(bundle.sessionId)
  const root = path.join(LOCAL_SESSION_ROOT, id)
  await fs.promises.mkdir(root, { recursive: true })
  if (bundle.files.length > SESSION_MAX_FILES) {
    throw new Error('La sesión tiene demasiados archivos.')
  }
  let total = 0
  for (const file of bundle.files) {
    const relative = safeSessionFile(file.path)
    const data = Buffer.from(String(file.data || ''), 'base64')
    total += data.length
    if (!data.length || total > SESSION_MAX_BYTES) {
      throw new Error('La sesión del sub bot es demasiado grande para guardarla.')
    }
    const target = path.join(root, relative)
    const resolved = path.resolve(target)
    if (!resolved.startsWith(`${path.resolve(root)}${path.sep}`)) {
      throw new Error('Ruta de sesión inválida.')
    }
    await fs.promises.mkdir(path.dirname(resolved), { recursive: true })
    const temporary = `${resolved}.${process.pid}.${Date.now()}.tmp`
    await fs.promises.writeFile(temporary, data, { mode: Number(file.mode) || 0o600 })
    await fs.promises.rename(temporary, resolved)
    await fs.promises.chmod(resolved, Number(file.mode) || 0o600).catch(() => undefined)
  }
}

function parseArgs(argv: string[]): ParsedArgs {
  const flags = new Map<string, string | true>()
  let command = 'run'
  let target = ''
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (!arg.startsWith('--')) {
      if (!target) target = arg
      continue
    }
    const key = arg.slice(2)
    const next = argv[index + 1]
    if (next && !next.startsWith('--')) {
      flags.set(key, next)
      index += 1
    } else {
      flags.set(key, true)
    }
  }
  for (const name of ['add', 'list', 'status', 'assign', 'stop', 'restart', 'move', 'rebalance', 'drain', 'resume', 'remove', 'run']) {
    if (flags.has(name)) {
      command = name
      break
    }
  }
  return { command, target, flags }
}

function flag(parsed: ParsedArgs, name: string): string {
  const value = parsed.flags.get(name)
  return typeof value === 'string' ? value : ''
}

function hasFlag(parsed: ParsedArgs, name: string): boolean {
  return parsed.flags.has(name)
}

export class MultiServerController {
  private runtimes = new Map<string, NodeRuntime>()
  private options: ControllerOptions
  private timer: NodeJS.Timeout | null = null
  private maintaining = false
  private purging = false
  private reconciling = false
  private stopping = false
  private started = false
  private lastReconcileAt = 0
  private failedImports = new Map<string, number>()
  private stoppingOrphans = new Set<string>()
  private pendingAssignments = new Set<string>()
  private localStopped = new Set<string>()
  private assignmentQueues = new Map<string, Promise<unknown>>()
  private pinnedWaitLog = new Map<string, number>()
  private heldAssignments = new Set<string>()
  private pairingNodes = new Map<string, { nodeId: string; ownerAccountId: string }>()
  private sharedEnv: Record<string, string> = {}

  constructor(options: Partial<ControllerOptions> = {}) {
    this.options = {
      maintainMs: Math.round(
        toNumber(
          options.maintainMs || process.env.MULTISERVER_MAINTAIN_MS,
          10_000,
          2_000,
          120_000
        )
      ),
      staleMs: Math.round(
        toNumber(
          options.staleMs || process.env.MULTISERVER_STALE_MS,
          Math.max(20_000, DEFAULT_HEARTBEAT_MS * 4),
          5_000,
          300_000
        )
      ),
      requestTimeoutMs: Math.round(
        toNumber(options.requestTimeoutMs, 8_000, 1_000, 60_000)
      ),
      moveCooldownMs: Math.round(
        toNumber(
          options.moveCooldownMs || process.env.MULTISERVER_MOVE_COOLDOWN_MS,
          60_000,
          5_000,
          600_000
        )
      ),
      importIntervalMs: Math.round(
        toNumber(
          options.importIntervalMs || process.env.MULTISERVER_IMPORT_INTERVAL_MS,
          30_000,
          5_000,
          600_000
        )
      ),
      rebalanceThreshold: toNumber(
        options.rebalanceThreshold || process.env.MULTISERVER_REBALANCE_THRESHOLD,
        0.2,
        0.01,
        1
      ),
      autoImport:
        options.autoImport ??
        (Boolean(options.hooks?.stopLocalBot) && toBoolean(process.env.MULTISERVER_AUTO_IMPORT, true)),
      autoRebalance:
        options.autoRebalance ?? toBoolean(process.env.MULTISERVER_AUTO_REBALANCE, false),
      hooks: options.hooks || {},
    }
  }

  setHooks(hooks: ControllerHooks) {
    this.options.hooks = { ...this.options.hooks, ...hooks }
  }

  setSharedEnv(env: Record<string, string>) {
    this.sharedEnv = normalizeEnv(env)
  }

  hasOnlineNode(): boolean {
    return [...this.runtimes.values()].some(
      runtime =>
        runtime.config.enabled &&
        (runtime.status === 'online' || runtime.status === 'draining') &&
        Boolean(runtime.state) &&
        !runtime.state?.drain
    )
  }

  get storeFile(): string {
    return multiServerStore.file
  }

  async start(): Promise<void> {
    if (this.started) return
    this.started = true
    this.stopping = false
    for (const config of multiServerStore.nodes()) {
      const runtime: NodeRuntime = {
        config,
        status: 'offline',
        state: null,
        socket: null,
        lastSeenAt: null,
        lastError: null,
        reconnectTimer: null,
        reconnectAttempts: 0,
        refreshing: false,
      }
      this.runtimes.set(config.id, runtime)
      if (config.enabled) this.connectNode(runtime)
    }
    this.timer = setInterval(() => {
      void this.maintain()
    }, this.options.maintainMs)
    this.timer.unref?.()
    logEvent('info', {
      scope: 'controller',
      event: 'started',
      message: `${this.runtimes.size} nodo(s), ${multiServerStore.assignments().length} sub bot(s) fijos.`,
    })
    if (/^(1|true|yes|on)$/i.test(String(process.env.MULTISERVER_PURGE_ORPHANS || ''))) {
      void (async () => {
        const enabled = [...this.runtimes.values()].filter(runtime => runtime.config.enabled)
        const deadline = Date.now() + 45_000
        while (
          Date.now() < deadline &&
          enabled.some(runtime => runtime.status !== 'online' && runtime.status !== 'draining')
        ) {
          await wait(500)
        }
        if (!this.hasOnlineNode()) {
          logEvent('error', {
            scope: 'controller',
            event: 'purge-on-start-skipped',
            message: 'No hay nodos online para purgar.',
          })
          return
        }
        await this.purgeNodes()
      })().catch(error => {
        logEvent('error', {
          scope: 'controller',
          event: 'purge-on-start-failed',
          message: toErrorMessage(error),
          error,
        })
      })
    }
  }

  async shutdown(): Promise<void> {
    this.stopping = true
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    for (const runtime of this.runtimes.values()) {
      if (runtime.reconnectTimer) clearTimeout(runtime.reconnectTimer)
      runtime.reconnectTimer = null
      if (runtime.socket) {
        try {
          runtime.socket.close()
        } catch {
        }
      }
      runtime.socket = null
    }
  }

  private connectNode(runtime: NodeRuntime) {
    if (this.stopping || !runtime.config.enabled) return
    if (runtime.socket && (runtime.socket.readyState === 0 || runtime.socket.readyState === 1)) return
    if (runtime.reconnectTimer) clearTimeout(runtime.reconnectTimer)
    runtime.reconnectTimer = null
    runtime.status = 'connecting'
    runtime.lastError = null

    const scheme = runtime.config.secure ? 'wss' : 'ws'
    const host = runtime.config.host.includes(':') ? `[${runtime.config.host}]` : runtime.config.host
    const url = `${scheme}://${host}:${runtime.config.port}/ws?token=${encodeURIComponent(runtime.config.token)}`
    let socket: any
    try {
      socket = new WebSocket(url, { handshakeTimeout: this.options.requestTimeoutMs })
    } catch (error) {
      runtime.lastError = toErrorMessage(error)
      runtime.status = 'offline'
      this.scheduleReconnect(runtime)
      return
    }
    runtime.socket = socket

    socket.on('open', () => {
      if (runtime.socket !== socket) return
      runtime.status = 'online'
      runtime.lastSeenAt = Date.now()
      runtime.reconnectAttempts = 0
      logEvent('info', {
        scope: 'controller',
        event: 'node-online',
        nodeId: runtime.config.id,
        nodeName: runtime.config.name,
        message: `${runtime.config.host}:${runtime.config.port}`,
      })
    })

    socket.on('message', (data: any) => {
      if (runtime.socket !== socket) return
      try {
        const message = JSON.parse(String(data)) as WsAgentMessage
        if (message.type === 'hello' || message.type === 'state') {
          this.applyState(runtime, message.state)
          return
        }
        if (message.type === 'log' && message.entry?.message) {
          const level =
            message.entry.level === 'error'
              ? 'error'
              : message.entry.level === 'warn'
                ? 'warn'
                : 'info'
          const extra =
            message.entry.data && typeof message.entry.data === 'object'
              ? (message.entry.data as Record<string, unknown>)
              : undefined
          logEvent(level, {
            scope: 'agent',
            event: message.entry.event || 'log',
            nodeId: runtime.config.id,
            nodeName: runtime.config.name,
            botId: message.entry.botId,
            message: message.entry.message,
            data: extra,
          })
        }
      } catch {
      }
    })

    socket.on('error', (error: any) => {
      if (runtime.socket !== socket) return
      runtime.lastError = toErrorMessage(error)
      logEvent('warn', {
        scope: 'controller',
        event: 'node-error',
        nodeId: runtime.config.id,
        nodeName: runtime.config.name,
        message: runtime.lastError,
      })
    })

    socket.on('close', () => {
      if (runtime.socket !== socket) return
      runtime.socket = null
      if (runtime.status !== 'offline') runtime.status = 'offline'
      logEvent('warn', {
        scope: 'controller',
        event: 'node-offline',
        nodeId: runtime.config.id,
        nodeName: runtime.config.name,
        message: runtime.lastError || 'sin conexión',
      })
      if (!this.stopping) this.scheduleReconnect(runtime)
    })
  }

  private scheduleReconnect(runtime: NodeRuntime) {
    if (this.stopping || !runtime.config.enabled || runtime.reconnectTimer) return
    if (runtime.socket && (runtime.socket.readyState === 0 || runtime.socket.readyState === 1)) return
    const delay = Math.min(30_000, 1_000 * 2 ** Math.min(runtime.reconnectAttempts, 5))
    runtime.reconnectAttempts += 1
    runtime.reconnectTimer = setTimeout(() => {
      runtime.reconnectTimer = null
      this.connectNode(runtime)
    }, delay)
    runtime.reconnectTimer.unref?.()
  }

  private applyState(runtime: NodeRuntime, state: AgentState) {
    if (!state?.metrics || !Array.isArray(state.bots)) return
    runtime.state = state
    runtime.status = state.drain ? 'draining' : 'online'
    runtime.lastSeenAt = Date.now()
    runtime.lastError = null
    runtime.reconnectAttempts = 0
    for (const assignment of multiServerStore.assignments()) {
      if (assignment.nodeId !== runtime.config.id) continue
      const bot = state.bots.find(item => item.botId === assignment.botId)
      if (!bot) {
        if (assignment.status === 'running' || assignment.status === 'starting' || assignment.status === 'stopping') {
          multiServerStore.saveAssignment({
            ...assignment,
            status: 'exited',
            updatedAt: new Date().toISOString(),
            lastError: 'El worker ya no está en el servidor.',
          })
          logEvent('warn', {
            scope: 'controller',
            event: 'worker-missing',
            nodeId: runtime.config.id,
            nodeName: runtime.config.name,
            botId: assignment.botId,
            message: 'El worker ya no está en el servidor.',
          })
        }
        continue
      }
      if (bot.status === assignment.status && bot.lastError === assignment.lastError) continue
      const running = bot.status === 'running'
      if (running) this.heldAssignments.delete(assignment.botId)
      multiServerStore.saveAssignment({
        ...assignment,
        status: bot.status,
        updatedAt: new Date().toISOString(),
        lastError: bot.lastError,
        restartAttempts: running ? 0 : assignment.restartAttempts,
        nextRestartAt: running ? null : assignment.nextRestartAt,
      })
      const level = bot.status === 'error' ? 'error' : bot.status === 'exited' || bot.status === 'stopped' ? 'warn' : 'info'
      logEvent(level, {
        scope: 'controller',
        event: 'worker-state',
        nodeId: runtime.config.id,
        nodeName: runtime.config.name,
        botId: assignment.botId,
        message: `${assignment.status} -> ${bot.status}${bot.lastError ? `: ${bot.lastError}` : ''}`,
      })
    }

    for (const bot of state.bots) {
      if (bot.status !== 'running' && bot.status !== 'starting' && bot.status !== 'stopping') {
        continue
      }
      const assignment = multiServerStore.getAssignment(bot.botId)
      if (assignment?.nodeId === runtime.config.id) {
        void Promise.resolve(this.options.hooks.setExternalBot?.(bot.botId, true)).catch(
          () => undefined
        )
        if (!this.localStopped.has(bot.botId)) {
          this.localStopped.add(bot.botId)
          void Promise.resolve(this.options.hooks.stopLocalBot?.(bot.botId)).catch(() => undefined)
        }
        continue
      }
      if (this.pendingAssignments.has(bot.botId)) continue
      void this.stopOrphan(runtime, bot.botId)
    }
  }

  private async stopOrphan(runtime: NodeRuntime, botId: string) {
    const key = `${runtime.config.id}:${botId}`
    if (this.stoppingOrphans.has(key)) return
    this.stoppingOrphans.add(key)
    try {
      const response = await this.agentRequest(
        runtime.config,
        'POST',
        `/bots/${encodeURIComponent(botId)}/stop`
      )
      if (response.state) this.applyState(runtime, response.state)
      logEvent('warn', {
        scope: 'controller',
        event: 'orphan-stop',
        nodeId: runtime.config.id,
        nodeName: runtime.config.name,
        botId,
        message: 'Sub bot sin asignación detenido en el nodo.',
      })
    } catch (error) {
      logEvent('error', {
        scope: 'controller',
        event: 'orphan-stop-failed',
        nodeId: runtime.config.id,
        nodeName: runtime.config.name,
        botId,
        message: 'No se pudo detener un sub bot sin asignación.',
        error,
      })
    } finally {
      setTimeout(() => this.stoppingOrphans.delete(key), 15_000).unref?.()
    }
  }

  private async fetchState(config: NodeConfig): Promise<AgentState> {
    const data = await this.agentRequest(config, 'GET', '/state')
    if (!data?.state?.metrics || !Array.isArray(data.state.bots)) {
      throw new Error('El servidor no devolvió un estado válido.')
    }
    return data.state as AgentState
  }

  private endpoint(config: NodeConfig, route: string): string {
    const scheme = config.secure ? 'https' : 'http'
    const host = config.host.includes(':') ? `[${config.host}]` : config.host
    return `${scheme}://${host}:${config.port}${route}`
  }

  private async agentRequest(
    config: NodeConfig,
    method: string,
    route: string,
    body?: unknown,
    timeoutMs = this.options.requestTimeoutMs
  ): Promise<any> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const response = await fetch(this.endpoint(config, route), {
        method,
        headers: {
          authorization: `Bearer ${config.token}`,
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal,
      })
      const text = await response.text()
      let data: any = {}
      if (text) {
        try {
          data = JSON.parse(text)
        } catch {
          data = { error: text.slice(0, 300) }
        }
      }
      if (!response.ok) throw new Error(data?.error || `HTTP ${response.status}`)
      return data
    } catch (error: any) {
      if (error?.name === 'AbortError') throw new Error('El servidor no respondió a tiempo.')
      throw new Error(`${config.name}: ${toErrorMessage(error)}`)
    } finally {
      clearTimeout(timer)
    }
  }

  async refreshNode(runtime: NodeRuntime): Promise<boolean> {
    if (runtime.refreshing) return false
    runtime.refreshing = true
    try {
      const state = await this.fetchState(runtime.config)
      this.applyState(runtime, state)
      return true
    } catch (error) {
      runtime.lastError = toErrorMessage(error)
      if (!runtime.state) runtime.status = 'error'
      return false
    } finally {
      runtime.refreshing = false
    }
  }

  async refreshAll(force = false): Promise<void> {
    const jobs: Promise<unknown>[] = []
    for (const runtime of this.runtimes.values()) {
      if (!runtime.config.enabled) continue
      const stale = !runtime.lastSeenAt || Date.now() - runtime.lastSeenAt > this.options.staleMs
      if (!force && !stale && runtime.state) continue
      jobs.push(this.refreshNode(runtime))
    }
    await Promise.allSettled(jobs)
  }

  async reconcileExistingBots(): Promise<number> {
    if (!this.options.autoImport || this.reconciling || this.stopping || this.purging) return 0
    if (!this.hasOnlineNode() && this.runtimes.size && !this.lastReconcileAt) {
      await this.waitForOnline(5_000)
    }
    if (!this.hasOnlineNode()) return 0
    this.reconciling = true
    let assigned = 0
    try {
      await this.refreshAll(false)
      await subBotStore.init()
      const records = await subBotStore.getEnabled()
      const assignments = multiServerStore.assignments()

      for (const assignment of assignments) {
        await this.options.hooks.setExternalBot?.(assignment.botId, true)
        if (this.isRemoteRunning(assignment.botId)) {
          this.localStopped.add(assignment.botId)
          await this.options.hooks.stopLocalBot?.(assignment.botId)
        }
      }

      for (const record of records) {
        if (this.stopping) break
        if (multiServerStore.getAssignment(record.botId)) continue
        const failedAt = this.failedImports.get(record.botId) || 0
        if (Date.now() - failedAt < this.options.importIntervalMs) continue
        try {
          await this.assignBot({ botId: record.botId, name: record.name })
          this.failedImports.delete(record.botId)
          assigned += 1
          logEvent('info', {
            scope: 'controller',
            event: 'auto-import',
            botId: record.botId,
            message: 'Sub bot habilitado importado y fijado a un nodo.',
          })
        } catch (error) {
          this.failedImports.set(record.botId, Date.now())
          const message = toErrorMessage(error)
          if (this.localStopped.has(record.botId) && this.shouldKeepLocalStopped(error)) {
            await this.options.hooks.setExternalBot?.(record.botId, true)
            logEvent('warn', {
              scope: 'controller',
              event: 'auto-import-wait',
              botId: record.botId,
              message: `No se pudo asignar (${message}); queda detenido y se reintentará en remoto.`,
            })
          } else {
            const restored = await this.fallbackLocalBot(record)
            if (!restored) await this.options.hooks.setExternalBot?.(record.botId, true)
            logEvent(restored ? 'warn' : 'error', {
              scope: 'controller',
              event: restored ? 'auto-import-fallback-local' : 'auto-import-failed',
              botId: record.botId,
              message: restored
                ? `No se pudo asignar (${message}); el sub bot quedó activo en local.`
                : message,
              error,
            })
          }
        }
      }
      this.lastReconcileAt = Date.now()
      return assigned
    } finally {
      this.reconciling = false
    }
  }

  async applySharedEnv(): Promise<number> {
    const shared = this.sharedEnv
    if (!Object.keys(shared).length) return 0
    if (this.runtimes.size && !this.hasOnlineNode()) await this.waitForOnline(5_000)
    let updated = 0
    for (const assignment of [...multiServerStore.assignments()]) {
      const nextEnv = normalizeEnv(assignment.env)
      for (const key of SUBBOT_SHARED_ENV_KEYS) delete nextEnv[key]
      Object.assign(nextEnv, shared)
      const sameEnv =
        Object.keys(nextEnv).length === Object.keys(assignment.env).length &&
        Object.entries(nextEnv).every(([key, value]) => assignment.env[key] === value)
      if (sameEnv) continue
      const now = new Date().toISOString()
      const saved = multiServerStore.saveAssignment({
        ...assignment,
        env: nextEnv,
        updatedAt: now,
      })
      updated += 1
      const runtime = this.runtimes.get(saved.nodeId)
      const bot = runtime?.state?.bots.find(item => item.botId === saved.botId)
      const running = Boolean(bot && (bot.status === 'running' || bot.status === 'starting'))
      if (!runtime || runtime.status !== 'online' || !running) {
        logEvent('info', {
          scope: 'controller',
          event: 'env-saved',
          nodeId: saved.nodeId,
          nodeName: runtime?.config.name,
          botId: saved.botId,
          message: 'Configuración compartida guardada; se aplicará al reiniciar el sub bot.',
        })
        continue
      }
      await this.enqueueBotAssign(saved.botId, async () => {
        this.pendingAssignments.add(saved.botId)
        try {
          const record = await subBotStore.get(saved.botId).catch(() => null)
          if (!record) throw new Error('No se encontró el registro del sub bot.')
          const stopped = await this.stopRemoteAssignment(saved)
          if (!stopped) {
            throw new Error('No se pudo detener el sub bot para aplicar la configuración.')
          }
          let lastError: unknown = null
          for (let attempt = 0; attempt < 2; attempt++) {
            try {
              const response = await this.agentRequest(runtime.config, 'POST', '/assign', {
                botId: saved.botId,
                name: saved.name,
                env: nextEnv,
                record,
              })
              if (response.state) this.applyState(runtime, response.state)
              lastError = null
              break
            } catch (error) {
              lastError = error
              if (attempt === 0) await wait(2_000)
            }
          }
          if (lastError) throw lastError
          const appliedAt = new Date().toISOString()
          const current = multiServerStore.getAssignment(saved.botId)
          if (current) {
            multiServerStore.saveAssignment({
              ...current,
              env: nextEnv,
              movedAt: appliedAt,
              updatedAt: appliedAt,
            })
          }
          logEvent('info', {
            scope: 'controller',
            event: 'env-applied',
            nodeId: saved.nodeId,
            nodeName: runtime.config.name,
            botId: saved.botId,
            message: 'Configuración compartida aplicada; sub bot reiniciado.',
          })
        } catch (error) {
          logEvent('error', {
            scope: 'controller',
            event: 'env-apply-failed',
            nodeId: saved.nodeId,
            nodeName: runtime.config.name,
            botId: saved.botId,
            message: 'No se pudo aplicar la configuración compartida; se reintentará al reiniciar.',
            error,
          })
        } finally {
          this.pendingAssignments.delete(saved.botId)
        }
      })
    }
    return updated
  }

  private coolingDown(assignment: Assignment): boolean {
    if (!assignment.movedAt) return false
    const age = Date.now() - Date.parse(assignment.movedAt)
    return Number.isFinite(age) && age < this.options.moveCooldownMs
  }

  private buildAssignEnv(env?: Record<string, string>): Record<string, string> {
    const next = normalizeEnv(env)
    for (const key of SUBBOT_SHARED_ENV_KEYS) delete next[key]
    Object.assign(next, this.sharedEnv)
    if (!next.RAYLAIS_API_KEY && process.env.RAYLAIS_API_KEY) {
      next.RAYLAIS_API_KEY = process.env.RAYLAIS_API_KEY
    }
    return next
  }

  private async restoreOnNodeFromLocalSession(
    assignment: Assignment,
    runtime: NodeRuntime
  ): Promise<boolean> {
    const record = await subBotStore.get(assignment.botId).catch(() => null)
    if (!record?.enabled || !record.sessionId) return false
    try {
      await this.prepareLocalBot(assignment.botId)
      const env = this.buildAssignEnv(assignment.env)
      const name =
        String(assignment.name || record.name || assignment.botId).trim().slice(0, 80) ||
        assignment.botId
      const response = await this.agentRequest(runtime.config, 'POST', '/assign', {
        botId: assignment.botId,
        name,
        env,
        record,
      })
      const bots = Array.isArray(response?.state?.bots) ? response.state.bots : []
      const bot = bots.find((item: any) => item.botId === assignment.botId)
      if (!bot) return false
      this.localStopped.add(assignment.botId)
      if (response.state) this.applyState(runtime, response.state)
      const current = multiServerStore.getAssignment(assignment.botId)
      if (current) {
        multiServerStore.saveAssignment({
          ...current,
          restartAttempts: 0,
          nextRestartAt: null,
          lastError: null,
          updatedAt: new Date().toISOString(),
        })
      }
      return true
    } catch (error) {
      logEvent('warn', {
        scope: 'controller',
        event: 'restore-node-session-failed',
        nodeId: runtime.config.id,
        nodeName: runtime.config.name,
        botId: assignment.botId,
        message:
          'No se pudo restaurar con la sesión local del nodo; se intentará sincronizar la sesión.',
        error,
      })
      return false
    }
  }

  private async restartOnCurrent(assignment: Assignment, runtime: NodeRuntime): Promise<boolean> {
    if (await this.restoreOnNodeFromLocalSession(assignment, runtime)) {
      logEvent('info', {
        scope: 'controller',
        event: 'restart-same-node',
        nodeId: runtime.config.id,
        nodeName: runtime.config.name,
        botId: assignment.botId,
        message: 'Sub bot reiniciado en el mismo nodo con su sesión local.',
      })
      return true
    }
    const nodeLocal = assignment.sessionMode === 'node'
    if (!nodeLocal) {
      const exported = await this.exportAssignmentSession(assignment)
      if (!exported) {
        logEvent('warn', {
          scope: 'controller',
          event: 'session-export-failed',
          nodeId: runtime.config.id,
          nodeName: runtime.config.name,
          botId: assignment.botId,
          message: 'No se pudo exportar la sesión antes de reiniciar en el mismo nodo.',
        })
      }
    }
    const record = await subBotStore.get(assignment.botId).catch(() => null)
    if (!record?.enabled) {
      await this.stopRemoteAssignment(assignment)
      multiServerStore.removeAssignment(assignment.botId)
      this.localStopped.delete(assignment.botId)
      await this.options.hooks.setExternalBot?.(assignment.botId, false)
      logEvent('warn', {
        scope: 'controller',
        event: 'restart-skipped-disabled',
        nodeId: runtime.config.id,
        nodeName: runtime.config.name,
        botId: assignment.botId,
        message: 'El sub bot está deshabilitado; no se reinicia.',
      })
      return false
    }
    multiServerStore.removeAssignment(assignment.botId)
    try {
      await this.assignBot({
        botId: assignment.botId,
        name: assignment.name,
        env: assignment.env,
        nodeId: runtime.config.id,
        remoteSession: nodeLocal,
        sessionMode: nodeLocal ? 'node' : 'main',
      })
      const restarted = multiServerStore.getAssignment(assignment.botId)
      if (restarted) {
        multiServerStore.saveAssignment({
          ...restarted,
          restartAttempts: assignment.restartAttempts || 0,
          nextRestartAt: assignment.nextRestartAt || null,
        })
      }
      logEvent('info', {
        scope: 'controller',
        event: 'restart-same-node',
        nodeId: runtime.config.id,
        nodeName: runtime.config.name,
        botId: assignment.botId,
        message: 'Sub bot reiniciado en el mismo nodo (fijo).',
      })
      return true
    } catch (error) {
      const now = new Date().toISOString()
      multiServerStore.saveAssignment({
        ...assignment,
        status: 'exited',
        updatedAt: now,
        lastError: toErrorMessage(error),
        restartAttempts: assignment.restartAttempts || 0,
        nextRestartAt: assignment.nextRestartAt || null,
      })
      logEvent('error', {
        scope: 'controller',
        event: 'restart-same-node-failed',
        nodeId: runtime.config.id,
        nodeName: runtime.config.name,
        botId: assignment.botId,
        message: 'No se pudo reiniciar en el mismo nodo; se reintentará ahí.',
        error,
      })
      return false
    }
  }

  private async relocateUnhealthy() {
    for (const assignment of multiServerStore.assignments()) {
      if (this.pendingAssignments.has(assignment.botId)) continue
      if (this.heldAssignments.has(assignment.botId)) continue
      const runtime = this.runtimes.get(assignment.nodeId)
      if (!runtime) {
        logEvent('error', {
          scope: 'controller',
          event: 'pinned-node-missing',
          nodeId: assignment.nodeId,
          botId: assignment.botId,
          message: 'El nodo fijo del sub bot ya no existe; no se mueve automáticamente.',
        })
        continue
      }
      const exited = assignment.status === 'exited' || assignment.status === 'error'
      if (exited && isPermanentBotError(assignment.lastError)) {
        await this.holdBrokenAssignment(assignment)
        continue
      }
      if (
        exited &&
        runtime.status === 'online' &&
        runtime.state &&
        !runtime.state.drain &&
        nodeHasCapacity(runtime.state, runtime.config) &&
        !this.coolingDown(assignment)
      ) {
        const attempts = Math.max(0, Number(assignment.restartAttempts) || 0)
        if (attempts >= MAX_RESTART_ATTEMPTS) {
          await this.holdBrokenAssignment(assignment)
          continue
        }
        if (assignment.nextRestartAt) {
          const next = Date.parse(assignment.nextRestartAt)
          if (Number.isFinite(next) && next > Date.now()) continue
        }
        const nextRestartAt = new Date(
          Date.now() + (RESTART_BACKOFF_MS[attempts] || RESTART_BACKOFF_MS.at(-1) || 600_000)
        ).toISOString()
        const queued = multiServerStore.saveAssignment({
          ...assignment,
          restartAttempts: attempts + 1,
          nextRestartAt,
          updatedAt: new Date().toISOString(),
        })
        await this.restartOnCurrent(queued, runtime)
        continue
      }
      if (runtime.status === 'offline' || runtime.status === 'error') {
        this.logPinnedWait(assignment, runtime, 'offline')
        continue
      }
      if (runtime.status === 'draining') {
        this.logPinnedWait(assignment, runtime, 'draining')
        continue
      }
      if (exited && !this.coolingDown(assignment)) {
        this.logPinnedWait(assignment, runtime, 'capacity')
      }
    }
  }

  private logPinnedWait(assignment: Assignment, runtime: NodeRuntime, reason: string) {
    const key = `${assignment.botId}:${reason}`
    const now = Date.now()
    const last = this.pinnedWaitLog.get(key) || 0
    if (now - last < 300_000) return
    this.pinnedWaitLog.set(key, now)
    logEvent('warn', {
      scope: 'controller',
      event: `pinned-${reason}`,
      nodeId: runtime.config.id,
      nodeName: runtime.config.name,
      botId: assignment.botId,
      message:
        reason === 'offline'
          ? 'El nodo fijo está sin conexión; el sub bot espera ahí y no se mueve.'
          : reason === 'draining'
            ? 'El nodo fijo está drenando; el sub bot espera ahí y no se mueve.'
            : 'El nodo fijo no tiene capacidad ahora; el sub bot se reintentará ahí.',
    })
  }

  private async holdBrokenAssignment(assignment: Assignment): Promise<void> {
    const message = assignment.lastError || 'La sesión del sub bot requiere re-vinculación.'
    await subBotStore.markError(assignment.botId, message).catch(() => undefined)
    multiServerStore.saveAssignment({
      ...assignment,
      restartAttempts: MAX_RESTART_ATTEMPTS,
      nextRestartAt: null,
      updatedAt: new Date().toISOString(),
    })
    if (this.heldAssignments.has(assignment.botId)) return
    this.heldAssignments.add(assignment.botId)
    logEvent('warn', {
      scope: 'controller',
      event: 'held',
      nodeId: assignment.nodeId,
      botId: assignment.botId,
      message: isWorkerResourceError(assignment.lastError)
        ? 'Se conserva la asignación y la sesión; el nodo no pudo crear el worker por falta de recursos. Reinicia el nodo o el sub bot cuando haya capacidad.'
        : 'Se conserva la asignación y la sesión. El sub bot requiere re-vinculación para volver a responder.',
    })
  }

  private async maintain() {
    if (this.maintaining || this.stopping || this.purging) return
    this.maintaining = true
    try {
      for (const runtime of this.runtimes.values()) {
        if (!runtime.config.enabled) continue
        const stale = !runtime.lastSeenAt || Date.now() - runtime.lastSeenAt > this.options.staleMs
        if (!stale) continue
        const refreshed = await this.refreshNode(runtime)
        if (!refreshed) {
          runtime.status = 'offline'
          runtime.lastError = runtime.lastError || 'Sin heartbeat del servidor.'
          if (runtime.socket) {
            try {
              runtime.socket.close()
            } catch {
            }
            runtime.socket = null
          }
          this.scheduleReconnect(runtime)
        }
      }
      await this.relocateUnhealthy()
      await this.rebalanceInternal(false)
      if (
        this.options.autoImport &&
        Date.now() - this.lastReconcileAt >= this.options.importIntervalMs
      ) {
        await this.reconcileExistingBots()
      }
    } finally {
      this.maintaining = false
    }
  }

  private runtimeFor(target: string): NodeRuntime {
    const value = String(target || '').trim().toLowerCase()
    const byId = this.runtimes.get(value)
    if (byId) return byId
    const byName = [...this.runtimes.values()].find(
      runtime => runtime.config.name.toLowerCase() === value
    )
    if (byName) return byName
    throw new Error('Servidor no encontrado.')
  }

  async addNode(input: AddNodeInput): Promise<NodeConfig> {
    const host = normalizeHost(input.host)
    const port = normalizePort(input.port)
    const name = normalizeNodeName(input.name)
    const token = normalizeToken(input.token)
    const duplicates = multiServerStore.nodes()
    if (duplicates.some(node => node.host === host && node.port === port)) {
      throw new Error('Ya existe un servidor con esa IP y puerto.')
    }
    if (duplicates.some(node => node.name.toLowerCase() === name.toLowerCase())) {
      throw new Error('Ya existe un servidor con ese nombre.')
    }
    const now = new Date().toISOString()
    const config: NodeConfig = {
      id: randomNodeId(),
      name,
      host,
      port,
      token,
      secure: Boolean(input.secure),
      enabled: true,
      maxBots: Math.round(toNumber(input.maxBots, DEFAULT_MAX_BOTS, 1, 500)),
      reserveMemMb: Math.round(toNumber(input.reserveMemMb, DEFAULT_RESERVE_MEM_MB, 64, 1_000_000)),
      maxLoadPerCore: toNumber(input.maxLoadPerCore, DEFAULT_MAX_LOAD_PER_CORE, 0.1, 100),
      createdAt: now,
      updatedAt: now,
    }
    const state = await this.fetchState(config)
    config.maxBots = Math.round(toNumber(input.maxBots ?? state.maxBots, state.maxBots, 1, 500))
    config.reserveMemMb = Math.round(
      toNumber(input.reserveMemMb ?? state.reserveMemMb, state.reserveMemMb, 64, 1_000_000)
    )
    config.maxLoadPerCore = toNumber(
      input.maxLoadPerCore ?? state.maxLoadPerCore,
      state.maxLoadPerCore,
      0.1,
      100
    )
    multiServerStore.saveNode(config)
    const runtime: NodeRuntime = {
      config,
      status: state.drain ? 'draining' : 'online',
      state,
      socket: null,
      lastSeenAt: Date.now(),
      lastError: null,
      reconnectTimer: null,
      reconnectAttempts: 0,
      refreshing: false,
    }
    this.runtimes.set(config.id, runtime)
    this.connectNode(runtime)
    if (this.options.autoImport) {
      void this.reconcileExistingBots().catch(error => {
        console.log(`[multiserver] auto-importación: ${toErrorMessage(error)}`)
      })
    }
    return config
  }

  async removeNode(target: string): Promise<boolean> {
    const runtime = this.runtimeFor(target)
    const assignments = multiServerStore.findAssignmentByNode(runtime.config.id)
    if (
      assignments.length &&
      runtime.status !== 'online' &&
      runtime.status !== 'draining'
    ) {
      throw new Error(
        'No se puede quitar un servidor sin conexión que todavía tiene sub bots asignados.'
      )
    }
    for (const assignment of assignments) {
      const moved = await this.relocate(assignment, undefined, true)
      if (!moved) {
        await this.exportAssignmentSession(assignment)
        await this.stopRemoteAssignment(assignment)
        multiServerStore.removeAssignment(assignment.botId)
        const record = await subBotStore.get(assignment.botId).catch(() => null)
        const restored = await this.fallbackLocalBot(record)
        if (!restored) await this.options.hooks.setExternalBot?.(assignment.botId, true)
      }
    }
    if (runtime.reconnectTimer) clearTimeout(runtime.reconnectTimer)
    runtime.reconnectTimer = null
    if (runtime.socket) {
      try {
        runtime.socket.close()
      } catch {
      }
      runtime.socket = null
    }
    this.runtimes.delete(runtime.config.id)
    return multiServerStore.removeNode(runtime.config.id)
  }

  private async chooseCandidates(
    message: string,
    nodeId?: string,
    requireReal = false
  ): Promise<NodeRuntime[]> {
    const explicit = nodeId ? this.runtimeFor(nodeId) : null
    if (explicit && !explicit.config.enabled) throw new Error('El servidor está deshabilitado.')
    const candidates: NodeRuntime[] = []
    for (const runtime of this.runtimes.values()) {
      if (!runtime.config.enabled) continue
      if (explicit && runtime.config.id !== explicit.config.id) continue
      if (runtime.status === 'offline' || runtime.status === 'error') continue
      if (runtime.state && runtime.state.drain) continue
      const stale = !runtime.lastSeenAt || Date.now() - runtime.lastSeenAt > this.options.staleMs
      if (stale || !runtime.state) await this.refreshNode(runtime)
      if (!runtime.state) continue
      if (runtime.status === 'draining' || !runtime.state) continue
      if (requireReal && !runtime.state.realBots) continue
      if (!nodeHasCapacity(runtime.state, runtime.config)) continue
      candidates.push(runtime)
    }
    candidates.sort((left, right) => {
      const scoreDiff =
        nodeScore(right.state, right.config) - nodeScore(left.state, left.config)
      if (scoreDiff) return scoreDiff
      return (left.state?.bots.length || 0) - (right.state?.bots.length || 0)
    })
    if (!candidates.length) throw new Error(message)
    return candidates
  }

  private hasLocalSession(sessionId?: string | null): boolean {
    if (!sessionId) return false
    try {
      return fs.existsSync(path.join(LOCAL_SESSION_ROOT, normalizeSessionId(sessionId), 'creds.json'))
    } catch {
      return false
    }
  }

  private async exportSessionFromRuntime(runtime: NodeRuntime, botId: string): Promise<boolean> {
    if (!runtime || (runtime.status !== 'online' && runtime.status !== 'draining')) return false
    try {
      const exported = await this.agentRequest(
        runtime.config,
        'GET',
        `/bots/${encodeURIComponent(botId)}/session`,
        undefined,
        Math.max(60_000, this.options.requestTimeoutMs * 4)
      )
      if (!exported?.session?.files?.length) return false
      if (!exported.session.files.some((file: SessionFile) => file.path === 'creds.json')) return false
      await writeLocalSession(exported.session)
      if (exported?.record) await subBotStore.upsert(exported.record).catch(() => undefined)
      return true
    } catch {
      return false
    }
  }

  private async exportAssignmentSession(assignment: Assignment): Promise<boolean> {
    if (assignment.sessionMode === 'node') return false
    const runtime = this.runtimes.get(assignment.nodeId)
    return this.exportSessionFromRuntime(runtime as NodeRuntime, assignment.botId)
  }

  private async deleteRemoteAssignment(assignment: Assignment): Promise<boolean> {
    const runtime = this.runtimes.get(assignment.nodeId)
    if (!runtime || (runtime.status !== 'online' && runtime.status !== 'draining')) return false
    try {
      const response = await this.agentRequest(
        runtime.config,
        'DELETE',
        `/bots/${encodeURIComponent(assignment.botId)}`
      )
      if (response.state) this.applyState(runtime, response.state)
      return true
    } catch {
      return false
    }
  }

  private async stopRemoteAssignment(assignment: Assignment): Promise<boolean> {
    const runtime = this.runtimes.get(assignment.nodeId)
    if (!runtime || (runtime.status !== 'online' && runtime.status !== 'draining')) return false
    try {
      const response = await this.agentRequest(
        runtime.config,
        'POST',
        `/bots/${encodeURIComponent(assignment.botId)}/stop`
      )
      if (response.state) this.applyState(runtime, response.state)
      return true
    } catch {
      return false
    }
  }

  private async prepareLocalBot(botId: string): Promise<SubBotRecord | null> {
    const record = await subBotStore.get(botId).catch(() => null)
    this.localStopped.add(botId)
    await this.options.hooks.setExternalBot?.(botId, true)
    await this.options.hooks.stopLocalBot?.(botId)
    return record
  }

  private shouldKeepLocalStopped(error: unknown): boolean {
    const message = toErrorMessage(error).toLowerCase()
    if (
      /(no respondió a tiempo|fetch failed|econn|etimedout|network|socket hang up|timeout)/i.test(
        message
      )
    ) {
      return true
    }
    if (!this.hasOnlineNode()) return false
    return (
      message.includes('demasiados archivos') ||
      message.includes('demasiado grande') ||
      message.includes('demasiados archivos para sincronizar') ||
      message.includes('la sesión del sub bot no existe en el servidor principal') ||
      message.includes('la sesión no tiene creds.json')
    )
  }

  private async fallbackLocalBot(record: SubBotRecord | null): Promise<boolean> {
    if (!record || !this.hasLocalSession(record.sessionId)) return false
    this.localStopped.delete(record.botId)
    await this.options.hooks.setExternalBot?.(record.botId, false)
    if (!record.enabled) return true
    try {
      await this.options.hooks.startLocalBot?.(record.botId)
      return true
    } catch (error) {
      console.log(`[multiserver] no se pudo restaurar ${record.botId} en local: ${toErrorMessage(error)}`)
      return false
    }
  }

  private enqueueBotAssign<T>(botId: string, operation: () => Promise<T>): Promise<T> {
    const previous = this.assignmentQueues.get(botId) || Promise.resolve()
    const next = previous.then(operation, operation)
    const cleanup = next.then(
      () => undefined,
      () => undefined
    )
    this.assignmentQueues.set(botId, cleanup)
    void cleanup.then(() => {
      if (this.assignmentQueues.get(botId) === cleanup) this.assignmentQueues.delete(botId)
    })
    return next
  }

  async createPairing(input: {
    method: 'qr' | 'code'
    phone?: string
    managerPhone?: string
    ownerAccountId: string
    nodeId?: string
  }): Promise<{ pairing: RemotePairingView; nodeId: string }> {
    const ownerAccountId = String(input.ownerAccountId || '').trim()
    if (!ownerAccountId) throw new Error('Falta la cuenta que solicita la vinculación.')
    const candidates = await this.chooseCandidates(
      'No hay servidores disponibles para vincular el sub bot.',
      input.nodeId,
      true
    )
    const runtime = candidates[0]
    const data = await this.agentRequest(runtime.config, 'POST', '/pair', {
      method: input.method === 'code' ? 'code' : 'qr',
      phone: String(input.phone || '').replace(/\D/g, ''),
      managerPhone: String(input.managerPhone || '').replace(/\D/g, ''),
      ownerAccountId,
    })
    const pairing = data?.pairing as RemotePairingView
    if (!pairing?.sessionId) throw new Error('El nodo no devolvió una vinculación válida.')
    this.pairingNodes.set(pairing.sessionId, { nodeId: runtime.config.id, ownerAccountId })
    logEvent('info', {
      scope: 'controller',
      event: 'pair-start',
      nodeId: runtime.config.id,
      nodeName: runtime.config.name,
      message: `Vinculación ${pairing.method || input.method} iniciada en el nodo.`,
    })
    return { pairing, nodeId: runtime.config.id }
  }

  async getPairing(
    pairingId: string,
    ownerAccountId?: string
  ): Promise<{ pairing: RemotePairingView; nodeId: string } | null> {
    const id = String(pairingId || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 100)
    if (!id) return null
    const known = this.pairingNodes.get(id)
    if (ownerAccountId && known && known.ownerAccountId !== ownerAccountId) return null
    const preferred = known?.nodeId
    const runtimes = [...this.runtimes.values()]
    runtimes.sort((left, right) => {
      if (left.config.id === preferred) return -1
      if (right.config.id === preferred) return 1
      return 0
    })
    for (const runtime of runtimes) {
      if (!runtime.config.enabled || runtime.status === 'offline' || runtime.status === 'error') continue
      try {
        const data = await this.agentRequest(
          runtime.config,
          'GET',
          `/pair/${encodeURIComponent(id)}`
        )
        const pairing = data?.pairing as RemotePairingView
        if (!pairing?.sessionId) continue
        if (ownerAccountId && pairing.ownerAccountId && pairing.ownerAccountId !== ownerAccountId) {
          continue
        }
        if (pairing.status === 'completed' && pairing.record) {
          const incoming = pairing.record as SubBotRecord
          const current = await subBotStore.get(incoming.botId).catch(() => null)
          const record =
            current && current.sessionId === incoming.sessionId
              ? current
              : await subBotStore.upsert(incoming).catch(() => null)
          if (record) {
            try {
              await this.assignBot({
                botId: record.botId,
                name: record.name,
                env: undefined,
                nodeId: runtime.config.id,
                record,
                remoteSession: true,
                sessionMode: 'node',
              })
              this.pairingNodes.delete(pairing.sessionId)
              logEvent('info', {
                scope: 'controller',
                event: 'pair-completed',
                nodeId: runtime.config.id,
                nodeName: runtime.config.name,
                botId: record.botId,
                message: 'Sub bot vinculado y asignado en su nodo.',
              })
            } catch (error) {
              pairing.error = pairing.error || `Vinculado, pero no se pudo iniciar: ${toErrorMessage(error)}`
              logEvent('warn', {
                scope: 'controller',
                event: 'pair-assign-failed',
                nodeId: runtime.config.id,
                nodeName: runtime.config.name,
                botId: record.botId,
                message: 'El sub bot quedó vinculado pero no se pudo asignar.',
                error,
              })
            }
          }
        }
        this.pairingNodes.set(pairing.sessionId, {
          nodeId: runtime.config.id,
          ownerAccountId: pairing.ownerAccountId || ownerAccountId || '',
        })
        return { pairing, nodeId: runtime.config.id }
      } catch {
      }
    }
    return null
  }

  async cancelPairing(pairingId: string, ownerAccountId?: string): Promise<boolean> {
    const id = String(pairingId || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 100)
    if (!id) return false
    const known = this.pairingNodes.get(id)
    if (ownerAccountId && known && known.ownerAccountId !== ownerAccountId) return false
    const preferred = known?.nodeId
    const runtimes = [...this.runtimes.values()]
    runtimes.sort((left, right) => {
      if (left.config.id === preferred) return -1
      if (right.config.id === preferred) return 1
      return 0
    })
    for (const runtime of runtimes) {
      if (!runtime.config.enabled) continue
      try {
        const suffix = ownerAccountId
          ? `?ownerAccountId=${encodeURIComponent(ownerAccountId)}`
          : ''
        await this.agentRequest(
          runtime.config,
          'DELETE',
          `/pair/${encodeURIComponent(id)}${suffix}`
        )
        this.pairingNodes.delete(id)
        logEvent('info', {
          scope: 'controller',
          event: 'pair-cancel',
          nodeId: runtime.config.id,
          nodeName: runtime.config.name,
          message: 'Vinculación cancelada.',
        })
        return true
      } catch {
      }
    }
    this.pairingNodes.delete(id)
    return false
  }

  async assignBot(input: AssignBotInput): Promise<Assignment> {
    const botId = normalizeBotId(input.botId)
    return this.enqueueBotAssign(botId, () => this.assignBotInternal(input, botId))
  }

  private async assignBotInternal(input: AssignBotInput, botId: string): Promise<Assignment> {
    this.heldAssignments.delete(botId)
    const env = this.buildAssignEnv(input.env)
    const existing = multiServerStore.getAssignment(botId)
    const nodeLocal = existing?.sessionMode === 'node' || input.sessionMode === 'node' || Boolean(input.remoteSession)
    if (existing?.sessionMode === 'node' && input.nodeId && input.nodeId !== existing.nodeId) {
      throw new Error('La sesión de este sub bot es local del nodo; para moverlo hay que re-vincularlo.')
    }
    const pinnedNodeId = input.nodeId || (existing?.sessionMode === 'node' ? existing.nodeId : undefined)
    let record = input.record || (await subBotStore.get(botId).catch(() => null))
    if (!record) record = null
    if (record && record.botId !== botId) throw new Error('El registro no corresponde al sub bot.')
    if (record && !record.enabled) {
      if (existing) {
        await this.exportAssignmentSession(existing)
        await this.stopRemoteAssignment(existing)
        multiServerStore.removeAssignment(botId)
      }
      await this.options.hooks.setExternalBot?.(botId, false)
      throw new Error('El sub bot está deshabilitado.')
    }
    if (existing) {
      const runtime = this.runtimes.get(existing.nodeId)
      const bot = runtime?.state?.bots.find(item => item.botId === botId)
      if (
        runtime &&
        runtime.status === 'online' &&
        bot &&
        (bot.status === 'running' || bot.status === 'starting') &&
        (!pinnedNodeId || pinnedNodeId === runtime.config.id)
      ) {
        await this.prepareLocalBot(botId)
        return existing
      }
      const exported = nodeLocal ? true : await this.exportAssignmentSession(existing)
      const existingRuntime = this.runtimes.get(existing.nodeId)
      if (
        !exported &&
        existingRuntime &&
        (existingRuntime.status === 'online' || existingRuntime.status === 'draining')
      ) {
        throw new Error('No se pudo exportar la sesión del sub bot antes de reasignarlo.')
      }
      const stopped = await this.stopRemoteAssignment(existing)
      if (
        !stopped &&
        existingRuntime &&
        (existingRuntime.status === 'online' || existingRuntime.status === 'draining')
      ) {
        throw new Error('No se pudo detener el sub bot anterior antes de moverlo.')
      }
      multiServerStore.removeAssignment(botId)
    }

    const name = String(input.name || record?.name || botId).trim().slice(0, 80) || botId
    const localRecord = await this.prepareLocalBot(botId)
    let session = input.session || null
    if (!session && !nodeLocal) {
      const sessionId = record?.sessionId || localRecord?.sessionId
      if (!sessionId) {
        throw new Error('La sesión del sub bot no existe en el servidor principal.')
      }
      session = await readLocalSession(sessionId)
    }
    if (nodeLocal && !record?.sessionId) {
      throw new Error('Falta el registro local del sub bot en el nodo.')
    }
    const candidates = await this.chooseCandidates(
      'No hay servidores con recursos disponibles.',
      pinnedNodeId,
      Boolean(record)
    )
    let lastError: unknown = null
    this.pendingAssignments.add(botId)
    try {
      for (const target of candidates) {
        try {
          const response = await this.agentRequest(target.config, 'POST', '/assign', {
            botId,
            name,
            env,
            record,
            session: session || undefined,
          })
          const bot = (response.state?.bots || []).find((item: any) => item.botId === botId)
          const now = new Date().toISOString()
          const assignment: Assignment = {
            botId,
            nodeId: target.config.id,
            name,
            env,
            status: (bot?.status || 'assigned') as BotRuntimeStatus | 'assigned',
            createdAt: existing?.createdAt || now,
            updatedAt: now,
            movedAt: now,
            lastError: bot?.lastError || null,
            sessionMode: nodeLocal ? 'node' : 'main',
          }
          const saved = multiServerStore.saveAssignment(assignment)
          this.localStopped.add(botId)
          if (response.state) this.applyState(target, response.state)
          logEvent('info', {
            scope: 'controller',
            event: 'assign',
            nodeId: target.config.id,
            nodeName: target.config.name,
            botId,
            message: `Sub bot fijado en ${target.config.name}.`,
            data: {
              score: nodeScore(target.state, target.config),
              candidates: candidates.map(item => item.config.name),
            },
          })
          return saved
        } catch (error) {
          lastError = error
          try {
            const check = await this.agentRequest(
              target.config,
              'GET',
              `/bots/${encodeURIComponent(botId)}`,
              undefined,
              5_000
            )
            const remoteBot = check?.bot
            if (remoteBot && (remoteBot.status === 'running' || remoteBot.status === 'starting')) {
              const now = new Date().toISOString()
              const saved = multiServerStore.saveAssignment({
                botId,
                nodeId: target.config.id,
                name,
                env,
                status: remoteBot.status,
                createdAt: existing?.createdAt || now,
                updatedAt: now,
                movedAt: now,
                lastError: remoteBot.lastError || null,
              })
              this.localStopped.add(botId)
              logEvent('info', {
                scope: 'controller',
                event: 'assign-recovered',
                nodeId: target.config.id,
                nodeName: target.config.name,
                botId,
                message: 'Sub bot confirmado en el nodo tras un error de asignación.',
              })
              return saved
            }
          } catch {
          }
        }
      }
    } finally {
      this.pendingAssignments.delete(botId)
    }
    const message = toErrorMessage(lastError || 'No se pudo asignar el sub bot.')
    logEvent('error', {
      scope: 'controller',
      event: 'assign-failed',
      botId,
      message,
      error: lastError,
    })
    const fallbackRecord = localRecord || record
    let localSessionAvailable = fallbackRecord
      ? this.hasLocalSession(fallbackRecord.sessionId)
      : false
    if (!localSessionAvailable && fallbackRecord && nodeLocal) {
      const sourceRuntime = this.runtimes.get(pinnedNodeId || existing?.nodeId || '')
      if (sourceRuntime) {
        localSessionAvailable = await this.exportSessionFromRuntime(sourceRuntime, botId)
      }
    }
    if (
      fallbackRecord &&
      localSessionAvailable &&
      !this.shouldKeepLocalStopped(lastError) &&
      this.localStopped.has(botId)
    ) {
      const restored = await this.fallbackLocalBot(fallbackRecord)
      if (restored) {
        logEvent('warn', {
          scope: 'controller',
          event: 'assign-fallback-local',
          botId,
          message: 'No se pudo asignar al nodo; el sub bot quedó activo en local.',
        })
        throw new Error(message)
      }
    }
    if (this.localStopped.has(botId) && this.shouldKeepLocalStopped(lastError)) {
      await this.options.hooks.setExternalBot?.(botId, true)
      logEvent('warn', {
        scope: 'controller',
        event: 'kept-remote-stopped',
        botId,
        message: 'El nodo no confirmó la asignación; el sub bot queda detenido y se reintentará.',
      })
    } else if (fallbackRecord) {
      await this.options.hooks.setExternalBot?.(botId, true)
      logEvent('warn', {
        scope: 'controller',
        event: 'kept-remote-stopped',
        botId,
        message: 'La sesión no está disponible en el servidor principal; el sub bot queda detenido para evitar desvincularlo.',
      })
    } else {
      await this.options.hooks.setExternalBot?.(botId, true)
    }
    throw new Error(message)
  }

  async stopBot(botId: string): Promise<boolean> {
    const id = normalizeBotId(botId)
    return this.enqueueBotAssign(id, () => this.stopBotInternal(id))
  }

  private async stopBotInternal(id: string): Promise<boolean> {
    const assignment = multiServerStore.getAssignment(id)
    if (!assignment) return false
    this.pendingAssignments.delete(id)
    this.localStopped.delete(id)
    await this.exportAssignmentSession(assignment)
    await this.stopRemoteAssignment(assignment)
    multiServerStore.removeAssignment(id)
    await this.options.hooks.setExternalBot?.(id, false)
    await this.options.hooks.disableLocalBot?.(id)
    return true
  }

  async removeBot(botId: string): Promise<boolean> {
    const id = normalizeBotId(botId)
    return this.enqueueBotAssign(id, async () => {
      const assignment = multiServerStore.getAssignment(id)
      this.pendingAssignments.delete(id)
      this.localStopped.delete(id)
      this.failedImports.delete(id)
      if (!assignment) {
        await this.options.hooks.setExternalBot?.(id, false)
        logEvent('warn', {
          scope: 'controller',
          event: 'remove-no-assignment',
          botId: id,
          message: 'Se eliminó el sub bot local; no tenía asignación remota.',
        })
        return false
      }
      const deleted = await this.deleteRemoteAssignment(assignment)
      if (!deleted) {
        const stopped = await this.stopRemoteAssignment(assignment)
        logEvent('warn', {
          scope: 'controller',
          event: 'remove-remote-delete-failed',
          nodeId: assignment.nodeId,
          botId: id,
          message: stopped
            ? 'No se pudo borrar el registro remoto; se detuvo el worker.'
            : 'No se pudo borrar ni detener el registro remoto.',
        })
      }
      multiServerStore.removeAssignment(id)
      await this.options.hooks.setExternalBot?.(id, false)
      logEvent('info', {
        scope: 'controller',
        event: 'remove',
        nodeId: assignment.nodeId,
        botId: id,
        message: deleted ? 'Sub bot eliminado del nodo y del principal.' : 'Sub bot eliminado del principal.',
      })
      return true
    })
  }

  async restartBot(botId: string): Promise<boolean> {
    const id = normalizeBotId(botId)
    return this.enqueueBotAssign(id, async () => {
      const assignment = multiServerStore.getAssignment(id)
      if (!assignment) throw new Error('El sub bot no tiene una asignación.')
      const runtime = this.runtimes.get(assignment.nodeId)
      if (!runtime) throw new Error('El servidor del sub bot no existe.')
      const response = await this.agentRequest(
        runtime.config,
        'POST',
        `/bots/${encodeURIComponent(id)}/restart`
      )
      if (response.state) this.applyState(runtime, response.state)
      this.heldAssignments.delete(id)
      const current = multiServerStore.getAssignment(id)
      if (current) {
        multiServerStore.saveAssignment({
          ...current,
          restartAttempts: 0,
          nextRestartAt: null,
          updatedAt: new Date().toISOString(),
        })
      }
      return true
    })
  }

  async moveBot(botId: string, target: string): Promise<boolean> {
    const id = normalizeBotId(botId)
    const assignment = multiServerStore.getAssignment(id)
    if (!assignment) throw new Error('El sub bot no tiene una asignación.')
    if (assignment.sessionMode === 'node' && target !== assignment.nodeId) {
      throw new Error('La sesión de este sub bot es local del nodo; para moverlo hay que re-vincularlo.')
    }
    const targetRuntime = this.runtimeFor(target)
    const moved = await this.relocate(assignment, targetRuntime.config.id, true)
    if (!moved) throw new Error('No se pudo mover el sub bot al servidor indicado.')
    return true
  }

  private async relocate(assignment: Assignment, nodeId?: string, force = false): Promise<boolean> {
    if (assignment.sessionMode === 'node') {
      logEvent('warn', {
        scope: 'controller',
        event: 'pinned-local-session',
        nodeId: assignment.nodeId,
        botId: assignment.botId,
        message: 'La sesión es local del nodo; no se mueve automáticamente. Requiere re-vincularlo.',
      })
      return false
    }
    if (!force && assignment.movedAt) {
      const age = Date.now() - Date.parse(assignment.movedAt)
      if (Number.isFinite(age) && age < this.options.moveCooldownMs) return false
    }
    const current = this.runtimes.get(assignment.nodeId)
    let candidates: NodeRuntime[]
    try {
      candidates = await this.chooseCandidates(
        'No hay otro servidor disponible para mover el sub bot.',
        nodeId,
        true
      )
    } catch {
      if (
        !nodeId &&
        (!current || current.status === 'offline' || current.status === 'error')
      ) {
        multiServerStore.removeAssignment(assignment.botId)
        const record = await subBotStore.get(assignment.botId).catch(() => null)
        const restored = await this.fallbackLocalBot(record)
        if (!restored) await this.options.hooks.setExternalBot?.(assignment.botId, true)
      }
      return false
    }
    const target = candidates.find(runtime => runtime.config.id !== assignment.nodeId)
    if (!target) return false

    const record = await subBotStore.get(assignment.botId).catch(() => null)
    if (!record?.enabled) {
      await this.exportAssignmentSession(assignment)
      await this.stopRemoteAssignment(assignment)
      multiServerStore.removeAssignment(assignment.botId)
      this.localStopped.delete(assignment.botId)
      await this.options.hooks.setExternalBot?.(assignment.botId, false)
      return false
    }
    const exported = await this.exportAssignmentSession(assignment)
    if (!exported && (current?.status === 'online' || current?.status === 'draining')) return false
    const stopped = await this.stopRemoteAssignment(assignment)
    if (!stopped && (current?.status === 'online' || current?.status === 'draining')) return false
    multiServerStore.removeAssignment(assignment.botId)
    try {
      await this.assignBot({
        botId: assignment.botId,
        name: assignment.name,
        env: assignment.env,
        nodeId: target.config.id,
      })
      return true
    } catch {
      return false
    }
  }

  async drainNode(target: string, drain = true): Promise<number> {
    const runtime = this.runtimeFor(target)
    const response = await this.agentRequest(runtime.config, 'POST', '/drain', { drain })
    if (response.state) this.applyState(runtime, response.state)
    if (!drain) return 0
    let moved = 0
    const assignments = multiServerStore.findAssignmentByNode(runtime.config.id)
    for (const assignment of assignments) {
      if (await this.relocate(assignment, undefined, true)) moved += 1
    }
    return moved
  }

  async rebalance(): Promise<number> {
    await this.refreshAll(true)
    return this.rebalanceInternal(true)
  }

  private async rebalanceInternal(force: boolean): Promise<number> {
    if (!force && !this.options.autoRebalance) return 0
    let moved = 0
    for (const runtime of this.runtimes.values()) {
      if (!runtime.config.enabled || runtime.status !== 'online') continue
      if (!nodeIsOverloaded(runtime.state, runtime.config)) continue
      const assignments = multiServerStore.findAssignmentByNode(runtime.config.id)
      for (const assignment of assignments) {
        if (await this.relocate(assignment, undefined, force)) {
          moved += 1
          break
        }
      }
    }

    if (!force && !this.options.autoRebalance) return moved

    const online = [...this.runtimes.values()].filter(
      runtime =>
        runtime.config.enabled &&
        runtime.status === 'online' &&
        runtime.state &&
        !runtime.state.drain
    )
    if (online.length < 2) return moved

    for (const assignment of multiServerStore.assignments()) {
      if (!force && this.coolingDown(assignment)) continue
      const current = this.runtimes.get(assignment.nodeId)
      if (!current || current.status !== 'online' || !current.state) continue
      const currentScore = nodeScore(current.state, current.config)
      const currentBots = multiServerStore.findAssignmentByNode(current.config.id).length
      const overloaded = nodeIsOverloaded(current.state, current.config)
      if (currentBots <= 1 && !overloaded) continue

      let best: NodeRuntime | null = null
      let bestScore = currentScore + this.options.rebalanceThreshold
      for (const runtime of online) {
        if (runtime.config.id === current.config.id) continue
        if (!nodeHasCapacity(runtime.state, runtime.config)) continue
        const score = nodeScore(runtime.state, runtime.config)
        if (score >= bestScore) {
          best = runtime
          bestScore = score
        }
      }
      if (!best) continue
      if (await this.relocate(assignment, best.config.id, force)) {
        moved += 1
        if (!force) break
      }
    }
    return moved
  }

  async purgeNodes(): Promise<
    Array<{ node: string; ok: boolean; purged: number; error?: string }>
  > {
    this.purging = true
    try {
    const results: Array<{ node: string; ok: boolean; purged: number; error?: string }> = []
    const purgedNodes = new Set<string>()
    for (const runtime of this.runtimes.values()) {
      if (!runtime.config.enabled) continue
      if (runtime.status !== 'online' && runtime.status !== 'draining') {
        results.push({ node: runtime.config.name, ok: false, purged: 0, error: 'sin conexión' })
        continue
      }
      try {
        const response = await this.agentRequest(
          runtime.config,
          'POST',
          '/purge',
          undefined,
          120_000
        )
        if (response?.state) this.applyState(runtime, response.state)
        purgedNodes.add(runtime.config.id)
        results.push({
          node: runtime.config.name,
          ok: true,
          purged: Number(response?.purged || 0),
        })
      } catch (error) {
        results.push({
          node: runtime.config.name,
          ok: false,
          purged: 0,
          error: toErrorMessage(error),
        })
      }
    }
    for (const assignment of multiServerStore.assignments()) {
      if (purgedNodes.has(assignment.nodeId)) multiServerStore.removeAssignment(assignment.botId)
    }
    logEvent('warn', {
      scope: 'controller',
      event: 'purge-nodes',
      message: `Purga remota: ${results.filter(item => item.ok).length}/${results.length} nodo(s).`,
      data: { results },
    })
    return results
    } finally {
      this.purging = false
    }
  }

  async broadcast(
    message: string,
    announcementId?: string
  ): Promise<{
    id: string
    results: Array<{
      node: string
      ok: boolean
      queued: number
      skipped: number
      error?: string
    }>
  }> {
    const text = String(message || '').trim()
    if (!text) throw new Error('Falta el mensaje del anuncio.')
    const id =
      String(announcementId || '')
        .replace(/[^a-zA-Z0-9_-]/g, '')
        .slice(0, 80) || `ann-${Date.now()}`
    const results: Array<{
      node: string
      ok: boolean
      queued: number
      skipped: number
      error?: string
    }> = []
    for (const runtime of this.runtimes.values()) {
      if (!runtime.config.enabled) continue
      if (runtime.status !== 'online' && runtime.status !== 'draining') continue
      try {
        const response = await this.agentRequest(
          runtime.config,
          'POST',
          '/broadcast',
          { message: text, id, limit: 3 },
          60_000
        )
        results.push({
          node: runtime.config.name,
          ok: true,
          queued: Array.isArray(response?.queued) ? response.queued.length : 0,
          skipped: Array.isArray(response?.skipped) ? response.skipped.length : 0,
        })
      } catch (error) {
        results.push({
          node: runtime.config.name,
          ok: false,
          queued: 0,
          skipped: 0,
          error: toErrorMessage(error),
        })
      }
    }
    logEvent('info', {
      scope: 'controller',
      event: 'broadcast',
      message: `Anuncio ${id}: ${results.reduce((sum, item) => sum + item.queued, 0)} sub bot(s) en cola.`,
      data: { results },
    })
    return { id, results }
  }

  async applyBotSettings(
    botId: string,
    settings: Record<string, any>
  ): Promise<boolean> {
    const id = normalizeBotId(botId)
    return this.enqueueBotAssign(id, async () => {
      const assignment = multiServerStore.getAssignment(id)
      if (!assignment) return false
      const runtime = this.runtimes.get(assignment.nodeId)
      if (!runtime || runtime.status !== 'online') return false
      await this.agentRequest(runtime.config, 'POST', `/bots/${encodeURIComponent(id)}/settings`, {
        settings,
      })
      return true
    })
  }

  async applyBotEnv(
    botId: string,
    patch: Record<string, string>,
    restart = true
  ): Promise<boolean> {
    const id = normalizeBotId(botId)
    const assignment = multiServerStore.getAssignment(id)
    if (!assignment) return false
    const nextEnv = normalizeEnv({ ...assignment.env, ...normalizeEnv(patch) })
    const sameEnv =
      Object.keys(nextEnv).length === Object.keys(assignment.env).length &&
      Object.entries(nextEnv).every(([key, value]) => assignment.env[key] === value)
    if (sameEnv) return true
    const saved = multiServerStore.saveAssignment({
      ...assignment,
      env: nextEnv,
      updatedAt: new Date().toISOString(),
    })
    if (!restart) return true
    const runtime = this.runtimes.get(saved.nodeId)
    const bot = runtime?.state?.bots.find(item => item.botId === saved.botId)
    const running = Boolean(bot && (bot.status === 'running' || bot.status === 'starting'))
    if (!runtime || runtime.status !== 'online' || !running) return true
    await this.enqueueBotAssign(saved.botId, async () => {
      this.pendingAssignments.add(saved.botId)
      try {
        const record = await subBotStore.get(saved.botId).catch(() => null)
        if (!record) throw new Error('No se encontró el registro del sub bot.')
        const stopped = await this.stopRemoteAssignment(saved)
        if (!stopped) throw new Error('No se pudo detener el sub bot para aplicar la key.')
        let lastError: unknown = null
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            const response = await this.agentRequest(runtime.config, 'POST', '/assign', {
              botId: saved.botId,
              name: saved.name,
              env: nextEnv,
              record,
            })
            if (response.state) this.applyState(runtime, response.state)
            lastError = null
            break
          } catch (error) {
            lastError = error
            if (attempt === 0) await wait(2_000)
          }
        }
        if (lastError) throw lastError
        const current = multiServerStore.getAssignment(saved.botId)
        if (current) {
          multiServerStore.saveAssignment({
            ...current,
            env: nextEnv,
            updatedAt: new Date().toISOString(),
          })
        }
      } finally {
        this.pendingAssignments.delete(saved.botId)
      }
    })
    return true
  }

  async syncNodes(restart = true): Promise<
    Array<{
      node: string
      ok: boolean
      changed: number
      restarted: number
      agentRestartRequired: boolean
      restartRequired: boolean
      errors: string[]
      installError: string | null
      message: string
    }>
  > {
    const results: Array<{
      node: string
      ok: boolean
      changed: number
      restarted: number
      agentRestartRequired: boolean
      restartRequired: boolean
      errors: string[]
      installError: string | null
      message: string
    }> = []
    for (const runtime of this.runtimes.values()) {
      if (!runtime.config.enabled) continue
      if (runtime.status !== 'online' && runtime.status !== 'draining') continue
      try {
        const response = await this.agentRequest(
          runtime.config,
          'POST',
          `/sync?restart=${restart ? '1' : '0'}`,
          undefined,
          300_000
        )
        if (response?.state) this.applyState(runtime, response.state)
        const errors = Array.isArray(response?.errors)
          ? response.errors.map((error: unknown) => String(error))
          : []
        results.push({
          node: runtime.config.name,
          ok: errors.length === 0 && !response?.installError,
          changed: Array.isArray(response?.changed) ? response.changed.length : 0,
          restarted: Number(response?.restarted || 0),
          agentRestartRequired: Boolean(response?.agentRestartRequired),
          restartRequired: Boolean(response?.restartRequired),
          errors,
          installError: response?.installError ? String(response.installError) : null,
          message: String(response?.output || '').slice(0, 300),
        })
      } catch (error) {
        results.push({
          node: runtime.config.name,
          ok: false,
          changed: 0,
          restarted: 0,
          agentRestartRequired: false,
          restartRequired: false,
          errors: [toErrorMessage(error)],
          installError: null,
          message: '',
        })
      }
    }
    return results
  }

  snapshot(): ControllerSnapshot {
    const nodes: NodeView[] = [...this.runtimes.values()].map(runtime => {
      const { token, ...safe } = runtime.config
      const assignments = multiServerStore.findAssignmentByNode(runtime.config.id).length
      return {
        ...safe,
        status: runtime.status,
        lastSeenAt: runtime.lastSeenAt ? new Date(runtime.lastSeenAt).toISOString() : null,
        lastError: runtime.lastError,
        metrics: runtime.state?.metrics || null,
        bots: runtime.state?.bots || [],
        assignments,
        score: runtime.state ? nodeScore(runtime.state, runtime.config) : null,
        realBots: Boolean(runtime.state?.realBots),
      }
    })
    nodes.sort((left, right) => left.name.localeCompare(right.name))
    return {
      version: MULTISERVER_VERSION,
      now: new Date().toISOString(),
      nodes,
      assignments: multiServerStore.assignments(),
    }
  }

  isRemoteRunning(botId: string): boolean {
    const assignment = multiServerStore.getAssignment(normalizeBotId(botId))
    if (!assignment) return false
    const runtime = this.runtimes.get(assignment.nodeId)
    if (!runtime || (runtime.status !== 'online' && runtime.status !== 'draining')) return false
    return Boolean(
      runtime.state?.bots.some(
        bot =>
          bot.botId === assignment.botId &&
          (bot.status === 'running' || bot.status === 'starting')
      )
    )
  }

  async waitForOnline(timeoutMs = 5_000): Promise<boolean> {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      if (this.hasOnlineNode()) return true
      await wait(250)
    }
    return false
  }
}

function renderSnapshot(snapshot: ControllerSnapshot) {
  console.log(`Nodos: ${snapshot.nodes.length} | Asignaciones: ${snapshot.assignments.length}`)
  for (const node of snapshot.nodes) {
    const free = node.metrics ? formatMb(node.metrics.memFree) : 'sin datos'
    const load = node.metrics ? `${node.metrics.load1.toFixed(2)}/${node.metrics.cpuCores}` : '-'
    const score = node.score === null ? '-' : node.score.toFixed(3)
    console.log(
      `- ${node.name} [${node.status}] ${node.host}:${node.port} | bots ${node.bots.length}/${node.maxBots} | RAM libre ${free} | load ${load} | score ${score}`
    )
    if (node.lastError) console.log(`  error: ${node.lastError}`)
  }
  for (const assignment of snapshot.assignments) {
    console.log(
      `  > ${assignment.botId} en ${assignment.nodeId} [${assignment.status}]${assignment.lastError ? ` (${assignment.lastError})` : ''}`
    )
  }
}

async function promptNode(controller: MultiServerController, rl: readline.Interface) {
  const endpoint = (await rl.question('IP o host del servidor Pterodactyl: ')).trim()
  const parsed = (() => {
    try {
      const match = endpoint.match(/^([^:]+):(\d+)$/)
      if (match) return { host: match[1], port: Number(match[2]) }
      return { host: endpoint, port: undefined }
    } catch {
      return { host: endpoint, port: undefined }
    }
  })()
  const portText = parsed.port
    ? String(parsed.port)
    : (await rl.question('Puerto del agente: ')).trim()
  const token = (await rl.question('Token del agente: ')).trim()
  const name = (await rl.question('Nombre del servidor: ')).trim()
  const maxBotsText = (await rl.question('Máximo de sub bots [10]: ')).trim()
  const reserveText = (await rl.question('RAM reservada en MB [512]: ')).trim()
  const config = await controller.addNode({
    host: parsed.host,
    port: Number(portText),
    token,
    name,
    maxBots: Number(maxBotsText || DEFAULT_MAX_BOTS),
    reserveMemMb: Number(reserveText || DEFAULT_RESERVE_MEM_MB),
  })
  console.log(`Servidor agregado: ${config.name} (${config.id}) en ${config.host}:${config.port}`)
}

async function promptAdd(controller: MultiServerController, rl: readline.Interface) {
  try {
    await promptNode(controller, rl)
  } catch (error) {
    console.log(`No se pudo agregar: ${toErrorMessage(error)}`)
  }
}

async function interactive(controller: MultiServerController) {
  const rl = readline.createInterface({ input, output })
  console.log('multiserver listo. Escribe help para ver los comandos.')
  try {
    while (true) {
      const line = (await rl.question('multiserver> ')).trim()
      if (!line) continue
      const [command, ...args] = line.split(/\s+/)
      try {
        if (command === 'help') {
          console.log('add | list | status | assign <botId> | stop <botId> | restart <botId> | move <botId> <nodo> | rebalance | drain <nodo> | resume <nodo> | remove <nodo> | quit')
        } else if (command === 'add') {
          await promptNode(controller, rl)
        } else if (command === 'list' || command === 'status') {
          await controller.refreshAll(true)
          renderSnapshot(controller.snapshot())
        } else if (command === 'assign') {
          const assignment = await controller.assignBot({ botId: args[0], name: args[1] })
          console.log(`Asignado ${assignment.botId} a ${assignment.nodeId}.`)
        } else if (command === 'stop') {
          console.log((await controller.stopBot(args[0])) ? 'Sub bot detenido.' : 'No existe esa asignación.')
        } else if (command === 'restart') {
          await controller.restartBot(args[0])
          console.log('Sub bot reiniciado.')
        } else if (command === 'move') {
          await controller.moveBot(args[0], args[1])
          console.log('Sub bot movido.')
        } else if (command === 'rebalance') {
          console.log(`Movidos: ${await controller.rebalance()}`)
        } else if (command === 'drain') {
          console.log(`Movidos: ${await controller.drainNode(args[0], true)}`)
        } else if (command === 'resume') {
          await controller.drainNode(args[0], false)
          console.log('Servidor habilitado de nuevo.')
        } else if (command === 'remove') {
          console.log((await controller.removeNode(args[0])) ? 'Servidor eliminado.' : 'No encontrado.')
        } else if (command === 'quit' || command === 'exit') {
          break
        } else {
          console.log('Comando no reconocido. Escribe help.')
        }
      } catch (error) {
        console.log(`Error: ${toErrorMessage(error)}`)
      }
    }
  } finally {
    rl.close()
  }
}

async function runOnce(controller: MultiServerController, parsed: ParsedArgs) {
  const command = parsed.command
  const commandValue = flag(parsed, command)
  const target = parsed.target || commandValue || flag(parsed, 'bot') || flag(parsed, 'node')
  if (command === 'add') {
    const endpoint = flag(parsed, 'add') || parsed.target
    const match = endpoint.match(/^([^:]+):(\d+)$/)
    const host = flag(parsed, 'host') || (match ? match[1] : endpoint)
    const port = Number(flag(parsed, 'port') || (match ? match[2] : 0))
    const token = flag(parsed, 'token')
    const name = flag(parsed, 'name') || host
    if (!host || !port || !token) throw new Error('Uso: --add <ip:puerto> --token <token> --name <nombre>')
    const config = await controller.addNode({
      host,
      port,
      token,
      name,
      maxBots: flag(parsed, 'max-bots') ? Number(flag(parsed, 'max-bots')) : undefined,
      reserveMemMb: flag(parsed, 'reserve-mem-mb')
        ? Number(flag(parsed, 'reserve-mem-mb'))
        : undefined,
      maxLoadPerCore: flag(parsed, 'max-load-per-core')
        ? Number(flag(parsed, 'max-load-per-core'))
        : undefined,
      secure: hasFlag(parsed, 'secure') || toBoolean(flag(parsed, 'secure'), false),
    })
    console.log(`Servidor agregado: ${config.name} (${config.id}) en ${config.host}:${config.port}`)
    return
  }
  await controller.refreshAll(true)
  const snapshot = controller.snapshot()
  if (command === 'list' || command === 'status') {
    if (hasFlag(parsed, 'json')) console.log(JSON.stringify(snapshot, null, 2))
    else renderSnapshot(snapshot)
    return
  }
  if (command === 'rebalance') {
    console.log(`Movidos: ${await controller.rebalance()}`)
    return
  }
  if (!target) throw new Error('Indica el sub bot o servidor.')
  if (command === 'assign') {
    const assignment = await controller.assignBot({
      botId: target,
      name: flag(parsed, 'name') || undefined,
      nodeId: flag(parsed, 'node') || undefined,
    })
    if (hasFlag(parsed, 'json')) console.log(JSON.stringify(assignment, null, 2))
    else console.log(`Asignado ${assignment.botId} a ${assignment.nodeId}.`)
    return
  }
  if (command === 'stop') {
    const stopped = await controller.stopBot(target)
    console.log(stopped ? 'Sub bot detenido.' : 'No existe esa asignación.')
    return
  }
  if (command === 'restart') {
    await controller.restartBot(target)
    console.log('Sub bot reiniciado.')
    return
  }
  if (command === 'move') {
    const node = flag(parsed, 'to') || flag(parsed, 'node')
    if (!node) throw new Error('Indica el servidor destino con --to.')
    await controller.moveBot(target, node)
    console.log('Sub bot movido.')
    return
  }
  if (command === 'drain') {
    console.log(`Movidos: ${await controller.drainNode(target, true)}`)
    return
  }
  if (command === 'resume') {
    await controller.drainNode(target, false)
    console.log('Servidor habilitado de nuevo.')
    return
  }
  if (command === 'remove') {
    console.log((await controller.removeNode(target)) ? 'Servidor eliminado.' : 'No encontrado.')
    return
  }
  throw new Error('Comando no reconocido.')
}

async function main() {
  const parsed = parseArgs(process.argv.slice(2))
  if (hasFlag(parsed, 'help')) {
    console.log('Uso: controller.ts [--add ip:puerto --token token --name nombre] [--list] [--assign botId] [--stop botId] [--move botId --to nodo] [--rebalance] [--drain nodo] [--resume nodo] [--remove nodo] [--json]')
    return
  }
  const controller = new MultiServerController()
  await controller.start()
  try {
    if (parsed.command === 'run' && !hasFlag(parsed, 'headless')) {
      await interactive(controller)
      return
    }
    await runOnce(controller, parsed)
  } finally {
    await controller.shutdown()
  }
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href
if (isMain) {
  main().catch(error => {
    console.error(`[multiserver] ${toErrorMessage(error)}`)
    process.exitCode = 1
  })
}
