import fs from 'node:fs'
import path from 'node:path'

export type MultiServerLogLevel = 'info' | 'warn' | 'error'

export type MultiServerLogFields = {
  scope: string
  event?: string
  message?: string
  nodeId?: string
  nodeName?: string
  botId?: string
  data?: Record<string, unknown>
  error?: unknown
}

const LOG_DIR = path.resolve(process.env.MULTISERVER_LOG_DIR || path.join('database', 'logs'))

function stamp(): string {
  return new Date().toISOString()
}

function serializeError(error: unknown): Record<string, unknown> | undefined {
  if (!error) return undefined
  if (error instanceof Error) {
    return { name: error.name, message: error.message, stack: error.stack }
  }
  return { message: String(error) }
}

function clean(value: unknown): string {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, 500)
}

export function logEvent(level: MultiServerLogLevel, fields: MultiServerLogFields): void {
  const prefix = process.env.MULTISERVER_LOG_PREFIX || 'multiserver'
  const entry = {
    at: stamp(),
    level,
    scope: fields.scope,
    event: fields.event,
    nodeId: fields.nodeId,
    nodeName: fields.nodeName,
    botId: fields.botId,
    message: fields.message ? clean(fields.message) : undefined,
    data: fields.data,
    error: serializeError(fields.error),
  }
  try {
    fs.mkdirSync(LOG_DIR, { recursive: true })
    const day = entry.at.slice(0, 10)
    fs.appendFileSync(path.join(LOG_DIR, `${prefix}-${day}.log`), `${JSON.stringify(entry)}\n`, 'utf8')
  } catch {
  }
  const line = [entry.scope, entry.nodeName || entry.nodeId, entry.botId, entry.event, entry.message]
    .filter(Boolean)
    .join(' · ')
  if (level === 'error') console.error(`[multiserver:error] ${line}`)
  else if (level === 'warn') console.warn(`[multiserver:warn] ${line}`)
  else console.log(`[multiserver] ${line}`)
}
