import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { initDB } from '../../../core/system/database.ts'
import { reloadCommands } from '../../../core/system/commandLoader.ts'
import { resolveBaileysVersion } from '../../../core/baileys.ts'
import { SUBBOT_SHARED_ENV_KEYS } from '../../../core/subbots/sharedEnv.ts'
import { SUBBOT_FATAL_EXIT_CODE } from './protocol.ts'

const botRoot = path.resolve(process.env.MULTISERVER_BOT_ROOT || process.cwd())
const botId = String(process.env.MULTISERVER_BOT_ID || '').trim()
const managerPath = path.join(botRoot, 'core', 'subbots', 'manager.ts')
const BROADCAST_DIR = path.resolve(
  botRoot,
  process.env.MULTISERVER_BROADCAST_DIR || path.join('database', 'multiserver-broadcasts')
)
const SEND_DELAY_MS = Math.max(500, Number(process.env.MULTISERVER_BROADCAST_DELAY_MS) || 1500)
const MAX_ATTEMPTS = Math.max(3, Number(process.env.MULTISERVER_BROADCAST_ATTEMPTS) || 20)

process.env.MULTISERVER_BOT_ROOT = botRoot
process.env.SUBBOT_SUPERVISOR_ENABLED = '0'
if (!process.env.SUBBOT_SESSION_DIR) {
  process.env.SUBBOT_SESSION_DIR = path.join(botRoot, 'Sessions', 'SubBots')
}
if (!process.env.SUBBOT_DATA_FILE) {
  process.env.SUBBOT_DATA_FILE = path.join(
    botRoot,
    'database',
    'multiserver-bots',
    `${botId || 'unknown'}.json`
  )
}
process.chdir(botRoot)

const { subBotManager } = await import(pathToFileURL(managerPath).href)

let healthTimer: NodeJS.Timeout | null = null
let parentTimer: NodeJS.Timeout | null = null
let broadcastTimer: NodeJS.Timeout | null = null
let lastHealth = ''

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) => setTimeout(() => reject(new Error('timeout')), ms)),
  ])
}

async function probeNetwork() {
  try {
    const version = await withTimeout(resolveBaileysVersion(), 10_000)
    const parsed = Array.isArray(version) ? version.join('.') : 'unknown'
    console.log(`[subbot-worker] error=none wa-version=${parsed}`)
  } catch (error: any) {
    console.error(`[subbot-worker] error=wa-version-fetch ${error?.message || error}`)
  }
  try {
    const res = await fetch('https://web.whatsapp.com', {
      signal: AbortSignal.timeout(8_000),
    })
    console.log(`[subbot-worker] error=none wa-web-status=${res.status}`)
  } catch (error: any) {
    console.error(`[subbot-worker] error=wa-web-probe ${error?.message || error}`)
  }
  try {
    const res = await fetch('https://api.ipify.org', { signal: AbortSignal.timeout(8_000) })
    console.log(`[subbot-worker] error=none egress-ip=${(await res.text()).trim()}`)
  } catch (error: any) {
    console.error(`[subbot-worker] error=egress-ip ${error?.message || error}`)
  }
}

const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))

async function writeJson(file: string, value: unknown) {
  const temporary = `${file}.${process.pid}.tmp`
  await fs.promises.writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
  await fs.promises.rename(temporary, file)
}

async function processBroadcastFile(file: string) {
  const queue = JSON.parse(await fs.promises.readFile(file, 'utf8'))
  if (String(queue?.botId || '') !== botId || !Array.isArray(queue?.chats)) return
  const progressFile = `${file}.progress`
  let progress: any = { sent: [], failed: {}, attempts: {} }
  try {
    progress = JSON.parse(await fs.promises.readFile(progressFile, 'utf8'))
  } catch {}
  progress.sent = Array.isArray(progress.sent) ? progress.sent : []
  progress.failed = progress.failed && typeof progress.failed === 'object' ? progress.failed : {}
  progress.attempts =
    progress.attempts && typeof progress.attempts === 'object' ? progress.attempts : {}
  const pending = queue.chats.filter(
    (chat: any) => !progress.sent.includes(chat.id) && !progress.failed[chat.id]
  )

  for (const chat of pending) {
    try {
      await subBotManager.sendText(botId, chat.id, queue.message)
      progress.sent.push(chat.id)
      console.log(`[broadcast:${botId}] enviado a ${chat.id} (${queue.id})`)
    } catch (error: any) {
      const attempts = Number(progress.attempts[chat.id] || 0) + 1
      progress.attempts[chat.id] = attempts
      progress.lastError = String(error?.message || error)
      if (attempts >= MAX_ATTEMPTS) {
        progress.failed[chat.id] = progress.lastError
        console.log(`[broadcast:${botId}] falló ${chat.id}: ${progress.lastError}`)
      }
    }
    await writeJson(progressFile, progress)
    if (pending.indexOf(chat) < pending.length - 1) await wait(SEND_DELAY_MS)
  }

  const finished = queue.chats.every(
    (chat: any) => progress.sent.includes(chat.id) || progress.failed[chat.id]
  )
  if (finished) {
    await writeJson(`${file}.done.json`, {
      version: 1,
      id: queue.id,
      botId,
      message: queue.message,
      chats: queue.chats,
      sent: progress.sent,
      failed: progress.failed,
      finishedAt: new Date().toISOString(),
    })
    await fs.promises.rm(file, { force: true })
    await fs.promises.rm(progressFile, { force: true })
  }
}

async function pollBroadcasts() {
  try {
    const entries = await fs.promises.readdir(BROADCAST_DIR, { withFileTypes: true })
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.startsWith(`${botId}__`)) continue
      if (!entry.name.endsWith('.json') || entry.name.endsWith('.done.json')) continue
      try {
        await processBroadcastFile(path.join(BROADCAST_DIR, entry.name))
      } catch (error: any) {
        console.log(`[broadcast:${botId}] ${error?.message || error}`)
      }
    }
  } catch {}
}

async function main() {
  if (!botId) throw new Error('Falta MULTISERVER_BOT_ID.')
  await probeNetwork()
  initDB()
  const total = await reloadCommands()
  console.log(`[subbot-worker] error=none commands=${total}`)
  const sharedConfig = SUBBOT_SHARED_ENV_KEYS.filter(key => Boolean(String(process.env[key] || '').length))
  console.log(`[subbot-worker] error=none shared-config=${sharedConfig.join(',') || 'none'}`)
  await subBotManager.init()
  const bot = await subBotManager.startBot(botId)
  if (!bot) throw new Error('No se pudo iniciar el sub bot.')
  console.log(`[subbot-worker] ${bot.name} (${bot.botId}) iniciado en ${botRoot}.`)
  broadcastTimer = setInterval(() => void pollBroadcasts(), 5_000)
  broadcastTimer.unref?.()
  void pollBroadcasts()
  healthTimer = setInterval(() => {
    void subBotManager
      .snapshot()
      .then(snapshot => {
        const current = snapshot.bots.find(item => item.botId === botId)
        const health = `${current?.status || 'missing'}|${current?.connected ? 1 : 0}|${current?.lastError || ''}`
        if (health !== lastHealth) {
          lastHealth = health
          console.log(
            `[subbot-worker] error=none status=${current?.status || 'missing'} connected=${Boolean(current?.connected)} lastError=${current?.lastError || 'none'}`
          )
        }
        if (!current || !current.enabled || current.status === 'error') {
          console.error(
            `[subbot-worker] error: ${botId} dejó de estar activo (status=${current?.status || 'missing'}, enabled=${current?.enabled ?? false}); cerrando worker.`
          )
          return shutdown(SUBBOT_FATAL_EXIT_CODE)
        }
      })
      .catch(() => undefined)
  }, 5_000)
  healthTimer.unref?.()

  const parentPid = process.ppid
  parentTimer = setInterval(() => {
    if (process.ppid !== parentPid || process.ppid <= 1) void shutdown(1)
  }, 5_000)
  parentTimer.unref?.()
}

let stopping = false
const keepAlive = setInterval(() => undefined, 60_000)

const shutdown = async (code = 0) => {
  if (stopping) return
  stopping = true
  clearInterval(keepAlive)
  if (healthTimer) clearInterval(healthTimer)
  healthTimer = null
  if (broadcastTimer) clearInterval(broadcastTimer)
  broadcastTimer = null
  if (parentTimer) clearInterval(parentTimer)
  parentTimer = null
  await subBotManager.shutdown().catch(() => undefined)
  process.exit(code)
}

process.once('SIGINT', () => void shutdown())
process.once('SIGTERM', () => void shutdown())

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href
if (isMain) {
  main().catch(error => {
    console.error(`[subbot-worker] error: ${(error as any)?.message || error}`)
    clearInterval(keepAlive)
    process.exit(1)
  })
}
