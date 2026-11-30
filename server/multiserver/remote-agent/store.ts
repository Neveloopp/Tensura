import fs from 'node:fs'
import path from 'node:path'
import {
  MULTISERVER_VERSION,
  normalizeToken,
  randomNodeId,
  randomToken,
  type AgentIdentity,
} from './protocol.ts'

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

export const agentIdentityStore = new AgentIdentityStore()
