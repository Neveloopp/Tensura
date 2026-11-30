import 'dotenv/config'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { spawn, type ChildProcess } from 'node:child_process'
import { WebSocketServer } from 'ws'
import { agentIdentityStore } from './store.ts'
import { collectMetrics } from './resources.ts'
import {
  DEFAULT_AGENT_PORT,
  DEFAULT_HEARTBEAT_MS,
  DEFAULT_MAX_BOTS,
  DEFAULT_MAX_LOAD_PER_CORE,
  DEFAULT_RESERVE_MEM_MB,
  MULTISERVER_VERSION,
  normalizeBotId,
  normalizeEnv,
  normalizeHost,
  normalizePort,
  normalizeToken,
  requestToken,
  toBoolean,
  toErrorMessage,
  toNumber,
  tokensEqual,
  type AgentAssignInput,
  type AgentState,
  type BotRuntime,
  type BotRuntimeStatus,
} from './protocol.ts'

type AgentOptions = {
  host: string
  port: number
  name?: string
  token?: string
  nodeId?: string
  maxBots: number
  reserveMemMb: number
  maxLoadPerCore: number
  heartbeatMs: number
  workerCommand?: string
}

type ManagedBot = {
  input: AgentAssignInput
  child: ChildProcess | null
  status: BotRuntimeStatus
  pid: number | null
  startedAt: string | null
  stoppedAt: string | null
  restarts: number
  exitCode: number | null
  lastError: string | null
  intentionalStop: boolean
  restartTimer: NodeJS.Timeout | null
}

class HttpError extends Error {
  status: number

  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

function json(res: http.ServerResponse, status: number, value: unknown) {
  const body = JSON.stringify(value)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
  })
  res.end(body)
}

async function readJson(req: http.IncomingMessage, limit = 64 * 1024): Promise<any> {
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    total += buffer.length
    if (total > limit) throw new HttpError(413, 'Solicitud demasiado grande.')
    chunks.push(buffer)
  }
  if (!total) return {}
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw new HttpError(400, 'JSON inválido.')
  }
}

function parseArgs(argv: string[]): AgentOptions {
  const read = (name: string) => {
    const index = argv.indexOf(name)
    return index >= 0 ? argv[index + 1] : undefined
  }
  return {
    host: normalizeHost(read('--host') || process.env.MULTISERVER_AGENT_HOST || '0.0.0.0'),
    port: normalizePort(read('--port') || process.env.MULTISERVER_AGENT_PORT || DEFAULT_AGENT_PORT),
    name: read('--name') || process.env.MULTISERVER_AGENT_NAME,
    token: read('--token') || process.env.MULTISERVER_TOKEN,
    nodeId: read('--node-id') || process.env.MULTISERVER_NODE_ID,
    maxBots: Math.round(
      toNumber(read('--max-bots') || process.env.MULTISERVER_MAX_BOTS, DEFAULT_MAX_BOTS, 1, 500)
    ),
    reserveMemMb: Math.round(
      toNumber(
        read('--reserve-mem-mb') || process.env.MULTISERVER_RESERVE_MEM_MB,
        DEFAULT_RESERVE_MEM_MB,
        64,
        1_000_000
      )
    ),
    maxLoadPerCore: toNumber(
      read('--max-load-per-core') || process.env.MULTISERVER_MAX_LOAD_PER_CORE,
      DEFAULT_MAX_LOAD_PER_CORE,
      0.1,
      100
    ),
    heartbeatMs: Math.round(
      toNumber(
        read('--heartbeat-ms') || process.env.MULTISERVER_HEARTBEAT_MS,
        DEFAULT_HEARTBEAT_MS,
        1_000,
        120_000
      )
    ),
    workerCommand: read('--worker-command') || process.env.MULTISERVER_WORKER_COMMAND || undefined,
  }
}

export class MultiServerAgent {
  private options: AgentOptions
  private server: http.Server | null = null
  private wss: WebSocketServer | null = null
  private heartbeatTimer: NodeJS.Timeout | null = null
  private clients = new Set<any>()
  private bots = new Map<string, ManagedBot>()
  private token = ''
  private nodeId = ''
  private nodeName = ''
  private startedAt = new Date().toISOString()
  private drain = false
  private stopping = false
  private metrics = {
    memFree: Number.MAX_SAFE_INTEGER,
    loadPerCore: 0,
  }

  constructor(options: Partial<AgentOptions> = {}) {
    const defaults = parseArgs([])
    this.options = {
      ...defaults,
      ...options,
      host: normalizeHost(options.host || defaults.host),
      port: normalizePort(options.port || defaults.port),
      maxBots: Math.round(toNumber(options.maxBots, defaults.maxBots, 1, 500)),
      reserveMemMb: Math.round(toNumber(options.reserveMemMb, defaults.reserveMemMb, 64, 1_000_000)),
      maxLoadPerCore: toNumber(options.maxLoadPerCore, defaults.maxLoadPerCore, 0.1, 100),
      heartbeatMs: Math.round(toNumber(options.heartbeatMs, defaults.heartbeatMs, 1_000, 120_000)),
    }
  }

  async start(): Promise<{ host: string; port: number; nodeId: string; name: string; token: string }> {
    if (this.server) throw new Error('El agente ya está iniciado.')
    const identity = agentIdentityStore.loadOrCreate({
      name: this.options.name,
      token: this.options.token,
      nodeId: this.options.nodeId,
    })
    this.nodeId = identity.nodeId
    this.nodeName = identity.name
    this.token = normalizeToken(identity.token)
    this.startedAt = new Date().toISOString()

    this.server = http.createServer((req, res) => {
      void this.handleHttp(req, res)
    })
    this.wss = new WebSocketServer({ noServer: true })
    this.server.on('upgrade', (req, socket, head) => this.handleUpgrade(req, socket, head))
    this.wss.on('connection', socket => this.handleSocket(socket))

    await new Promise<void>((resolve, reject) => {
      const onError = (error: Error) => {
        this.server?.off('listening', onListening)
        reject(error)
      }
      const onListening = () => {
        this.server?.off('error', onError)
        resolve()
      }
      this.server?.once('error', onError)
      this.server?.once('listening', onListening)
      this.server?.listen(this.options.port, this.options.host)
    })

    this.heartbeatTimer = setInterval(() => {
      void this.broadcastState()
    }, this.options.heartbeatMs)
    this.heartbeatTimer.unref?.()

    return {
      host: this.options.host,
      port: this.options.port,
      nodeId: this.nodeId,
      name: this.nodeName,
      token: this.token,
    }
  }

  async stop(): Promise<void> {
    if (this.stopping) return
    this.stopping = true
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer)
    this.heartbeatTimer = null
    for (const bot of this.bots.values()) {
      bot.intentionalStop = true
      if (bot.restartTimer) clearTimeout(bot.restartTimer)
      bot.restartTimer = null
    }
    await Promise.allSettled([...this.bots.keys()].map(botId => this.stopBot(botId)))
    for (const socket of this.clients) {
      try {
        socket.close()
      } catch {
      }
    }
    this.clients.clear()
    await new Promise<void>(resolve => {
      if (!this.wss) return resolve()
      this.wss.close(() => resolve())
    })
    this.wss = null
    await new Promise<void>(resolve => {
      if (!this.server) return resolve()
      this.server.close(() => resolve())
    })
    this.server = null
  }

  private handleUpgrade(req: http.IncomingMessage, socket: any, head: Buffer) {
    try {
      const url = new URL(String(req.url || ''), 'http://localhost')
      if (url.pathname !== '/ws' || !tokensEqual(requestToken(req), this.token)) {
        socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n')
        socket.destroy()
        return
      }
      this.wss?.handleUpgrade(req, socket, head, ws => {
        this.wss?.emit('connection', ws, req)
      })
    } catch {
      socket.destroy()
    }
  }

  private handleSocket(socket: any) {
    this.clients.add(socket)
    socket.on('close', () => this.clients.delete(socket))
    socket.on('error', () => this.clients.delete(socket))
    socket.on('message', (data: any) => {
      try {
        const message = JSON.parse(String(data))
        if (message?.type === 'ping') {
          socket.send(JSON.stringify({ type: 'pong', at: new Date().toISOString() }))
        }
      } catch {
      }
    })
    void this.state().then(state => {
      this.send(socket, { type: 'hello', state })
    })
  }

  private send(socket: any, value: unknown) {
    if (!socket || socket.readyState !== 1) return
    try {
      socket.send(JSON.stringify(value))
    } catch {
    }
  }

  private async broadcastState() {
    await this.refreshMetrics()
    if (!this.clients.size) return
    const state = await this.state()
    for (const socket of this.clients) this.send(socket, { type: 'state', state })
  }

  private async refreshMetrics() {
    try {
      const metrics = await collectMetrics()
      this.metrics = {
        memFree: metrics.memFree,
        loadPerCore: metrics.cpuLoadPerCore,
      }
    } catch {
    }
  }

  async state(): Promise<AgentState> {
    const metrics = await collectMetrics()
    this.metrics = {
      memFree: metrics.memFree,
      loadPerCore: metrics.cpuLoadPerCore,
    }
    return {
      nodeId: this.nodeId,
      name: this.nodeName,
      version: MULTISERVER_VERSION,
      hostname: os.hostname(),
      platform: os.platform(),
      arch: os.arch(),
      pid: process.pid,
      startedAt: this.startedAt,
      uptimeSec: Math.round(process.uptime()),
      drain: this.drain,
      maxBots: this.options.maxBots,
      reserveMemMb: this.options.reserveMemMb,
      maxLoadPerCore: this.options.maxLoadPerCore,
      metrics,
      bots: [...this.bots.values()].map(bot => this.publicBot(bot)),
    }
  }

  private publicBot(bot: ManagedBot): BotRuntime {
    return {
      botId: bot.input.botId,
      name: bot.input.name || bot.input.botId,
      status: bot.status,
      pid: bot.pid,
      startedAt: bot.startedAt,
      stoppedAt: bot.stoppedAt,
      restarts: bot.restarts,
      exitCode: bot.exitCode,
      lastError: bot.lastError,
    }
  }

  private async handleHttp(req: http.IncomingMessage, res: http.ServerResponse) {
    try {
      if (!tokensEqual(requestToken(req), this.token)) {
        return json(res, 401, { ok: false, error: 'Token inválido.' })
      }
      const url = new URL(String(req.url || '/'), 'http://localhost')
      const method = String(req.method || 'GET').toUpperCase()

      if (method === 'GET' && url.pathname === '/health') {
        return json(res, 200, {
          ok: true,
          node: {
            nodeId: this.nodeId,
            name: this.nodeName,
            version: MULTISERVER_VERSION,
            startedAt: this.startedAt,
            uptimeSec: Math.round(process.uptime()),
            bots: this.bots.size,
            drain: this.drain,
          },
        })
      }

      if (method === 'GET' && url.pathname === '/state') {
        return json(res, 200, { ok: true, state: await this.state() })
      }

      if (method === 'POST' && url.pathname === '/assign') {
        const body = await readJson(req)
        const state = await this.assign({
          botId: body.botId,
          name: body.name,
          env: normalizeEnv(body.env),
        })
        return json(res, 200, { ok: true, state })
      }

      const botMatch = url.pathname.match(/^\/bots\/([a-zA-Z0-9_-]+)$/)
      if (botMatch && method === 'GET') {
        const bot = this.bots.get(botMatch[1])
        if (!bot) return json(res, 404, { ok: false, error: 'Sub bot no encontrado.' })
        return json(res, 200, { ok: true, bot: this.publicBot(bot) })
      }

      const botAction = url.pathname.match(/^\/bots\/([a-zA-Z0-9_-]+)\/(stop|restart)$/)
      if (botAction && method === 'POST') {
        if (botAction[2] === 'stop') {
          await this.stopBot(botAction[1])
          return json(res, 200, { ok: true, state: await this.state() })
        }
        await this.restartBot(botAction[1])
        return json(res, 200, { ok: true, state: await this.state() })
      }

      if (method === 'POST' && url.pathname === '/drain') {
        const body = await readJson(req)
        this.drain = toBoolean(body.drain, true)
        return json(res, 200, { ok: true, drain: this.drain, state: await this.state() })
      }

      return json(res, 404, { ok: false, error: 'Ruta no encontrada.' })
    } catch (error) {
      const status = error instanceof HttpError ? error.status : 500
      return json(res, status, { ok: false, error: toErrorMessage(error) })
    }
  }

  async assign(input: AgentAssignInput): Promise<AgentState> {
    const botId = normalizeBotId(input.botId)
    const existing = this.bots.get(botId)
    if (existing && (existing.status === 'running' || existing.status === 'starting')) {
      return this.state()
    }
    if (this.drain) throw new HttpError(409, 'El servidor está en mantenimiento.')
    if (this.bots.size >= this.options.maxBots) {
      throw new HttpError(409, 'El servidor alcanzó el máximo de sub bots.')
    }
    await this.refreshMetrics()
    const freeMb = this.metrics.memFree / 1_000_000
    if (freeMb < this.options.reserveMemMb) {
      throw new HttpError(409, 'El servidor no tiene memoria libre suficiente.')
    }
    if (this.metrics.loadPerCore > this.options.maxLoadPerCore) {
      throw new HttpError(409, 'El servidor está sobrecargado.')
    }

    const bot: ManagedBot = {
      input: {
        botId,
        name: String(input.name || input.botId).slice(0, 80),
        env: normalizeEnv(input.env),
      },
      child: null,
      status: 'starting',
      pid: null,
      startedAt: null,
      stoppedAt: null,
      restarts: 0,
      exitCode: null,
      lastError: null,
      intentionalStop: false,
      restartTimer: null,
    }
    this.bots.set(botId, bot)
    this.spawnBot(bot)
    return this.state()
  }

  private spawnBot(bot: ManagedBot) {
    const botId = bot.input.botId
    const env = {
      ...process.env,
      ...bot.input.env,
      MULTISERVER_NODE_ID: this.nodeId,
      MULTISERVER_NODE_NAME: this.nodeName,
      MULTISERVER_BOT_ID: botId,
      MULTISERVER_BOT_NAME: bot.input.name || botId,
    }
    const stdio: ['ignore', 'pipe', 'pipe'] = ['ignore', 'pipe', 'pipe']
    let child: ChildProcess

    try {
      if (this.options.workerCommand) {
        child = spawn(this.options.workerCommand, {
          cwd: process.cwd(),
          env,
          shell: true,
          stdio,
          windowsHide: true,
        })
      } else {
        const workerPath = process.env.MULTISERVER_WORKER
          ? path.resolve(process.env.MULTISERVER_WORKER)
          : path.join(path.dirname(fileURLToPath(import.meta.url)), 'worker.ts')
        child = spawn(process.execPath, ['--import', 'tsx', workerPath], {
          cwd: process.cwd(),
          env,
          stdio,
          windowsHide: true,
        })
      }
    } catch (error) {
      bot.status = 'error'
      bot.lastError = toErrorMessage(error)
      return
    }

    bot.child = child
    bot.pid = child.pid || null
    bot.startedAt = new Date().toISOString()
    bot.status = 'starting'
    bot.exitCode = null
    bot.lastError = null

    child.stdout?.on('data', chunk => this.log(botId, String(chunk)))
    child.stderr?.on('data', chunk => this.log(botId, String(chunk)))
    child.on('error', error => {
      bot.lastError = toErrorMessage(error)
      bot.status = 'error'
    })
    child.on('exit', (code, signal) => this.handleExit(bot, code, signal))

    const timer = setTimeout(() => {
      if (bot.child === child && bot.status === 'starting') bot.status = 'running'
    }, 500)
    timer.unref?.()
  }

  private log(botId: string, message: string) {
    const text = String(message || '').trim()
    if (!text) return
    for (const line of text.split(/\r?\n/).slice(-20)) {
      console.log(`[subbot:${botId}] ${line}`)
    }
  }

  private handleExit(bot: ManagedBot, code: number | null, signal: NodeJS.Signals | null) {
    bot.child = null
    bot.pid = null
    bot.exitCode = code
    bot.stoppedAt = new Date().toISOString()
    if (bot.intentionalStop || this.stopping) {
      bot.status = 'stopped'
      return
    }
    if (bot.restarts >= 3) {
      bot.status = 'error'
      bot.lastError = `El proceso terminó (${code ?? signal ?? 'sin código'}).`
      return
    }
    bot.restarts += 1
    bot.status = 'starting'
    bot.lastError = `Reiniciando tras salida (${code ?? signal ?? 'sin código'}).`
    bot.restartTimer = setTimeout(() => {
      bot.restartTimer = null
      if (!this.stopping && !bot.intentionalStop) this.spawnBot(bot)
    }, Math.min(2_000 * bot.restarts, 10_000))
    bot.restartTimer.unref?.()
  }

  private async waitForExit(bot: ManagedBot, timeoutMs: number) {
    const child = bot.child
    if (!child) return
    await new Promise<void>(resolve => {
      let done = false
      const finish = () => {
        if (done) return
        done = true
        clearTimeout(timer)
        resolve()
      }
      const timer = setTimeout(() => {
        try {
          child.kill('SIGKILL')
        } catch {
        }
        finish()
      }, timeoutMs)
      child.once('exit', finish)
      child.once('error', finish)
      try {
        child.kill('SIGTERM')
      } catch {
        finish()
      }
    })
  }

  async stopBot(botId: string): Promise<boolean> {
    const id = normalizeBotId(botId)
    const bot = this.bots.get(id)
    if (!bot) return false
    bot.intentionalStop = true
    if (bot.restartTimer) clearTimeout(bot.restartTimer)
    bot.restartTimer = null
    if (!bot.child) {
      this.bots.delete(id)
      return true
    }
    bot.status = 'stopping'
    await this.waitForExit(bot, 6_000)
    bot.stoppedAt = new Date().toISOString()
    this.bots.delete(id)
    return true
  }

  async restartBot(botId: string): Promise<boolean> {
    const id = normalizeBotId(botId)
    const bot = this.bots.get(id)
    if (!bot) throw new HttpError(404, 'Sub bot no encontrado.')
    const input = bot.input
    await this.stopBot(id)
    await this.assign(input)
    return true
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  const agent = new MultiServerAgent(options)
  try {
    const address = await agent.start()
    console.log(`[multiserver] ${address.name} (${address.nodeId}) escuchando en ${address.host}:${address.port}`)
    console.log(`[multiserver] token: ${address.token}`)
    console.log(`[multiserver] worker: ${options.workerCommand || 'worker.ts'}`)
    console.log('[multiserver] usa este host, puerto y token al agregar el servidor en el controlador.')
  } catch (error) {
    console.error('[multiserver] no se pudo iniciar:', toErrorMessage(error))
    process.exitCode = 1
    return
  }

  const shutdown = async () => {
    await agent.stop()
    process.exit(0)
  }
  process.once('SIGINT', () => void shutdown())
  process.once('SIGTERM', () => void shutdown())
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href
if (isMain) void main()
