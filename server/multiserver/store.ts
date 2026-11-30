import fs from 'node:fs'
import path from 'node:path'
import {
  MULTISERVER_VERSION,
  normalizeBotId,
  normalizeEnv,
  normalizeHost,
  normalizeNodeName,
  normalizePort,
  normalizeToken,
  randomNodeId,
  randomToken,
  type AgentIdentity,
  type Assignment,
  type NodeConfig,
} from './protocol.ts'

type ControllerStoreData = {
  version: number
  nodes: NodeConfig[]
  assignments: Assignment[]
}

const CONTROLLER_STORE = path.resolve(
  process.env.MULTISERVER_STORE || path.join('database', 'multiserver.json')
)
const AGENT_STORE = path.resolve(
  process.env.MULTISERVER_AGENT_STORE || path.join('database', 'multiserver-agent.json')
)

function ensureDir(file: string) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
}

function writeJson(file: string, value: unknown) {
  ensureDir(file)
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
  fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
  fs.renameSync(tmp, file)
  try {
    fs.chmodSync(file, 0o600)
  } catch {
  }
}

function readJson<T>(file: string): T | null {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as T
  } catch {
    return null
  }
}

function normalizeNode(input: NodeConfig): NodeConfig {
  const now = new Date().toISOString()
  return {
    id: String(input.id || randomNodeId()).slice(0, 80),
    name: normalizeNodeName(input.name, 'Servidor'),
    host: normalizeHost(input.host),
    port: normalizePort(input.port),
    token: normalizeToken(input.token),
    secure: Boolean(input.secure),
    enabled: input.enabled !== false,
    maxBots: Number.isFinite(Number(input.maxBots)) ? Math.max(1, Number(input.maxBots)) : 10,
    reserveMemMb: Number.isFinite(Number(input.reserveMemMb))
      ? Math.max(64, Number(input.reserveMemMb))
      : 512,
    maxLoadPerCore: Number.isFinite(Number(input.maxLoadPerCore))
      ? Math.max(0.1, Number(input.maxLoadPerCore))
      : 1.2,
    createdAt: String(input.createdAt || now),
    updatedAt: String(input.updatedAt || now),
  }
}

function normalizeAssignment(input: Assignment): Assignment {
  const now = new Date().toISOString()
  return {
    botId: normalizeBotId(input.botId),
    nodeId: String(input.nodeId || '').slice(0, 80),
    name: String(input.name || input.botId).slice(0, 80),
    env: normalizeEnv(input.env),
    status: input.status || 'assigned',
    createdAt: String(input.createdAt || now),
    updatedAt: String(input.updatedAt || now),
    movedAt: input.movedAt ? String(input.movedAt) : null,
    lastError: input.lastError ? String(input.lastError).slice(0, 500) : null,
  }
}

export class MultiServerStore {
  private data: ControllerStoreData = {
    version: 1,
    nodes: [],
    assignments: [],
  }

  private loaded = false

  load(): ControllerStoreData {
    if (this.loaded) return this.data
    const raw = readJson<ControllerStoreData>(CONTROLLER_STORE)
    if (raw && Array.isArray(raw.nodes) && Array.isArray(raw.assignments)) {
      this.data = {
        version: 1,
        nodes: raw.nodes.map(normalizeNode),
        assignments: raw.assignments.map(normalizeAssignment),
      }
    }
    this.loaded = true
    return this.data
  }

  save() {
    writeJson(CONTROLLER_STORE, this.load())
  }

  get file(): string {
    return CONTROLLER_STORE
  }

  nodes(): NodeConfig[] {
    return this.load().nodes.slice()
  }

  assignments(): Assignment[] {
    return this.load().assignments.slice()
  }

  getNode(id: string): NodeConfig | null {
    return this.load().nodes.find(node => node.id === id) || null
  }

  getNodeByName(name: string): NodeConfig | null {
    const normalized = String(name || '').trim().toLowerCase()
    return this.load().nodes.find(node => node.name.toLowerCase() === normalized) || null
  }

  getAssignment(botId: string): Assignment | null {
    const id = String(botId || '').trim()
    return this.load().assignments.find(item => item.botId === id) || null
  }

  saveNode(node: NodeConfig) {
    const data = this.load()
    const next = normalizeNode(node)
    const index = data.nodes.findIndex(item => item.id === next.id)
    if (index >= 0) data.nodes[index] = next
    else data.nodes.push(next)
    this.save()
    return next
  }

  updateNode(id: string, update: Partial<NodeConfig>): NodeConfig | null {
    const data = this.load()
    const index = data.nodes.findIndex(item => item.id === id)
    if (index < 0) return null
    data.nodes[index] = normalizeNode({
      ...data.nodes[index],
      ...update,
      id,
      updatedAt: new Date().toISOString(),
    })
    this.save()
    return data.nodes[index]
  }

  removeNode(id: string): boolean {
    const data = this.load()
    const beforeNodes = data.nodes.length
    const beforeAssignments = data.assignments.length
    data.nodes = data.nodes.filter(node => node.id !== id)
    data.assignments = data.assignments.filter(item => item.nodeId !== id)
    const changed = data.nodes.length !== beforeNodes || data.assignments.length !== beforeAssignments
    if (changed) this.save()
    return changed
  }

  saveAssignment(assignment: Assignment) {
    const data = this.load()
    const next = normalizeAssignment(assignment)
    const index = data.assignments.findIndex(item => item.botId === next.botId)
    if (index >= 0) data.assignments[index] = next
    else data.assignments.push(next)
    this.save()
    return next
  }

  removeAssignment(botId: string): boolean {
    const data = this.load()
    const before = data.assignments.length
    data.assignments = data.assignments.filter(item => item.botId !== botId)
    if (data.assignments.length !== before) this.save()
    return data.assignments.length !== before
  }

  findAssignmentByNode(nodeId: string): Assignment[] {
    return this.load().assignments.filter(item => item.nodeId === nodeId)
  }
}

export class AgentIdentityStore {
  load(): AgentIdentity | null {
    const raw = readJson<AgentIdentity>(AGENT_STORE)
    if (!raw?.nodeId || !raw?.token) return null
    return {
      nodeId: String(raw.nodeId).slice(0, 80),
      name: String(raw.name || raw.nodeId).slice(0, 60),
      token: String(raw.token),
      createdAt: String(raw.createdAt || new Date().toISOString()),
    }
  }

  save(identity: AgentIdentity): AgentIdentity {
    writeJson(AGENT_STORE, {
      version: MULTISERVER_VERSION,
      ...identity,
    })
    return identity
  }

  loadOrCreate(input: { name?: string; token?: string; nodeId?: string }): AgentIdentity {
    const existing = this.load()
    const identity: AgentIdentity = {
      nodeId: String(input.nodeId || existing?.nodeId || randomNodeId()).slice(0, 80),
      name: String(input.name || existing?.name || 'Nodo sin nombre').slice(0, 60),
      token: normalizeToken(input.token || existing?.token || randomToken(32)),
      createdAt: existing?.createdAt || new Date().toISOString(),
    }
    return this.save(identity)
  }

  get file(): string {
    return AGENT_STORE
  }
}

export const multiServerStore = new MultiServerStore()
export const agentIdentityStore = new AgentIdentityStore()
