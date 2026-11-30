import path from 'node:path'
import readline from 'node:readline/promises'
import { stdin as input, stdout as output } from 'node:process'
import { pathToFileURL } from 'node:url'
import WebSocket from 'ws'
import { multiServerStore } from './store.ts'
import {
  DEFAULT_HEARTBEAT_MS,
  DEFAULT_MAX_BOTS,
  DEFAULT_MAX_LOAD_PER_CORE,
  DEFAULT_RESERVE_MEM_MB,
  MULTISERVER_VERSION,
  normalizeBotId,
  normalizeEnv,
  normalizeHost,
  normalizeNodeName,
  normalizePort,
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

type ControllerOptions = {
  maintainMs: number
  staleMs: number
  requestTimeoutMs: number
  moveCooldownMs: number
}

type ParsedArgs = {
  command: string
  target: string
  flags: Map<string, string | true>
}

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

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
  private stopping = false
  private started = false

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
    }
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
    })

    socket.on('message', (data: any) => {
      if (runtime.socket !== socket) return
      try {
        const message = JSON.parse(String(data)) as WsAgentMessage
        if (message.type === 'hello' || message.type === 'state') {
          this.applyState(runtime, message.state)
        }
      } catch {
      }
    })

    socket.on('error', (error: any) => {
      if (runtime.socket !== socket) return
      runtime.lastError = toErrorMessage(error)
    })

    socket.on('close', () => {
      if (runtime.socket !== socket) return
      runtime.socket = null
      if (runtime.status !== 'offline') runtime.status = 'offline'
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
        }
        continue
      }
      if (bot.status === assignment.status && bot.lastError === assignment.lastError) continue
      multiServerStore.saveAssignment({
        ...assignment,
        status: bot.status,
        updatedAt: new Date().toISOString(),
        lastError: bot.lastError,
      })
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
    body?: unknown
  ): Promise<any> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), this.options.requestTimeoutMs)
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

  private coolingDown(assignment: Assignment): boolean {
    if (!assignment.movedAt) return false
    const age = Date.now() - Date.parse(assignment.movedAt)
    return Number.isFinite(age) && age < this.options.moveCooldownMs
  }

  private async restartOnCurrent(assignment: Assignment, runtime: NodeRuntime): Promise<boolean> {
    multiServerStore.removeAssignment(assignment.botId)
    try {
      await this.assignBot({
        botId: assignment.botId,
        name: assignment.name,
        env: assignment.env,
        nodeId: runtime.config.id,
      })
      return true
    } catch (error) {
      multiServerStore.saveAssignment({
        ...assignment,
        status: 'error',
        updatedAt: new Date().toISOString(),
        movedAt: new Date().toISOString(),
        lastError: toErrorMessage(error),
      })
      return false
    }
  }

  private async relocateUnhealthy() {
    for (const assignment of multiServerStore.assignments()) {
      const runtime = this.runtimes.get(assignment.nodeId)
      if (!runtime) {
        await this.relocate(assignment, undefined, true)
        continue
      }
      const exited = assignment.status === 'exited' || assignment.status === 'error'
      if (
        exited &&
        runtime.status === 'online' &&
        runtime.state &&
        !runtime.state.drain &&
        nodeHasCapacity(runtime.state, runtime.config) &&
        !this.coolingDown(assignment)
      ) {
        await this.restartOnCurrent(assignment, runtime)
        continue
      }
      if (
        runtime.status === 'offline' ||
        runtime.status === 'error' ||
        runtime.status === 'draining'
      ) {
        await this.relocate(assignment, undefined, true)
        continue
      }
      if (exited && !this.coolingDown(assignment)) {
        await this.relocate(assignment, undefined, false)
      }
    }
  }

  private async maintain() {
    if (this.maintaining || this.stopping) return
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
    return config
  }

  async removeNode(target: string): Promise<boolean> {
    const runtime = this.runtimeFor(target)
    const assignments = multiServerStore.findAssignmentByNode(runtime.config.id)
    for (const assignment of assignments) {
      if (runtime.status === 'online' || runtime.status === 'draining') {
        try {
          await this.agentRequest(runtime.config, 'POST', `/bots/${encodeURIComponent(assignment.botId)}/stop`)
        } catch {
        }
      }
      multiServerStore.removeAssignment(assignment.botId)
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

  private async chooseCandidates(message: string, nodeId?: string): Promise<NodeRuntime[]> {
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

  async assignBot(input: AssignBotInput): Promise<Assignment> {
    const botId = normalizeBotId(input.botId)
    const env = normalizeEnv(input.env)
    const name = String(input.name || botId).trim().slice(0, 80) || botId
    const existing = multiServerStore.getAssignment(botId)
    if (existing) {
      const runtime = this.runtimes.get(existing.nodeId)
      const bot = runtime?.state?.bots.find(item => item.botId === botId)
      if (
        runtime &&
        runtime.status === 'online' &&
        bot &&
        (bot.status === 'running' || bot.status === 'starting') &&
        (!input.nodeId || input.nodeId === runtime.config.id)
      ) {
        return existing
      }
      multiServerStore.removeAssignment(botId)
    }

    const candidates = await this.chooseCandidates(
      'No hay servidores con recursos disponibles.',
      input.nodeId
    )
    let lastError: unknown = null
    for (const target of candidates) {
      try {
        const response = await this.agentRequest(target.config, 'POST', '/assign', {
          botId,
          name,
          env,
        })
        if (response.state) this.applyState(target, response.state)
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
        }
        return multiServerStore.saveAssignment(assignment)
      } catch (error) {
        lastError = error
      }
    }
    throw new Error(toErrorMessage(lastError || 'No se pudo asignar el sub bot.'))
  }

  async stopBot(botId: string): Promise<boolean> {
    const id = normalizeBotId(botId)
    const assignment = multiServerStore.getAssignment(id)
    if (!assignment) return false
    const runtime = this.runtimes.get(assignment.nodeId)
    if (runtime && (runtime.status === 'online' || runtime.status === 'draining')) {
      try {
        const response = await this.agentRequest(
          runtime.config,
          'POST',
          `/bots/${encodeURIComponent(id)}/stop`
        )
        if (response.state) this.applyState(runtime, response.state)
      } catch {
      }
    }
    multiServerStore.removeAssignment(id)
    return true
  }

  async restartBot(botId: string): Promise<boolean> {
    const id = normalizeBotId(botId)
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
    return true
  }

  async moveBot(botId: string, target: string): Promise<boolean> {
    const id = normalizeBotId(botId)
    const assignment = multiServerStore.getAssignment(id)
    if (!assignment) throw new Error('El sub bot no tiene una asignación.')
    const targetRuntime = this.runtimeFor(target)
    const moved = await this.relocate(assignment, targetRuntime.config.id, true)
    if (!moved) throw new Error('No se pudo mover el sub bot al servidor indicado.')
    return true
  }

  private async relocate(assignment: Assignment, nodeId?: string, force = false): Promise<boolean> {
    if (!force && assignment.movedAt) {
      const age = Date.now() - Date.parse(assignment.movedAt)
      if (Number.isFinite(age) && age < this.options.moveCooldownMs) return false
    }
    const current = this.runtimes.get(assignment.nodeId)
    let candidates: NodeRuntime[]
    try {
      candidates = await this.chooseCandidates(
        'No hay otro servidor disponible para mover el sub bot.',
        nodeId
      )
    } catch {
      return false
    }
    const target = candidates.find(runtime => runtime.config.id !== assignment.nodeId)
    if (!target) return false
    if (current && (current.status === 'online' || current.status === 'draining')) {
      try {
        const response = await this.agentRequest(
          current.config,
          'POST',
          `/bots/${encodeURIComponent(assignment.botId)}/stop`
        )
        if (response.state) this.applyState(current, response.state)
      } catch {
      }
    }
    multiServerStore.removeAssignment(assignment.botId)
    try {
      await this.assignBot({
        botId: assignment.botId,
        name: assignment.name,
        env: assignment.env,
        nodeId: target.config.id,
      })
      return true
    } catch (error) {
      if (current) {
        multiServerStore.saveAssignment({
          ...assignment,
          status: 'error',
          updatedAt: new Date().toISOString(),
          movedAt: new Date().toISOString(),
          lastError: toErrorMessage(error),
        })
      }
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
    return moved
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

  async waitForOnline(timeoutMs = 5_000): Promise<boolean> {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      if ([...this.runtimes.values()].some(runtime => runtime.state)) return true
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
