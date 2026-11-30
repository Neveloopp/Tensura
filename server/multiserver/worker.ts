const botId = String(process.env.MULTISERVER_BOT_ID || '').trim()
const botName = String(process.env.MULTISERVER_BOT_NAME || botId || 'worker').trim()
const nodeName = String(process.env.MULTISERVER_NODE_NAME || process.env.MULTISERVER_NODE_ID || 'nodo').trim()

if (!botId) {
  console.error('[worker] falta MULTISERVER_BOT_ID.')
  process.exit(1)
}

let stopping = false
let ticks = 0

console.log(`[worker] ${botName} (${botId}) iniciado en ${nodeName}.`)

const timer = setInterval(() => {
  ticks += 1
  if (ticks % 12 === 0) {
    console.log(`[worker] ${botId} activo, pid ${process.pid}.`)
  }
}, 5_000)

const shutdown = () => {
  if (stopping) return
  stopping = true
  clearInterval(timer)
  console.log(`[worker] ${botId} detenido.`)
  process.exit(0)
}

process.once('SIGINT', shutdown)
process.once('SIGTERM', shutdown)
