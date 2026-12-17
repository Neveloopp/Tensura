import 'dotenv/config'
import crypto from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { execFile, execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { WebSocketServer } from 'ws'
import { agentIdentityStore } from './store.ts'
import { collectMetrics } from './resources.ts'
import {
  DEFAULT_AGENT_PORT,
  DEFAULT_HEARTBEAT_MS,
  DEFAULT_MAX_BOTS,
  DEFAULT_MAX_LOAD_PER_CORE,
  DEFAULT_RESERVE_MEM_MB,
  DEFAULT_SESSION_MAX_BYTES,
  DEFAULT_SESSION_MAX_FILES,
  MAX_SESSION_MAX_FILES,
  MULTISERVER_VERSION,
  SUBBOT_FATAL_EXIT_CODE,
  normalizeAgentRecord,
  normalizeBotId,
  normalizeEnv,
  normalizeHost,
  normalizePort,
  normalizeSessionBundle,
  normalizeSessionId,
  normalizeToken,
  requestToken,
  toBoolean,
  toErrorMessage,
  toNumber,
  tokensEqual,
  type AgentAssignInput,
  type AgentState,
  type AgentSubBotRecord,
  type BotRuntime,
  type BotRuntimeStatus,
  type SessionBundle,
  type RemotePairingView,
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
  record: AgentSubBotRecord | null
  sessionId: string | null
  child: ChildProcess | null
  status: BotRuntimeStatus
  pid: number | null
  startedAt: string | null
  stoppedAt: string | null
  restarts: number
  exitCode: number | null
  lastError: string | null
  lastOutput: string | null
  intentionalStop: boolean
  restartTimer: NodeJS.Timeout | null
}

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))
const AGENT_DIR = path.dirname(fileURLToPath(import.meta.url))
const BOT_ROOT = path.resolve(process.env.MULTISERVER_BOT_ROOT || process.cwd())
const SESSION_ROOT = path.resolve(
  BOT_ROOT,
  process.env.MULTISERVER_SESSION_DIR || process.env.SUBBOT_SESSION_DIR || path.join('Sessions', 'SubBots')
)
const DATA_ROOT = path.resolve(
  BOT_ROOT,
  process.env.MULTISERVER_DATA_ROOT || path.join('database', 'multiserver-bots')
)
const LOG_ROOT = path.resolve(
  BOT_ROOT,
  process.env.MULTISERVER_LOG_DIR || path.join('database', 'logs')
)
const SESSION_MAX_BYTES = Math.round(
  toNumber(process.env.MULTISERVER_SESSION_MAX_MB, DEFAULT_SESSION_MAX_BYTES / 1_000_000, 1, 256) *
    1_000_000
)
const ACTIVITY_FILE = path.resolve(
  BOT_ROOT,
  process.env.MULTISERVER_ACTIVITY_FILE || path.join('database', 'activity.json')
)
const BROADCAST_ROOT = path.resolve(
  BOT_ROOT,
  process.env.MULTISERVER_BROADCAST_DIR || path.join('database', 'multiserver-broadcasts')
)

type BroadcastChat = { id: string; name: string; score: number; type: string }

function topChatsForBot(botId: string, limit: number): BroadcastChat[] {
  const id = String(botId || '').replace(/\D/g, '')
  if (!id) return []
  let data: any = null
  try {
    data = JSON.parse(fs.readFileSync(ACTIVITY_FILE, 'utf8'))
  } catch {
    return []
  }
  const record =
    data?.[`${id}@s.whatsapp.net`] ||
    data?.[id] ||
    Object.entries(data || {}).find(([key]) => String(key).startsWith(`${id}@`))?.[1]
  const chats = record?.chats && typeof record.chats === 'object' ? record.chats : {}
  return Object.entries(chats)
    .map(([key, raw]: [string, any]) => ({
      id: String(raw?.id || key),
      name: String(raw?.name || raw?.id || key)
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 120),
      score: Math.max(0, Number(raw?.score) || 0),
      type: raw?.type === 'private' ? 'private' : 'group',
    }))
    .filter(item => {
      if (!/^\d+@(s\.whatsapp\.net|g\.us)$/.test(item.id)) return false
      return item.score > 0
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, Math.max(1, Math.min(3, limit)))
}

async function writeJsonAtomic(file: string, value: unknown) {
  await fs.promises.mkdir(path.dirname(file), { recursive: true })
  const temporary = `${file}.${process.pid}.${Date.now()}.tmp`
  await fs.promises.writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
  await fs.promises.rename(temporary, file)
}
const SESSION_MAX_FILES = Math.round(
  toNumber(
    process.env.MULTISERVER_SESSION_MAX_FILES,
    DEFAULT_SESSION_MAX_FILES,
    1,
    MAX_SESSION_MAX_FILES
  )
)
const IGNORED_BOT_LOG = [
  /Siguiendo canal /,
  /Closing session:/,
  /Opening session:/,
  /Closing open session/,
  /Removing old closed session/,
  /Session already (closed|open)/,
  /Decrypted message with closed session/,
  /Duplicate PreKeyWhisperMessage/,
]

class HttpError extends Error {
  status: number

  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

function runCommand(
  command: string,
  args: string[],
  cwd: string,
  timeoutMs = 120_000
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(
      command,
      args,
      {
        cwd,
        timeout: timeoutMs,
        maxBuffer: 8 * 1024 * 1024,
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
      },
      (error, stdout, stderr) => {
        if (error) {
          reject(new Error(String(stderr || error.message || error).trim().slice(0, 500)))
          return
        }
        resolve({ stdout: String(stdout || ''), stderr: String(stderr || '') })
      }
    )
  })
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
  private baileysPatchChecked = false
  private metrics = {
    memFree: Number.MAX_SAFE_INTEGER,
    loadPerCore: 0,
  }
  private lastLog = new Map<string, { line: string; at: number }>()
  private assignQueue: Promise<unknown> = Promise.resolve()
  private pairings = new Map<
    string,
    {
      child: ChildProcess
      stateFile: string
      storeFile: string
      sessionId: string
      createdAt: number
    }
  >()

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

  private realBotRuntime(): boolean {
    return fs.existsSync(path.join(BOT_ROOT, 'core', 'subbots', 'manager.ts'))
  }

  private botDataFile(botId: string): string {
    return path.join(DATA_ROOT, `${normalizeBotId(botId)}.json`)
  }

  private pairStateFile(pairId: string): string {
    return path.join(BOT_ROOT, 'database', 'multiserver-pairs', `${pairId}.json`)
  }

  private pairStoreFile(pairId: string): string {
    return path.join(BOT_ROOT, 'database', 'multiserver-pairs', `${pairId}.store.json`)
  }

  private async findPairingStateFile(id: string): Promise<string | null> {
    const direct = this.pairStateFile(id)
    if (fs.existsSync(direct)) return direct
    const dir = path.dirname(direct)
    const safe = String(id || '').replace(/[^a-zA-Z0-9_-]/g, '')
    if (!safe) return null
    try {
      const entries = await fs.promises.readdir(dir)
      for (const entry of entries) {
        if (!entry.endsWith('.json') || entry.endsWith('.store.json')) continue
        const file = path.join(dir, entry)
        try {
          const raw = JSON.parse(await fs.promises.readFile(file, 'utf8'))
          if (raw?.sessionId === safe || raw?.pairId === safe) return file
        } catch {
        }
      }
    } catch {
    }
    return null
  }

  private async readPairingState(id: string): Promise<RemotePairingView | null> {
    try {
      const file = await this.findPairingStateFile(id)
      if (!file) return null
      const raw = JSON.parse(await fs.promises.readFile(file, 'utf8'))
      const status = [
        'pairing',
        'connecting',
        'online',
        'offline',
        'disabled',
        'error',
        'completed',
      ].includes(raw?.status)
        ? (raw.status as RemotePairingView['status'])
        : 'error'
      return {
        sessionId: String(raw?.sessionId || ''),
        pairId: String(raw?.pairId || ''),
        method: raw?.method === 'code' ? 'code' : raw?.method === 'qr' ? 'qr' : null,
        status,
        botId: String(raw?.botId || ''),
        qr: String(raw?.qr || ''),
        code: String(raw?.code || ''),
        error: String(raw?.error || ''),
        ownerAccountId: String(raw?.ownerAccountId || ''),
        record: raw?.record || null,
      }
    } catch {
      return null
    }
  }

  private async finalizePairing(id: string, state: RemotePairingView): Promise<RemotePairingView> {
    if (state.status === 'completed' || state.status === 'error') {
      for (const [key, job] of this.pairings) {
        if (key === state.pairId || job.sessionId === state.sessionId) this.pairings.delete(key)
      }
    }
    if (state.status !== 'completed' || !state.record?.botId) return state
    try {
      const file = await this.findPairingStateFile(id)
      if (!file) return state
      const raw = JSON.parse(await fs.promises.readFile(file, 'utf8'))
      if (raw?.finalized) return state
      const record = normalizeAgentRecord(state.record)
      if (!record) throw new Error('El registro de la vinculación es inválido.')
      await this.writeRecord(record)
      const storeId = String(raw?.pairId || state.pairId || id)
      await fs.promises.rm(this.pairStoreFile(storeId), { force: true })
      raw.finalized = true
      raw.finalizedAt = new Date().toISOString()
      await writeJsonAtomic(file, raw)
    } catch (error) {
      this.writeLog('warn', 'pair-finalize-failed', {
        pairId: state.pairId || id,
        message: toErrorMessage(error),
      })
    }
    return state
  }

  private async startPairing(input: {
    method?: unknown
    phone?: unknown
    managerPhone?: unknown
    ownerAccountId?: unknown
  }): Promise<RemotePairingView> {
    if (!this.realBotRuntime()) throw new HttpError(409, 'El runtime real de sub bots no está disponible.')
    if (this.drain) throw new HttpError(409, 'El nodo está en mantenimiento.')
    if (this.bots.size + this.pairings.size >= this.options.maxBots) {
      throw new HttpError(409, 'El nodo alcanzó el máximo de sub bots.')
    }
    if (this.metrics.memFree < this.options.reserveMemMb) {
      throw new HttpError(409, 'El nodo no tiene memoria libre suficiente para vincular.')
    }
    const method = input.method === 'code' ? 'code' : 'qr'
    const phone = String(input.phone || '').replace(/\D/g, '')
    const managerPhone = String(input.managerPhone || '').replace(/\D/g, '')
    const ownerAccountId = String(input.ownerAccountId || '').trim()
    if (!ownerAccountId) throw new HttpError(400, 'Falta la cuenta que solicita la vinculación.')
    if (method === 'code' && (phone.length < 7 || phone.length > 15)) {
      throw new HttpError(400, 'El teléfono debe tener entre 7 y 15 dígitos.')
    }
    const pairId = `pair-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`
    const stateFile = this.pairStateFile(pairId)
    const storeFile = this.pairStoreFile(pairId)
    await fs.promises.mkdir(path.dirname(stateFile), { recursive: true })
    await writeJsonAtomic(storeFile, { version: 1, bots: [] })
    const workerPath = path.join(AGENT_DIR, 'pair-worker.ts')
    const nativeTypescript = ['strip', 'transform'].includes(
      String((process.features as any)?.typescript || '')
    )
    const args = nativeTypescript
      ? ['--experimental-strip-types', workerPath]
      : ['--import', 'tsx', workerPath]
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      MULTISERVER_BOT_ROOT: BOT_ROOT,
      MULTISERVER_NODE_ID: this.nodeId,
      MULTISERVER_NODE_NAME: this.nodeName,
      MULTISERVER_PAIR_ID: pairId,
      MULTISERVER_PAIR_STATE: stateFile,
      MULTISERVER_PAIR_STORE: storeFile,
      MULTISERVER_PAIR_METHOD: method,
      MULTISERVER_PAIR_PHONE: phone,
      MULTISERVER_PAIR_MANAGER: managerPhone,
      MULTISERVER_PAIR_OWNER: ownerAccountId,
      SUBBOT_SUPERVISOR_ENABLED: '0',
      SUBBOT_SESSION_DIR: SESSION_ROOT,
    }
    const child = spawn(process.execPath, args, {
      cwd: BOT_ROOT,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    })
    const pairStartedAt = Date.now()
    let stderr = ''
    child.stdout?.on('data', chunk => {
      this.writeLog('info', 'pair-output', {
        pairId,
        message: String(chunk).slice(0, 2000),
      })
    })
    child.stderr?.on('data', chunk => {
      stderr = `${stderr}${String(chunk)}`.slice(-4000)
      this.writeLog('warn', 'pair-output', {
        pairId,
        message: String(chunk).slice(0, 2000),
      })
    })
    child.once('exit', (code, signal) => {
      this.writeLog('info', 'pair-exit', {
        pairId,
        code,
        signal: signal || '',
        durationMs: Date.now() - pairStartedAt,
      })
    })
    this.pairings.set(pairId, {
      child,
      stateFile,
      storeFile,
      sessionId: '',
      createdAt: Date.now(),
    })
    this.writeLog('info', 'pair-start', {
      pairId,
      message: `Vinculación ${method} iniciada en ${this.nodeName}.`,
    })

    for (let attempt = 0; attempt < 40; attempt += 1) {
      await new Promise(resolve => setTimeout(resolve, 250))
      const state = await this.readPairingState(pairId)
      if (state) {
        const job = this.pairings.get(pairId)
        if (job) job.sessionId = state.sessionId
        return state
      }
      if (child.exitCode !== null) break
    }
    try {
      child.kill('SIGKILL')
    } catch {
    }
    this.pairings.delete(pairId)
    throw new HttpError(
      502,
      `El worker de vinculación no respondió.${stderr ? ` ${stderr.trim().slice(0, 300)}` : ''}`
    )
  }

  private async cancelPairing(id: string): Promise<boolean> {
    const job =
      this.pairings.get(id) ||
      [...this.pairings.values()].find(item => item.sessionId === id)
    let state: RemotePairingView | null = null
    try {
      const file = await this.findPairingStateFile(id)
      if (file) state = JSON.parse(await fs.promises.readFile(file, 'utf8'))
    } catch {
    }
    if (job?.child && job.child.exitCode === null) {
      job.child.kill('SIGTERM')
      await new Promise<void>(resolve => {
        const timer = setTimeout(() => {
          try {
            job.child.kill('SIGKILL')
          } catch {
          }
          resolve()
        }, 3_000)
        job.child.once('exit', () => {
          clearTimeout(timer)
          resolve()
        })
      })
    }
    if (job) {
      for (const [key, value] of this.pairings) {
        if (value === job) this.pairings.delete(key)
      }
    }
    if (state?.status !== 'completed' && state?.sessionId) {
      await fs.promises.rm(this.sessionDir(state.sessionId), { recursive: true, force: true })
    }
    const storeId = String(state?.pairId || id)
    await fs.promises.rm(this.pairStateFile(String(state?.pairId || id)), { force: true })
    await fs.promises.rm(this.pairStoreFile(storeId), { force: true })
    return Boolean(job || state)
  }

  private sessionDir(sessionId: string): string {
    return path.join(SESSION_ROOT, normalizeSessionId(sessionId))
  }

  private safeRelativeFile(value: unknown): string {
    const relative = String(value || '').replace(/\\/g, '/').trim()
    if (!relative || relative.length > 300 || relative.startsWith('/')) {
      throw new HttpError(400, 'Ruta de sesión inválida.')
    }
    const parts = relative.split('/')
    if (parts.some(part => !part || part === '.' || part === '..' || part.includes(':'))) {
      throw new HttpError(400, 'Ruta de sesión inválida.')
    }
    return parts.join(path.sep)
  }

  private async writeJsonAtomic(file: string, value: unknown) {
    await fs.promises.mkdir(path.dirname(file), { recursive: true })
    const temporary = `${file}.${process.pid}.${Date.now()}.tmp`
    await fs.promises.writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, {
      encoding: 'utf8',
      mode: 0o600,
    })
    await fs.promises.rename(temporary, file)
    await fs.promises.chmod(file, 0o600).catch(() => undefined)
  }

  private async writeBotSettings(botId: string, settings: Record<string, unknown>) {
    const file = path.join(BOT_ROOT, 'database', 'settings.json')
    let data: Record<string, any> = {}
    try {
      const parsed = JSON.parse(await fs.promises.readFile(file, 'utf8'))
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) data = parsed
    } catch {}
    const id = normalizeBotId(botId)
    data[id] = { ...(data[id] || {}), ...settings, id }
    delete data[`${id}@s.whatsapp.net`]
    await this.writeJsonAtomic(file, data)
  }

  private async writeRecord(record: AgentSubBotRecord) {
    await this.writeJsonAtomic(this.botDataFile(record.botId), {
      version: 1,
      bots: [record],
    })
  }

  private async readRecord(botId: string): Promise<AgentSubBotRecord | null> {
    try {
      const raw = JSON.parse(await fs.promises.readFile(this.botDataFile(botId), 'utf8'))
      const records = Array.isArray(raw?.bots) ? raw.bots : []
      return normalizeAgentRecord(records[0])
    } catch {
      return null
    }
  }

  private async writeSessionBundle(bundle: SessionBundle) {
    const dir = this.sessionDir(bundle.sessionId)
    await fs.promises.mkdir(dir, { recursive: true })
    let total = 0
    if (bundle.files.length > SESSION_MAX_FILES) {
      throw new HttpError(413, 'La sesión tiene demasiados archivos.')
    }
    for (const file of bundle.files) {
      const relative = this.safeRelativeFile(file.path)
      const data = Buffer.from(String(file.data || ''), 'base64')
      total += data.length
      if (!data.length || total > SESSION_MAX_BYTES) {
        throw new HttpError(413, 'La sesión del sub bot es demasiado grande.')
      }
      const target = path.join(dir, relative)
      const resolved = path.resolve(target)
      if (!resolved.startsWith(`${path.resolve(dir)}${path.sep}`)) {
        throw new HttpError(400, 'Ruta de sesión inválida.')
      }
      await fs.promises.mkdir(path.dirname(resolved), { recursive: true })
      const temporary = `${resolved}.${process.pid}.${Date.now()}.tmp`
      await fs.promises.writeFile(temporary, data, { mode: Number(file.mode) || 0o600 })
      await fs.promises.rename(temporary, resolved)
      await fs.promises.chmod(resolved, Number(file.mode) || 0o600).catch(() => undefined)
    }
  }

  private async readSessionBundle(sessionId: string): Promise<SessionBundle> {
    const id = normalizeSessionId(sessionId)
    const root = this.sessionDir(id)
    const files: SessionBundle['files'] = []
    let total = 0
    const walk = async (dir: string, prefix = '') => {
      const entries = await fs.promises.readdir(dir, { withFileTypes: true })
      for (const entry of entries) {
        if (entry.isSymbolicLink()) continue
        const relative = prefix ? `${prefix}/${entry.name}` : entry.name
        const full = path.join(dir, entry.name)
        if (entry.isDirectory()) {
          await walk(full, relative)
          continue
        }
        if (!entry.isFile()) continue
        if (files.length >= SESSION_MAX_FILES) {
          throw new HttpError(413, 'La sesión tiene demasiados archivos.')
        }
        const stat = await fs.promises.stat(full)
        if (total + stat.size > SESSION_MAX_BYTES) {
          throw new HttpError(413, 'La sesión del sub bot es demasiado grande.')
        }
        total += stat.size
        const data = await fs.promises.readFile(full)
        files.push({ path: relative, data: data.toString('base64'), mode: stat.mode & 0o777 })
      }
    }
    if (!fs.existsSync(root)) throw new HttpError(404, 'La sesión del sub bot no existe en este nodo.')
    await walk(root)
    if (!files.some(file => file.path === 'creds.json')) {
      throw new HttpError(404, 'La sesión del sub bot no contiene creds.json.')
    }
    return { sessionId: id, files }
  }

  private ensureBaileysPatch(): void {
    if (this.baileysPatchChecked) return
    this.baileysPatchChecked = true
    try {
      const script = path.join(BOT_ROOT, 'scripts', 'patch-baileys.mjs')
      if (!fs.existsSync(script)) return
      const output = execFileSync(process.execPath, [script], {
        cwd: BOT_ROOT,
        encoding: 'utf8',
        timeout: 30_000,
        stdio: ['ignore', 'pipe', 'pipe'],
      }).trim()
      if (output) this.writeLog('info', 'baileys-patch', { message: output })
    } catch (error) {
      this.writeLog('warn', 'baileys-patch', { message: toErrorMessage(error) })
    }
  }

  private workerFor(botId: string): { command?: string; workerPath?: string; cwd: string; real: boolean } {
    const real = this.realBotRuntime()
    const cwd = real ? BOT_ROOT : process.cwd()
    if (this.options.workerCommand) {
      return { command: this.options.workerCommand, cwd, real }
    }
    const configured = String(process.env.MULTISERVER_WORKER || '').trim()
    let workerPath = ''
    if (configured) {
      workerPath = path.isAbsolute(configured) ? configured : path.resolve(cwd, configured)
      if (!fs.existsSync(workerPath)) workerPath = ''
    }
    if (!workerPath) {
      workerPath = path.join(AGENT_DIR, real ? 'subbot-worker.ts' : 'worker.ts')
    }
    return { workerPath, cwd, real }
  }

  private workerEnv(botId: string): NodeJS.ProcessEnv {
    const real = this.realBotRuntime()
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      MULTISERVER_NODE_ID: this.nodeId,
      MULTISERVER_NODE_NAME: this.nodeName,
      MULTISERVER_BOT_ID: botId,
    }
    if (real) {
      env.MULTISERVER_BOT_ROOT = BOT_ROOT
      env.SUBBOT_DATA_FILE = this.botDataFile(botId)
      env.SUBBOT_SESSION_DIR = SESSION_ROOT
      env.SUBBOT_SUPERVISOR_ENABLED = '0'
    }
    return env
  }

  private enqueueAssign<T>(operation: () => Promise<T>): Promise<T> {
    const next = this.assignQueue.then(operation, operation)
    this.assignQueue = next.then(
      () => undefined,
      () => undefined
    )
    return next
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
    this.writeLog('info', 'agent-started', {
      message: `Agente escuchando en ${this.options.host}:${this.options.port}.`,
    })
    this.writeLog('info', 'agent-runtime', {
      message: `Node ${process.version}; typescript=${String((process.features as any)?.typescript || 'no')}; worker=${this.options.workerCommand ? 'override' : 'auto'}.`,
    })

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
    for (const job of this.pairings.values()) {
      try {
        job.child.kill('SIGTERM')
      } catch {
      }
    }
    this.pairings.clear()
    for (const bot of this.bots.values()) {
      bot.intentionalStop = true
      if (bot.restartTimer) clearTimeout(bot.restartTimer)
      bot.restartTimer = null
    }
    await Promise.allSettled([...this.bots.keys()].map(botId => this.stopBotUnlocked(botId)))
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

  private writeLog(
    level: 'info' | 'warn' | 'error',
    event: string,
    fields: Record<string, unknown> = {},
    toConsole = true
  ) {
    const entry = {
      at: new Date().toISOString(),
      level,
      scope: 'agent',
      event,
      nodeId: this.nodeId,
      nodeName: this.nodeName,
      ...fields,
    }
    try {
      const day = entry.at.slice(0, 10)
      fs.mkdirSync(LOG_ROOT, { recursive: true })
      fs.appendFileSync(path.join(LOG_ROOT, `agent-${day}.log`), `${JSON.stringify(entry)}\n`, 'utf8')
    } catch {
    }
    if (toConsole) {
      const message = fields.message ? `: ${String(fields.message)}` : ''
      console.log(`[multiserver] ${level} ${event}${message}`)
    }
    for (const socket of this.clients) this.send(socket, { type: 'log', entry })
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
      realBots: this.realBotRuntime(),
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
      sessionId: bot.sessionId,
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
            nodeVersion: process.version,
            typescript: String((process.features as any)?.typescript || ''),
            workerCommand: this.options.workerCommand ? 'override' : 'auto',
            syncRolling: true,
            startedAt: this.startedAt,
            uptimeSec: Math.round(process.uptime()),
            bots: this.bots.size,
            pairings: this.pairings.size,
            drain: this.drain,
          },
        })
      }

      if (method === 'POST' && url.pathname === '/pair') {
        const body = await readJson(req, 64 * 1024)
        const state = await this.startPairing({
          method: body?.method,
          phone: body?.phone,
          managerPhone: body?.managerPhone,
          ownerAccountId: body?.ownerAccountId,
        })
        return json(res, 200, { ok: true, pairing: state })
      }

      const pairMatch = url.pathname.match(/^\/pair\/([a-zA-Z0-9_-]+)$/)
      if (pairMatch && method === 'GET') {
        const state = await this.readPairingState(pairMatch[1])
        if (!state) return json(res, 404, { ok: false, error: 'Vinculación no encontrada.' })
        return json(res, 200, {
          ok: true,
          pairing: await this.finalizePairing(pairMatch[1], state),
        })
      }

      if (pairMatch && method === 'DELETE') {
        const owner = String(url.searchParams.get('ownerAccountId') || '').trim()
        const state = await this.readPairingState(pairMatch[1])
        if (!state) return json(res, 404, { ok: false, error: 'Vinculación no encontrada.' })
        if (owner && state.ownerAccountId && state.ownerAccountId !== owner) {
          return json(res, 403, { ok: false, error: 'La vinculación pertenece a otra cuenta.' })
        }
        const removed = await this.cancelPairing(pairMatch[1])
        if (!removed) return json(res, 404, { ok: false, error: 'Vinculación no encontrada.' })
        return json(res, 200, { ok: true })
      }

      if (method === 'GET' && url.pathname === '/state') {
        return json(res, 200, { ok: true, state: await this.state() })
      }

      if (method === 'POST' && url.pathname === '/sync') {
        const restart = toBoolean(url.searchParams.get('restart'), true)
        return json(res, 200, { ok: true, ...(await this.syncCode(restart)) })
      }

      if (method === 'POST' && url.pathname === '/broadcast') {
        const body = await readJson(req, 256 * 1024)
        const message = String(body?.message || '').trim()
        const announcementId = String(body?.id || `${Date.now()}`)
          .replace(/[^a-zA-Z0-9_-]/g, '')
          .slice(0, 80) || `${Date.now()}`
        const limit = Math.max(1, Math.min(3, Number(body?.limit) || 3))
        if (!message) throw new HttpError(400, 'Falta el mensaje del anuncio.')
        if (message.length > 4096) throw new HttpError(400, 'El mensaje supera 4096 caracteres.')
        const queued: Array<{ botId: string; chats: BroadcastChat[] }> = []
        const skipped: Array<{ botId: string; reason: string }> = []
        for (const [botId, bot] of this.bots) {
          if (bot.status !== 'running' && bot.status !== 'starting') {
            skipped.push({ botId, reason: `estado ${bot.status}` })
            continue
          }
          const chats = topChatsForBot(botId, limit)
          if (!chats.length) {
            skipped.push({ botId, reason: 'sin actividad' })
            continue
          }
          const file = path.join(BROADCAST_ROOT, `${botId}__${announcementId}.json`)
          await writeJsonAtomic(file, {
            version: 1,
            id: announcementId,
            botId,
            message,
            chats,
            createdAt: new Date().toISOString(),
          })
          queued.push({ botId, chats })
        }
        return json(res, 200, { ok: true, id: announcementId, queued, skipped })
      }

      if (method === 'POST' && url.pathname === '/assign') {
        const body = await readJson(req, Math.min(128 * 1024 * 1024, SESSION_MAX_BYTES * 2 + 8 * 1024 * 1024))
        const state = await this.enqueueAssign(() =>
          this.assign({
            botId: body.botId,
            name: body.name,
            env: normalizeEnv(body.env),
            record: body.record,
            session: body.session,
          })
        )
        return json(res, 200, { ok: true, state })
      }

      const sessionMatch = url.pathname.match(/^\/bots\/([a-zA-Z0-9_-]+)\/session$/)
      if (sessionMatch && method === 'GET') {
        const id = sessionMatch[1]
        const managed = this.bots.get(id)
        const record = (await this.readRecord(id)) || managed?.record || null
        if (!record) return json(res, 404, { ok: false, error: 'Registro del sub bot no encontrado.' })
        try {
          const session = await this.readSessionBundle(record.sessionId)
          return json(res, 200, { ok: true, record, session })
        } catch (error) {
          if (error instanceof HttpError) throw error
          return json(res, 404, { ok: false, error: 'La sesión del sub bot no existe en este nodo.' })
        }
      }

      const botMatch = url.pathname.match(/^\/bots\/([a-zA-Z0-9_-]+)$/)
      if (botMatch && method === 'GET') {
        const bot = this.bots.get(botMatch[1])
        if (!bot) return json(res, 404, { ok: false, error: 'Sub bot no encontrado.' })
        return json(res, 200, { ok: true, bot: this.publicBot(bot) })
      }

      if (botMatch && method === 'DELETE') {
        const id = normalizeBotId(botMatch[1])
        const record = (await this.readRecord(id)) || this.bots.get(id)?.record || null
        await this.enqueueAssign(async () => {
          await this.stopBotUnlocked(id)
          await fs.promises.rm(this.botDataFile(id), { force: true })
          if (record?.sessionId) {
            await fs.promises.rm(this.sessionDir(record.sessionId), { recursive: true, force: true })
          }
        })
        return json(res, 200, { ok: true, state: await this.state() })
      }

      const settingsMatch = url.pathname.match(/^\/bots\/([a-zA-Z0-9_-]+)\/settings$/)
      if (settingsMatch && method === 'POST') {
        const body = await readJson(req, 512 * 1024)
        const settings = body?.settings
        if (!settings || typeof settings !== 'object' || Array.isArray(settings)) {
          throw new HttpError(400, 'Ajustes inválidos.')
        }
        const id = normalizeBotId(settingsMatch[1])
        await this.writeBotSettings(id, settings as Record<string, unknown>)
        return json(res, 200, { ok: true, restarting: false, state: await this.state() })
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
        this.writeLog('warn', 'drain', {
          message: this.drain ? 'Nodo en mantenimiento.' : 'Nodo fuera de mantenimiento.',
        })
        return json(res, 200, { ok: true, drain: this.drain, state: await this.state() })
      }

      if (method === 'POST' && url.pathname === '/purge') {
        const purged = await this.enqueueAssign(async () => {
          const ids = [...this.bots.keys()]
          for (const id of ids) await this.stopBotUnlocked(id)
          this.bots.clear()
          await fs.promises.rm(DATA_ROOT, { recursive: true, force: true })
          await fs.promises.rm(SESSION_ROOT, { recursive: true, force: true })
          await fs.promises.mkdir(DATA_ROOT, { recursive: true })
          await fs.promises.mkdir(SESSION_ROOT, { recursive: true })
          return ids.length
        })
        this.writeLog('warn', 'purge', {
          message: `Purga completa: ${purged} sub bot(s), datos y sesiones eliminados.`,
        })
        return json(res, 200, { ok: true, purged, state: await this.state() })
      }

      return json(res, 404, { ok: false, error: 'Ruta no encontrada.' })
    } catch (error) {
      const status = error instanceof HttpError ? error.status : 500
      this.writeLog(status >= 500 ? 'error' : 'warn', 'http-error', {
        status,
        method: req.method,
        path: req.url,
        message: toErrorMessage(error),
      })
      return json(res, status, { ok: false, error: toErrorMessage(error) })
    }
  }

  async syncCode(restart = true): Promise<{
    changed: string[]
    restarted: number
    errors: string[]
    installError: string | null
    agentRestartRequired: boolean
    restartRequired: boolean
    output: string
    state: AgentState
  }> {
    return this.enqueueAssign(async () => {
      if (!fs.existsSync(path.join(BOT_ROOT, '.git'))) {
        throw new HttpError(409, 'El nodo no tiene un repositorio git para sincronizar.')
      }
      const before = (await runCommand('git', ['rev-parse', 'HEAD'], BOT_ROOT)).stdout.trim()
      const pull = await runCommand('git', ['pull', '--ff-only'], BOT_ROOT, 180_000)
      const after = (await runCommand('git', ['rev-parse', 'HEAD'], BOT_ROOT)).stdout.trim()
      const changed =
        before === after
          ? []
          : (await runCommand('git', ['diff', '--name-only', before, after], BOT_ROOT))
              .stdout.split(/\r?\n/)
              .map(file => file.trim())
              .filter(Boolean)
      const codeChanged = changed.some(
        file =>
          /\.(ts|js|mjs|cjs|json|sh)$/i.test(file) &&
          !/^(Sessions|database|logs|tmp)\//.test(file)
      )
      const needsInstall = changed.some(file =>
        /(^|\/)(package-lock\.json|package\.json|npm-shrinkwrap\.json)$/.test(file)
      )
      const agentRestartRequired = changed.some(
        file =>
          file === 'server/multiserver/remote-agent/agent.ts' ||
          file === 'server/multiserver/remote-agent/protocol.ts' ||
          file === 'start.sh' ||
          /(^|\/)(package-lock\.json|package\.json)$/.test(file)
      )
      const restartRequired = codeChanged || needsInstall
      if (!restartRequired) {
        return {
          changed,
          restarted: 0,
          errors: [],
          installError: null,
          agentRestartRequired,
          restartRequired,
          output: String(pull.stdout || '').trim().slice(0, 500),
          state: await this.state(),
        }
      }

      const saved = [...this.bots.values()].map(bot => ({
        input: {
          botId: bot.input.botId,
          name: bot.input.name,
          env: { ...bot.input.env },
        },
        record: bot.record,
      }))

      let installError: string | null = null
      if (needsInstall) {
        try {
          await runCommand('npm', ['install', '--no-audit', '--no-fund'], BOT_ROOT, 600_000)
        } catch (error) {
          installError = toErrorMessage(error)
        }
      }

      let restarted = 0
      const errors: string[] = []
      if (restart) {
        for (const bot of saved) {
          try {
            const record = bot.record || (await this.readRecord(bot.input.botId))
            if (this.realBotRuntime() && !record) {
              throw new Error('Falta el registro del sub bot para reiniciarlo.')
            }
            await this.stopBotUnlocked(bot.input.botId)
            await sleep(300)
            const input: AgentAssignInput = {
              botId: bot.input.botId,
              name: bot.input.name,
              env: bot.input.env,
              record: record || undefined,
            }
            await this.assign(input)
            restarted += 1
            const deadline = Date.now() + 10_000
            while (Date.now() < deadline) {
              const managed = this.bots.get(bot.input.botId)
              if (!managed || managed.status === 'running' || managed.status === 'error') break
              await sleep(250)
            }
          } catch (error) {
            errors.push(`${bot.input.botId}: ${toErrorMessage(error)}`)
          }
        }
      }

      this.writeLog('info', 'sync', {
        message: `Sync: ${changed.length} archivo(s), ${restarted}/${saved.length} sub bot(s) reiniciados uno por uno${restart ? '' : ' (reinicio omitido)'}.`,
        errors,
      })
      return {
        changed,
        restarted,
        errors,
        installError,
        agentRestartRequired,
        restartRequired,
        output: [pull.stdout, pull.stderr]
          .map(value => String(value || '').trim())
          .filter(Boolean)
          .join('\n')
          .slice(0, 500),
        state: await this.state(),
      }
    })
  }

  async assign(input: AgentAssignInput): Promise<AgentState> {
    const botId = normalizeBotId(input.botId)
    const existing = this.bots.get(botId)
    if (existing && (existing.status === 'running' || existing.status === 'starting')) {
      return this.state()
    }
    if (existing) await this.stopBotUnlocked(botId)
    if (this.drain) throw new HttpError(409, 'El servidor está en mantenimiento.')
    if (this.bots.size >= this.options.maxBots) {
      throw new HttpError(409, 'El servidor alcanzó el máximo de sub bots.')
    }

    const record = input.record ? normalizeAgentRecord(input.record) : null
    if (input.record && !record) throw new HttpError(400, 'El registro del sub bot no es válido.')
    if (record && record.botId !== botId) {
      throw new HttpError(400, 'El registro no corresponde al sub bot asignado.')
    }
    if (record && !record.enabled) {
      throw new HttpError(409, 'El sub bot está deshabilitado.')
    }
    const session = input.session
      ? normalizeSessionBundle(input.session, record?.sessionId, SESSION_MAX_FILES)
      : null
    if (input.session && !session) throw new HttpError(400, 'La sesión del sub bot no es válida.')
    if (session && !session.files.some(file => file.path === 'creds.json')) {
      throw new HttpError(400, 'La sesión del sub bot no contiene creds.json.')
    }
    if (this.realBotRuntime()) {
      if (!record) throw new HttpError(409, 'Falta el registro del sub bot para ejecutarlo en este nodo.')
      const hasSession = fs.existsSync(path.join(this.sessionDir(record.sessionId), 'creds.json'))
      if (!session?.files.length && !hasSession) {
        throw new HttpError(409, 'Falta la sesión de WhatsApp del sub bot para ejecutarlo en este nodo.')
      }
      if (session?.files.length) await this.writeSessionBundle(session)
      await this.writeRecord(record)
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
        name: String(input.name || record?.name || input.botId).slice(0, 80),
        env: normalizeEnv(input.env),
      },
      record,
      sessionId: record?.sessionId || session?.sessionId || null,
      child: null,
      status: 'starting',
      pid: null,
      startedAt: null,
      stoppedAt: null,
      restarts: 0,
      exitCode: null,
      lastError: null,
      lastOutput: null,
      intentionalStop: false,
      restartTimer: null,
    }
    this.bots.set(botId, bot)
    this.spawnBot(bot)
    return this.state()
  }

  private spawnBot(bot: ManagedBot) {
    const botId = bot.input.botId
    this.ensureBaileysPatch()
    const worker = this.workerFor(botId)
    const env = {
      ...this.workerEnv(botId),
      ...bot.input.env,
      MULTISERVER_NODE_ID: this.nodeId,
      MULTISERVER_NODE_NAME: this.nodeName,
      MULTISERVER_BOT_ID: botId,
      MULTISERVER_BOT_NAME: bot.input.name || botId,
    }
    const stdio: ['ignore', 'pipe', 'pipe'] = ['ignore', 'pipe', 'pipe']
    let child: ChildProcess

    try {
      if (worker.command) {
        child = spawn(worker.command, {
          cwd: worker.cwd,
          env,
          shell: true,
          stdio,
          windowsHide: true,
        })
      } else {
        const nativeTypescript = ['strip', 'transform'].includes(
          String((process.features as any)?.typescript || '')
        )
        const args = nativeTypescript
          ? ['--experimental-strip-types', String(worker.workerPath)]
          : ['--import', 'tsx', String(worker.workerPath)]
        child = spawn(process.execPath, args, {
          cwd: worker.cwd,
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
    this.writeLog('info', 'bot-start', {
      botId,
      pid: bot.pid,
      message: `Worker iniciado en ${this.nodeName}.`,
    })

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
      if (!line || IGNORED_BOT_LOG.some(pattern => pattern.test(line))) continue
      const now = Date.now()
      const previous = this.lastLog.get(botId)
      if (previous && previous.line === line && now - previous.at < 30_000) continue
      this.lastLog.set(botId, { line, at: now })
      const managed = this.bots.get(botId)
      if (managed) managed.lastOutput = line.slice(0, 500)
      console.log(`[subbot:${botId}] ${line}`)
      if (
        /error|failed|invalid|exception|conflict|logged out|connection closed|stream errored|401|403|440|rate.?limit/i.test(
          line
        )
      ) {
        this.writeLog('warn', 'bot-output', { botId, message: line }, false)
      }
    }
  }

  private handleExit(bot: ManagedBot, code: number | null, signal: NodeJS.Signals | null) {
    bot.child = null
    bot.pid = null
    bot.exitCode = code
    bot.stoppedAt = new Date().toISOString()
    if (bot.intentionalStop || this.stopping) {
      bot.status = 'stopped'
      this.writeLog('info', 'bot-stopped', {
        botId: bot.input.botId,
        code,
        signal,
        message: 'Worker detenido de forma intencional.',
      })
      return
    }
    if (code === SUBBOT_FATAL_EXIT_CODE) {
      bot.status = 'error'
      bot.lastError = 'WhatsApp deshabilitó el sub bot y requiere volver a vincularlo.'
      this.writeLog('error', 'bot-fatal', {
        botId: bot.input.botId,
        code,
        signal,
        message: bot.lastError,
      })
      return
    }
    if (bot.restarts >= 3) {
      bot.status = 'error'
      const detail = bot.lastOutput ? `: ${bot.lastOutput}` : ''
      bot.lastError = `El proceso terminó (${code ?? signal ?? 'sin código'})${detail}`.slice(0, 500)
      this.writeLog('error', 'bot-exit', {
        botId: bot.input.botId,
        code,
        signal,
        restarts: bot.restarts,
        message: bot.lastError,
      })
      return
    }
    bot.restarts += 1
    bot.status = 'starting'
    bot.lastError = `Reiniciando tras salida (${code ?? signal ?? 'sin código'}).`
    this.writeLog('warn', 'bot-restart', {
      botId: bot.input.botId,
      code,
      signal,
      restarts: bot.restarts,
      message: bot.lastError,
    })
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
    return this.enqueueAssign(() => this.stopBotUnlocked(botId))
  }

  private async stopBotUnlocked(botId: string): Promise<boolean> {
    const id = normalizeBotId(botId)
    const bot = this.bots.get(id)
    if (!bot) return false
    bot.intentionalStop = true
    if (bot.restartTimer) clearTimeout(bot.restartTimer)
    bot.restartTimer = null
    if (!bot.child) {
      this.bots.delete(id)
      this.writeLog('info', 'bot-stop', { botId: id, message: 'Sub bot detenido (sin proceso).' })
      return true
    }
    bot.status = 'stopping'
    await this.waitForExit(bot, 6_000)
    bot.stoppedAt = new Date().toISOString()
    this.bots.delete(id)
    this.writeLog('info', 'bot-stop', { botId: id, message: 'Sub bot detenido.' })
    return true
  }

  async restartBot(botId: string): Promise<boolean> {
    const id = normalizeBotId(botId)
    return this.enqueueAssign(async () => {
      const bot = this.bots.get(id)
      if (!bot) throw new HttpError(404, 'Sub bot no encontrado.')
      const record = bot.record || (await this.readRecord(id))
      const input: AgentAssignInput = {
        botId: id,
        name: bot.input.name,
        env: bot.input.env,
        record: record || undefined,
      }
      if (record && !record.enabled) {
        throw new HttpError(409, 'El sub bot está deshabilitado.')
      }
      if (this.realBotRuntime()) {
        if (!record) throw new HttpError(409, 'Falta el registro del sub bot para reiniciarlo.')
        if (!fs.existsSync(path.join(this.sessionDir(record.sessionId), 'creds.json'))) {
          throw new HttpError(404, 'La sesión del sub bot no existe en este nodo.')
        }
      }
      await this.stopBotUnlocked(id)
      await this.assign(input)
      return true
    })
  }
}

process.on('unhandledRejection', error => {
  console.error(`[multiserver] unhandledRejection: ${toErrorMessage(error)}`)
})

process.on('uncaughtException', error => {
  console.error(`[multiserver] uncaughtException: ${toErrorMessage(error)}`)
})

async function main() {
  const options = parseArgs(process.argv.slice(2))
  const agent = new MultiServerAgent(options)
  try {
    const address = await agent.start()
    console.log(`[multiserver] ${address.name} (${address.nodeId}) escuchando en ${address.host}:${address.port}`)
    console.log(`[multiserver] token: ${address.token}`)
    console.log(
      `[multiserver] worker: ${
        options.workerCommand ||
        (fs.existsSync(path.join(BOT_ROOT, 'core', 'subbots', 'manager.ts'))
          ? 'subbot real'
          : 'simulado')
      }`
    )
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
