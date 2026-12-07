import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { subBotManager } from '../../core/subbots/manager.ts'

const botId = String(process.env.MULTISERVER_BOT_ID || '').trim()
const BROADCAST_DIR = path.resolve(
  process.env.MULTISERVER_BROADCAST_DIR || path.join('database', 'multiserver-broadcasts')
)
const SEND_DELAY_MS = Math.max(500, Number(process.env.MULTISERVER_BROADCAST_DELAY_MS) || 1500)
const MAX_ATTEMPTS = Math.max(3, Number(process.env.MULTISERVER_BROADCAST_ATTEMPTS) || 20)

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

async function writeJson(file: string, value: unknown) {
  const temporary = `${file}.${process.pid}.tmp`
  await fs.promises.writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
  await fs.promises.rename(temporary, file)
}

async function processFile(file: string) {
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
    const result = {
      version: 1,
      id: queue.id,
      botId,
      message: queue.message,
      chats: queue.chats,
      sent: progress.sent,
      failed: progress.failed,
      finishedAt: new Date().toISOString(),
    }
    await writeJson(`${file}.done.json`, result)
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
        await processFile(path.join(BROADCAST_DIR, entry.name))
      } catch (error: any) {
        console.log(`[broadcast:${botId}] ${error?.message || error}`)
      }
    }
  } catch {}
}

async function main() {
  if (!botId) throw new Error('Falta MULTISERVER_BOT_ID.')
  await subBotManager.init()
  const bot = await subBotManager.startBot(botId)
  if (!bot) throw new Error('No se pudo iniciar el sub bot.')
  console.log(`[subbot-worker] ${bot.name} (${bot.botId}) iniciado.`)
  const broadcastTimer = setInterval(() => void pollBroadcasts(), 5_000)
  broadcastTimer.unref?.()
  void pollBroadcasts()
}

let stopping = false
const keepAlive = setInterval(() => undefined, 60_000)

const shutdown = async () => {
  if (stopping) return
  stopping = true
  clearInterval(keepAlive)
  await subBotManager.shutdown().catch(() => undefined)
  process.exit(0)
}

process.once('SIGINT', () => void shutdown())
process.once('SIGTERM', () => void shutdown())

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href
if (isMain) {
  main().catch(error => {
    console.error(`[subbot-worker] ${(error as any)?.message || error}`)
    clearInterval(keepAlive)
    process.exit(1)
  })
}
