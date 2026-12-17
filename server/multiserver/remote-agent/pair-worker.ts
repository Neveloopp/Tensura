import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const botRoot = path.resolve(process.env.MULTISERVER_BOT_ROOT || process.cwd())
const pairId = String(process.env.MULTISERVER_PAIR_ID || '').trim()
const stateFile = path.resolve(
  process.env.MULTISERVER_PAIR_STATE ||
    path.join(botRoot, 'database', 'multiserver-pairs', `${pairId || 'unknown'}.json`)
)
const storeFile = path.resolve(
  process.env.MULTISERVER_PAIR_STORE ||
    path.join(botRoot, 'database', 'multiserver-pairs', `${pairId || 'unknown'}.store.json`)
)
const method = process.env.MULTISERVER_PAIR_METHOD === 'code' ? 'code' : 'qr'
const phone = String(process.env.MULTISERVER_PAIR_PHONE || '').replace(/\D/g, '')
const managerPhone = String(process.env.MULTISERVER_PAIR_MANAGER || '').replace(/\D/g, '')
const ownerAccountId = String(process.env.MULTISERVER_PAIR_OWNER || '').trim()

if (!pairId) throw new Error('Falta MULTISERVER_PAIR_ID.')
if (!ownerAccountId) throw new Error('Falta la cuenta que solicita la vinculación.')

process.env.MULTISERVER_BOT_ROOT = botRoot
process.env.SUBBOT_SUPERVISOR_ENABLED = '0'
process.env.SUBBOT_DATA_FILE = storeFile
if (!process.env.SUBBOT_SESSION_DIR) {
  process.env.SUBBOT_SESSION_DIR = path.join(botRoot, 'Sessions', 'SubBots')
}
process.chdir(botRoot)

const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))

function safeError(error: unknown): string {
  const text = String((error as any)?.message || error || 'error')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\+?\d(?:[\d\s-]{5,})\d/g, '[num]')
    .replace(/\b[A-Z0-9]{8}\b/g, '[code]')
  return text.slice(0, 180) || 'error'
}

async function writeState(value: Record<string, unknown>) {
  await fs.promises.mkdir(path.dirname(stateFile), { recursive: true })
  const temporary = `${stateFile}.${process.pid}.tmp`
  await fs.promises.writeFile(
    temporary,
    `${JSON.stringify({ version: 1, pairId, ownerAccountId, ...value }, null, 2)}\n`,
    { encoding: 'utf8', mode: 0o600 }
  )
  await fs.promises.rename(temporary, stateFile)
  await fs.promises.chmod(stateFile, 0o600).catch(() => undefined)
}

const managerPath = path.join(botRoot, 'core', 'subbots', 'manager.ts')
const storePath = path.join(botRoot, 'core', 'subbots', 'store.ts')
const { subBotManager } = await import(pathToFileURL(managerPath).href)
const { subBotStore } = await import(pathToFileURL(storePath).href)

let sessionId = ''
let finished = false
let stopping = false

subBotManager.setPairedHook(async (botId: string) => {
  try {
    const record = await subBotStore.get(botId)
    await writeState({
      sessionId,
      method,
      status: 'completed',
      botId,
      qr: '',
      code: '',
      error: '',
      record,
      completedAt: new Date().toISOString(),
    })
    console.log('[pair-worker] stage=hook-completed')
    finished = true
    setTimeout(() => process.exit(0), 250)
  } catch (error: any) {
    console.error(`[pair-worker] stage=hook-error error=${safeError(error)}`)
    await writeState({
      sessionId,
      method,
      status: 'error',
      botId,
      qr: '',
      code: '',
      error: String(error?.message || error),
    }).catch(() => undefined)
    finished = true
    setTimeout(() => process.exit(1), 250)
  }
})

async function shutdown(code = 0) {
  if (stopping) return
  stopping = true
  console.log('[pair-worker] stage=shutdown')
  if (!finished && sessionId) {
    await subBotManager.cancelPairing(sessionId, ownerAccountId).catch(() => undefined)
  }
  await subBotManager.shutdown().catch(() => undefined)
  process.exit(code)
}

process.once('SIGINT', () => void shutdown(0))
process.once('SIGTERM', () => void shutdown(0))

async function main() {
  await subBotManager.init()
  const created = await subBotManager.createPairing({
    method,
    phone,
    managerPhone,
    ownerAccountId,
  })
  sessionId = created.sessionId
  await writeState({ ...created, sessionId, createdAt: new Date().toISOString() })
  console.log('[pair-worker] stage=created')

  const deadline = Date.now() + 12 * 60_000
  let lastViewLog = ''
  while (!finished && !stopping && Date.now() < deadline) {
    await wait(750)
    if (finished || stopping) break
    const view = await subBotManager.getPairing(sessionId, ownerAccountId).catch(() => null)
    if (!view) continue
    const viewLog = `${view.status}|${view.code ? 'code' : ''}|${view.qr ? 'qr' : ''}|${view.error || ''}`
    if (viewLog !== lastViewLog) {
      lastViewLog = viewLog
      console.log(
        `[pair-worker] stage=state status=${view.status} hasCode=${Boolean(view.code)} hasQr=${Boolean(view.qr)}${view.error ? ` error=${safeError(view.error)}` : ''}`
      )
    }
    const record =
      view.status === 'completed' && view.botId
        ? await subBotStore.get(view.botId).catch(() => null)
        : null
    await writeState({ ...view, sessionId, record })
    if (view.status === 'completed') {
      finished = true
      setTimeout(() => process.exit(0), 250)
      return
    }
    if (view.status === 'error') {
      finished = true
      setTimeout(() => process.exit(1), 250)
      return
    }
  }

  if (!finished) {
    console.log('[pair-worker] stage=timeout')
    await writeState({
      sessionId,
      method,
      status: 'error',
      botId: '',
      qr: '',
      code: '',
      error: 'La vinculación venció. Genera un QR o código nuevo.',
    }).catch(() => undefined)
    await subBotManager.cancelPairing(sessionId, ownerAccountId).catch(() => undefined)
    process.exit(1)
  }
}

async function fail(error: unknown) {
  console.error(`[pair-worker] stage=failed error=${safeError(error)}`)
  await writeState({
    sessionId,
    method,
    status: 'error',
    botId: '',
    qr: '',
    code: '',
    error: String((error as any)?.message || error),
  }).catch(() => undefined)
  if (sessionId) await subBotManager.cancelPairing(sessionId, ownerAccountId).catch(() => undefined)
  process.exit(1)
}

main().catch(error => fail(error))
