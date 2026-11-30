import path from 'node:path'
import { pathToFileURL } from 'node:url'

const botRoot = path.resolve(process.env.MULTISERVER_BOT_ROOT || process.cwd())
const managerPath = path.join(botRoot, 'core', 'subbots', 'manager.ts')
const { subBotManager } = await import(pathToFileURL(managerPath).href)

const botId = String(process.env.MULTISERVER_BOT_ID || '').trim()

async function main() {
  if (!botId) throw new Error('Falta MULTISERVER_BOT_ID.')
  await subBotManager.init()
  const bot = await subBotManager.startBot(botId)
  if (!bot) throw new Error('No se pudo iniciar el sub bot.')
  console.log(`[subbot-worker] ${bot.name} (${bot.botId}) iniciado.`)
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
