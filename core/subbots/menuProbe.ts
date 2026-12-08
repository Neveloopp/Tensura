import { logEvent } from '../../server/multiserver/logger.ts'
import type { SubBotManager, SubBotView } from './manager.ts'

const DEFAULT_INTERVAL_MS = 10 * 60_000
const MIN_INTERVAL_MS = 60_000
const MAX_INTERVAL_MS = 24 * 60 * 60_000
const DEFAULT_MAX_BOTS = 20
const FIRST_DELAY_MS = 20_000
const MIN_SEND_GAP_MS = 2_000
const MAX_SEND_GAP_MS = 6_000

type ProbeSocket = {
  user?: { id?: string }
  sendMessage: (jid: string, content: { text: string }) => Promise<unknown>
}

type ManagerLike = Pick<SubBotManager, 'snapshot'>

function enabled(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value === '') return fallback
  return /^(1|true|yes|on)$/i.test(value)
}

function numberFromEnv(value: string | undefined, fallback: number, min: number, max: number): number {
  const parsed = Number(value)
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback
  return Math.max(min, Math.min(max, Math.trunc(parsed)))
}

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

function probeDelay() {
  return MIN_SEND_GAP_MS + Math.floor(Math.random() * (MAX_SEND_GAP_MS - MIN_SEND_GAP_MS))
}

function probeTargets(bots: SubBotView[], maxBots: number): SubBotView[] {
  return bots
    .filter(bot => bot.enabled)
    .filter(bot => /^\d{6,24}$/.test(String(bot.botId || '').replace(/\D/g, '')))
    .slice(0, maxBots)
}

export async function probeSubBotsOnce(
  manager: ManagerLike,
  sock: ProbeSocket,
  maxBots = DEFAULT_MAX_BOTS
): Promise<{ total: number; sent: number; failed: number }> {
  const snapshot = await manager.snapshot()
  const targets = probeTargets(snapshot.bots, Math.max(1, maxBots))
  let sent = 0
  let failed = 0

  for (let index = 0; index < targets.length; index += 1) {
    if (!sock?.user?.id) break
    const botId = String(targets[index].botId).replace(/\D/g, '')
    if (!botId) continue
    try {
      await sock.sendMessage(`${botId}@s.whatsapp.net`, { text: 'menu' })
      sent += 1
    } catch {
      failed += 1
    }
    if (index < targets.length - 1) await wait(probeDelay())
  }

  return { total: targets.length, sent, failed }
}

export function startSubBotMenuProbe(
  manager: ManagerLike,
  sock: ProbeSocket,
  options: { intervalMs?: number; maxBots?: number; firstDelayMs?: number } = {}
): () => void {
  if (!enabled(process.env.SUBBOT_MENU_PROBE, true)) return () => undefined

  const intervalMs =
    options.intervalMs ??
    numberFromEnv(process.env.SUBBOT_MENU_PROBE_MS, DEFAULT_INTERVAL_MS, MIN_INTERVAL_MS, MAX_INTERVAL_MS)
  const maxBots =
    options.maxBots ??
    numberFromEnv(process.env.SUBBOT_MENU_PROBE_MAX, DEFAULT_MAX_BOTS, 1, 100)
  const firstDelayMs = options.firstDelayMs ?? FIRST_DELAY_MS

  let stopped = false
  let running = false
  let timer: NodeJS.Timeout | null = null

  const schedule = (delay: number) => {
    if (stopped) return
    timer = setTimeout(() => void tick(), delay)
    timer.unref?.()
  }

  const tick = async () => {
    if (stopped) return
    if (running) {
      schedule(intervalMs)
      return
    }
    running = true
    try {
      const result = await probeSubBotsOnce(manager, sock, maxBots)
      if (result.total > 0) {
        logEvent(result.failed > 0 ? 'warn' : 'info', {
          scope: 'main',
          event: 'subbot-menu-probe',
          message: `Menú enviado a ${result.sent}/${result.total} sub bot(s).`,
          data: result,
        })
      }
    } catch (error: any) {
      logEvent('warn', {
        scope: 'main',
        event: 'subbot-menu-probe-failed',
        message: error?.message || String(error),
      })
    } finally {
      running = false
      if (!stopped) schedule(intervalMs)
    }
  }

  schedule(firstDelayMs)

  return () => {
    stopped = true
    if (timer) clearTimeout(timer)
    timer = null
  }
}
