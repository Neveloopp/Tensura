/*
 * ╭──────────────────────────────────────────────╮
 * │  TENSURA · index.ts                          │
 * │  Conexión, arranque y eventos de WhatsApp.   │
 * ╰──────────────────────────────────────────────╯
 */
import './settings.ts'
import fs from 'fs'
import path from 'path'
import readline from 'readline'
import {
  DisconnectReason,
  jidDecode,
  makeCacheableSignalKeyStore,
  makeWASocket,
  useMultiFileAuthState,
} from '@whiskeysockets/baileys'
import pino from 'pino'
import qrcode from 'qrcode-terminal'
import chalk from 'chalk'
import cfonts from 'cfonts'
import boxen from 'boxen'
import botConfig from './settings.ts'
import handler from './handler.ts'
import groupEvents from './cmds/events.ts'
import seeCommands from './core/system/commandLoader.ts'
import { flushDB, getSettings, initDB, updateSettings } from './core/system/database.ts'
import { smsg } from './core/message.ts'
import { rememberAlbums } from './core/album.ts'
import { rememberAudioSticker } from './core/messageCache.ts'
import { rememberViewOnce } from './core/viewOnce.ts'
import { rememberQuotedMedia } from './core/mediaCache.ts'
import { claimIncoming, shouldProcessIncoming } from './core/incoming.ts'
import { handleAfkMessage } from './core/afk.ts'
import { trackOutgoingMessages } from './core/outgoingTracker.ts'
import { recordGroupMessage } from './core/groupActivity.ts'
import { isSilenced } from './core/moderation.ts'
import { startGroupScheduler } from './core/scheduler.ts'
import { patchAudioStickerProtocol } from './core/audioSticker.ts'
import { androidPhoneBrowser, chromeWebBrowser, resolveBaileysVersion } from './core/baileys.ts'
import { clearPendingPairingCreds, describePairingError, phoneFromCreds } from './core/pairing.ts'
import { setBeforeRestart, startProjectWatcher } from './core/system/sync.ts'
import { subBotManager } from './core/subbots/manager.ts'
import { subBotStore } from './core/subbots/store.ts'
import { webAccountStore } from './core/web/accounts.ts'
import { decryptSecret } from './core/web/secrets.ts'
import { sharedSubBotEnv } from './core/subbots/sharedEnv.ts'
import { invalidateMainGroups, rememberMainGroup, syncMainGroups } from './core/subbots/mainGroups.ts'
import { startSubBotWebServer } from './core/web/server.ts'
import { handleStickerGroupApproval } from './core/web/stickerRequests.ts'
import { getMultiServerController, stopMultiServerController } from './server/multiserver/service.ts'
import { multiServerStore } from './server/multiserver/store.ts'
import { logEvent } from './server/multiserver/logger.ts'
import { invalidateGroupMeta, normalizeJid } from './core/utils.ts'
import { installConsoleFilter } from './core/system/consoleFilter.ts'
import { observeMainTestMessage, startMainTestConsole } from './core/mainTestControl.ts'

let useCode = false
let phoneNumber = ''
let starting = false
let mainTestSent = false
let schedulerTimer: any = null
let webServer: Awaited<ReturnType<typeof startSubBotWebServer>> | null = null
let servicesStopped = false

async function stopServices() {
  if (servicesStopped) return
  servicesStopped = true
  try {
    flushDB()
  } catch {}
  await Promise.race([
    Promise.allSettled([webServer?.stop(), subBotManager.shutdown(), stopMultiServerController()]),
    new Promise(resolve => setTimeout(resolve, 1800)),
  ])
}

const sessionDir = path.resolve(botConfig.sessionName)
const baileysLogDir = path.resolve('database', 'logs')
fs.mkdirSync(baileysLogDir, { recursive: true })
const baileysLogFile = path.join(
  baileysLogDir,
  `baileys-main-${new Date().toISOString().slice(0, 10)}.log`
)
const logger = pino(
  { level: 'warn' },
  pino.destination({ dest: baileysLogFile, sync: true })
)

function banner() {
  console.clear()
  cfonts.say('TENSURA', {
    font: 'block',
    align: 'center',
    gradient: ['cyan', 'blue'],
    independentGradient: true,
    transitionGradient: true,
  })
  cfonts.say('B O T  ·  M D', {
    font: 'console',
    align: 'center',
    gradient: ['magenta', 'cyan'],
  })
  console.log(
    boxen(chalk.italic.white('Versión recortada de Viko · grupos, descargas y stickers'), {
      padding: 1,
      margin: { top: 0, bottom: 1, left: 2, right: 2 },
      borderStyle: 'round',
      borderColor: 'cyan',
      textAlignment: 'center',
    })
  )
}

function ask(question: string): Promise<string> {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout })
  return new Promise(resolve => {
    rl.question(question, answer => {
      rl.close()
      resolve(String(answer || '').trim())
    })
  })
}

function normalizePhone(input: string) {
  const digits = String(input || '').replace(/\D/g, '')
  if (digits.length < 7 || digits.length > 15) {
    throw new Error('Indica el número con código de país, solo dígitos (7 a 15).')
  }
  return digits
}

async function askPhone() {
  while (true) {
    try {
      const number = normalizePhone(await ask(chalk.bold.magentaBright('  ➜  Número con código de país: ')))
      if (number) return number
    } catch (error: any) {
      console.log(chalk.yellow(`  ${error?.message || error}`))
    }
  }
}

function cleanupIncompleteSession(): string {
  const credsFile = path.join(sessionDir, 'creds.json')
  if (!fs.existsSync(credsFile)) return ''

  let phone = ''
  try {
    const creds = JSON.parse(fs.readFileSync(credsFile, 'utf8'))
    if (creds?.registered) return ''
    phone = phoneFromCreds(creds)

    console.log(chalk.yellow('Vinculación anterior sin terminar. Eliminando la sesión para generar un vínculo nuevo...'))
    fs.rmSync(sessionDir, { recursive: true, force: true })
    return phone
  } catch (error: any) {
    console.log(chalk.yellow(`Sesión incompleta o dañada. Eliminándola: ${error?.message || error}`))
    try {
      fs.rmSync(sessionDir, { recursive: true, force: true })
    } catch {}
    return phone
  }
}

function readMainCredsPhone(): string {
  try {
    const creds = JSON.parse(fs.readFileSync(path.join(sessionDir, 'creds.json'), 'utf8'))
    return phoneFromCreds(creds)
  } catch {
    return ''
  }
}

function envMainPhone(): string {
  try {
    return normalizePhone(String(process.env.WA_PHONE_NUMBER || ''))
  } catch {
    return ''
  }
}

function hasRegisteredSession() {
  const credsFile = path.join(sessionDir, 'creds.json')
  if (!fs.existsSync(credsFile)) return false

  try {
    return Boolean(JSON.parse(fs.readFileSync(credsFile, 'utf8'))?.registered)
  } catch {
    return false
  }
}

async function connectionOptions(phoneHint = '') {
  const method = String(process.env.WA_CONNECTION_METHOD || '').trim().toLowerCase()
  const phone = String(process.env.WA_PHONE_NUMBER || '').trim()
  const hasSession = hasRegisteredSession()

  if (hasSession) return { code: false, phone: '' }
  if (method === 'qr') return { code: false, phone: '' }

  if (method === 'code') {
    let number = ''
    try {
      number = normalizePhone(phone)
    } catch {
      number = ''
    }
    if (!number) {
      banner()
      number = await askPhone()
    }
    return { code: true, phone: number }
  }

  // Si había una vinculación por código a medias, se retoma por código con el
  // mismo número en lugar de obligar a elegir de nuevo en la consola.
  if (phoneHint) return { code: true, phone: phoneHint }

  banner()
  console.log(
    boxen(
      chalk.bold.yellowBright('¿CÓMO DESEA CONECTARSE?\n\n') +
        chalk.cyanBright('1') + chalk.white('  →  Código QR\n') +
        chalk.cyanBright('2') + chalk.white('  →  Código de 8 dígitos'),
      {
        padding: 1,
        margin: 1,
        borderStyle: 'double',
        borderColor: 'cyan',
        title: 'TENSURA · VINCULACIÓN',
        titleAlignment: 'center',
      }
    )
  )

  const option = await ask(chalk.bold.magentaBright('  ➜  Opción (1/2): '))
  const code = option === '2'
  const number = code ? await askPhone() : ''
  return { code, phone: number }
}

async function applyStoredAccountKeys(
  controller: Awaited<ReturnType<typeof getMultiServerController>>
) {
  try {
    const accounts = await webAccountStore.list()
    const records = await subBotStore.list()
    let applied = 0
    for (const account of accounts) {
      let key = ''
      try {
        key = account.raylaisKeyEnc ? decryptSecret(account.raylaisKeyEnc) : ''
      } catch {}
      if (!key) continue
      for (const record of records) {
        if (record.ownerAccountId !== account.id) continue
        try {
          const ok = await controller.applyBotEnv(record.botId, { RAYLAIS_API_KEY: key })
          if (ok) applied++
        } catch (error: any) {
          console.log(
            chalk.yellow(
              `[multiserver] no se pudo aplicar la key Raylais a ${record.botId}: ${error?.message || error}`
            )
          )
        }
      }
    }
    if (applied > 0) {
      console.log(
        chalk.cyan(`[multiserver] key Raylais aplicada a ${applied} sub bot(s) existentes.`)
      )
    }
  } catch (error: any) {
    console.log(
      chalk.yellow(
        `[multiserver] no se pudieron aplicar las keys Raylais: ${error?.message || error}`
      )
    )
  }
}


function mainSessionBrowser(registered: boolean) {
  if (!registered) return chromeWebBrowser('Chrome')
  const marker = path.join(sessionDir, 'tensura-browser.json')
  try {
    const saved = JSON.parse(fs.readFileSync(marker, 'utf8'))
    if (saved?.browser === 'ubuntu') return chromeWebBrowser('Chrome')
  } catch {}
  return androidPhoneBrowser('Chrome')
}

async function startBot() {
  if (starting) return
  starting = true
  logEvent('info', { scope: 'main', event: 'connecting', message: 'Iniciando conexión de WhatsApp.' })

  try {
    fs.mkdirSync(sessionDir, { recursive: true })
    const { state, saveCreds } = await useMultiFileAuthState(sessionDir)
    const version = await resolveBaileysVersion()
    if (clearPendingPairingCreds(state.creds)) {
      try {
        await saveCreds()
      } catch {}
    }
    const registered = Boolean(state.creds.registered)
    let pairingTimer: any = null

    const sock: any = makeWASocket({
      version,
      logger,
      printQRInTerminal: false,
      browser: mainSessionBrowser(registered),
      auth: {
        creds: state.creds,
        keys: makeCacheableSignalKeyStore(state.keys, logger),
      },
      markOnlineOnConnect: false,
      generateHighQualityLinkPreview: false,
      syncFullHistory: false,
      getMessage: async () => undefined,
    } as any)

    ;(global as any).sock = sock
    trackOutgoingMessages(sock)
    patchAudioStickerProtocol()

    if (!registered) {
      logEvent('info', {
        scope: 'main',
        event: 'pairing-start',
        message:
          useCode && phoneNumber
            ? 'Vinculación principal por código con Chrome web.'
            : 'Vinculación principal por QR con Chrome web.',
      })
    }

    let registeredSeen = registered
    sock.ev.on('creds.update', async () => {
      try {
        await saveCreds()
      } catch {}
      const nowRegistered = Boolean(state.creds.registered)
      if (!registeredSeen && nowRegistered) {
        registeredSeen = true
        logEvent('info', {
          scope: 'main',
          event: 'pair-success',
          message: 'Vinculación principal completada; se reconectará con identidad Android Phone.',
        })
      }
    })

    let codeRequested = false
    let codeInFlight = false
    let codeFailed = false
    // Durante la vinculación por código Baileys rellena `creds.me` antes de
    // que la cuenta esté registrada. Solo `registered` indica vínculo real.
    const mainRegistered = () =>
      Boolean(registered || state.creds.registered || sock.authState?.creds?.registered)
    const requestMainPairingCode = async () => {
      if (!useCode || !phoneNumber || codeRequested || codeInFlight || codeFailed) return
      if ((global as any).sock !== sock || mainRegistered()) return
      if (pairingTimer) {
        clearTimeout(pairingTimer)
        pairingTimer = null
      }
      codeInFlight = true
      let lastError: unknown = null
      for (let attempt = 1; attempt <= 3; attempt += 1) {
        if ((global as any).sock !== sock || mainRegistered()) {
          codeInFlight = false
          return
        }
        try {
          logEvent('info', {
            scope: 'main',
            event: 'pairing-code-request',
            message: `Solicitando código de vinculación (intento ${attempt}).`,
          })
          const code = await sock.requestPairingCode(phoneNumber)
          codeInFlight = false
          if ((global as any).sock !== sock || mainRegistered()) return
          codeRequested = true
          const pretty = String(code || '').match(/.{1,4}/g)?.join('-') || code
          logEvent('info', {
            scope: 'main',
            event: 'pairing-code',
            message: 'Código de vinculación de 8 dígitos generado; revísalo en la consola del servidor.',
          })
          console.log(chalk.bgMagenta.white.bold('\n  CÓDIGO DE VINCULACIÓN  '), chalk.bold.white(pretty), '\n')
          console.log(
            chalk.gray(
              '  WhatsApp → Dispositivos vinculados → Vincular con número de teléfono.\n' +
                '  El código anterior ya no sirve si reinicias el bot.\n'
            )
          )
          return
        } catch (error: any) {
          lastError = error
          if ((global as any).sock !== sock || mainRegistered()) {
            codeInFlight = false
            return
          }
          const info = describePairingError(error)
          if (info.permanent || attempt === 3) break
          await new Promise(resolve => setTimeout(resolve, 4000))
        }
      }
      codeInFlight = false
      const info = describePairingError(lastError)
      codeFailed = true
      logEvent('warn', {
        scope: 'main',
        event: 'pairing-code-failed',
        message: info.message,
      })
      console.log(chalk.red(`\n  ${info.message}\n`))
    }

    if (useCode && !registered && phoneNumber) {
      let qrNotified = false
      pairingTimer = setTimeout(() => {
        pairingTimer = null
        if (codeRequested || codeInFlight || codeFailed) return
        if ((global as any).sock !== sock || mainRegistered()) return
        logEvent('warn', {
          scope: 'main',
          event: 'pairing-waiting',
          message: 'WhatsApp aún no envió la solicitud de vinculación; esperando para generar el código.',
        })
        console.log(
          chalk.yellow('  WhatsApp aún no envió la solicitud de vinculación. Esperando para generar el código...')
        )
      }, 20_000)
      pairingTimer.unref?.()
      sock.ev.on('connection.update', (update: any) => {
        if (update?.qr && useCode && !registered && phoneNumber && !mainRegistered()) {
          if (!qrNotified) {
            qrNotified = true
            logEvent('info', {
              scope: 'main',
              event: 'pairing-ready',
              message: 'WhatsApp listo para vincular; solicitando código de 8 dígitos.',
            })
          }
          void requestMainPairingCode()
        }
      })
    }

    sock.ev.on('connection.update', async update => {
      const { qr, connection, lastDisconnect } = update

      if (qr && !useCode) {
        console.log(
          boxen(chalk.cyan.bold('ESCANEA ESTE CÓDIGO QR'), {
            padding: 1,
            margin: 1,
            borderStyle: 'round',
            borderColor: 'cyan',
            textAlignment: 'center',
          })
        )
        qrcode.generate(qr, { small: true })
      }

      if (connection === 'open') {
        starting = false
        startMainTestConsole()
        logEvent('info', {
          scope: 'main',
          event: 'connection-open',
          message: `Conectado como ${sock.user?.id || 'Tensura'}`,
        })
        const rawTarget = String(botConfig.owner?.[0] || process.env.OWNER_NUMBER || '').trim()
        const target = rawTarget.includes('@')
          ? rawTarget
          : `${rawTarget.replace(/\D/g, '')}@s.whatsapp.net`
        if (!mainTestSent) {
          mainTestSent = true
          if (target && !target.startsWith('@')) {
            void sock
              .sendMessage(target, {
                text: '✅ Tensura está conectado. Responde a este mensaje para probar la recepción.',
              })
              .then(() =>
                logEvent('info', {
                  scope: 'main',
                  event: 'test-sent',
                  message: `Mensaje de prueba enviado a ${target}`,
                })
              )
              .catch((error: any) =>
                logEvent('error', {
                  scope: 'main',
                  event: 'test-send-failed',
                  message: error?.message || String(error),
                  error,
                })
              )
          }
        }
        if (target && !target.startsWith('@')) {
          void (async () => {
            try {
              const blocked = await sock.fetchBlocklist()
              const ownerBlocked = (blocked || []).some(
                (jid: string) => normalizeJid(jid) === normalizeJid(target)
              )
              logEvent('info', {
                scope: 'main',
                event: 'blocklist',
                message: `${(blocked || []).length} número(s) bloqueado(s); owner=${ownerBlocked ? 'sí' : 'no'}.`,
                data: { blocked: (blocked || []).map((jid: string) => normalizeJid(jid)) },
              })
              if (ownerBlocked) {
                await sock.updateBlockStatus(target, 'unblock')
                logEvent('warn', {
                  scope: 'main',
                  event: 'owner-unblocked',
                  message: 'El owner estaba bloqueado; se desbloqueó automáticamente.',
                })
              }
            } catch (error: any) {
              logEvent('warn', {
                scope: 'main',
                event: 'blocklist-failed',
                message: error?.message || String(error),
              })
            }
            try {
              const privacy = await sock.fetchPrivacySettings()
              logEvent('info', {
                scope: 'main',
                event: 'privacy-settings',
                data: privacy && typeof privacy === 'object' ? privacy : { value: String(privacy) },
              })
            } catch (error: any) {
              logEvent('warn', {
                scope: 'main',
                event: 'privacy-failed',
                message: error?.message || String(error),
              })
            }
          })()
        }
        if (pairingTimer) {
          clearTimeout(pairingTimer)
          pairingTimer = null
        }
        const botId = normalizeJid(sock.user?.id || '')
        const settings = getSettings(botId)
        updateSettings(botId, 'type', 'Owner')

        if (schedulerTimer) clearInterval(schedulerTimer)
        schedulerTimer = startGroupScheduler(sock)
        void syncMainGroups(true)

        console.log(
          boxen(
            chalk.bold.greenBright(`✔ Conectado: ${sock.user?.name || sock.user?.id || 'Tensura'}`) +
              '\n' +
              chalk.gray(`Prefijos: ${settings.prefijo?.join(' ') || botConfig.prefixes.join(' ')}`),
            {
              padding: 1,
              margin: 1,
              borderStyle: 'round',
              borderColor: 'green',
              textAlignment: 'center',
            }
          )
        )
      }

      if (connection === 'close') {
        starting = false
        if (pairingTimer) {
          clearTimeout(pairingTimer)
          pairingTimer = null
        }
        if (schedulerTimer) {
          clearInterval(schedulerTimer)
          schedulerTimer = null
        }

        const error = lastDisconnect?.error as any
        const reason = Number(
          error?.output?.statusCode || error?.output?.payload?.statusCode || error?.statusCode || 0
        )
        const pairingFailed = !registered && useCode && [401, 403, 405, 411, 428].includes(reason)

        logEvent(reason ? 'warn' : 'info', {
          scope: 'main',
          event: 'connection-close',
          message: `Conexión cerrada (código ${reason || 'desconocido'}).`,
        })

        if (pairingFailed) {
          logEvent('warn', {
            scope: 'main',
            event: 'pairing-failed',
            message: 'WhatsApp rechazó la vinculación; se eliminará la sesión incompleta y se reintentará en unos segundos.',
          })
          console.log(chalk.red('\nWhatsApp rechazó la vinculación. Se eliminará la sesión incompleta y se generará un código nuevo en unos segundos...'))
          try {
            fs.rmSync(sessionDir, { recursive: true, force: true })
          } catch {}
          setTimeout(() => void startBot(), 15_000)
          return
        }

        if ([DisconnectReason.loggedOut, DisconnectReason.forbidden].includes(reason)) {
          logEvent('error', {
            scope: 'main',
            event: 'session-invalid',
            message: 'Sesión cerrada o inválida. Se requiere volver a vincular.',
          })
          if (registered) {
            const savedPhone = readMainCredsPhone()
            try {
              fs.rmSync(sessionDir, { recursive: true, force: true })
            } catch {}
            const method = String(process.env.WA_CONNECTION_METHOD || '').trim().toLowerCase()
            const phone = envMainPhone() || savedPhone
            useCode = method !== 'qr' && Boolean(phone)
            phoneNumber = useCode ? phone : ''
            logEvent('warn', {
              scope: 'main',
              event: 'session-reset',
              message: useCode
                ? 'Sesión principal inválida eliminada; se solicitará un código de vinculación con Chrome web.'
                : 'Sesión principal inválida eliminada; se generará un código QR con Chrome web.',
            })
            console.log(
              chalk.yellow(
                useCode
                  ? 'Sesión inválida eliminada. Se generará un código de vinculación nuevo con Chrome web en 3 segundos...'
                  : 'Sesión inválida eliminada. Se generará un código QR nuevo con Chrome web en 3 segundos...'
              )
            )
            setTimeout(() => void startBot(), 3000)
            return
          }
          // Sin sesión registrada: se descarta el intento y se vuelve a pedir el vínculo.
          try {
            fs.rmSync(sessionDir, { recursive: true, force: true })
          } catch {}
          logEvent('warn', {
            scope: 'main',
            event: 'session-reset',
            message: 'Vinculación sin completar; se reiniciará el proceso de vinculación en unos segundos.',
          })
          setTimeout(() => void startBot(), 15_000)
          return
        }

        if (reason === DisconnectReason.badSession) {
          logEvent('warn', {
            scope: 'main',
            event: 'session-retry',
            message: 'WhatsApp cerró la sesión (código 500); reconectando sin reiniciar el proceso.',
          })
          console.log(chalk.yellow('WhatsApp cerró la conexión (código 500). Reconectando en 5 segundos...'))
          setTimeout(() => void startBot(), 5000)
          return
        }

        if (reason === DisconnectReason.connectionReplaced) {
          logEvent('warn', {
            scope: 'main',
            event: 'connection-replaced',
            message: 'Otra sesión usó esta cuenta; reintentando en 10 segundos.',
          })
          console.log(chalk.yellow('Otra sesión reemplazó a Tensura. Reintentando en 10 segundos...'))
          setTimeout(() => void startBot(), 10_000)
          return
        }

        if (reason === 515) {
          logEvent('info', {
            scope: 'main',
            event: 'pairing-restart',
            message: 'Vinculación completada; WhatsApp pidió reiniciar la conexión para reconectar con Android Phone.',
          })
        }
        console.log(chalk.yellow('Conexión perdida. Reconectando en 3 segundos...'))
        logEvent('info', { scope: 'main', event: 'reconnect', message: 'Reconectando en 3 segundos.' })
        setTimeout(() => void startBot(), 3000)
      }
    })

    sock.ev.on('messages.upsert', ({ messages, type }: any) => {
      const isAppend = type === 'append'
      if (type !== 'notify' && !isAppend) {
        if (messages?.length) {
          logEvent('info', {
            scope: 'main',
            event: `messages-${String(type || 'unknown')}`,
            message: `${messages.length} mensaje(s) de tipo ${String(type || 'unknown')}.`,
          })
        }
        return
      }

      if (messages?.length) {
        logEvent('info', {
          scope: 'main',
          event: `messages-${String(type || 'unknown')}`,
          message: `${messages.length} mensaje(s) de tipo ${String(type || 'unknown')}.`,
          data:
            type === 'notify'
              ? {
                  senders: [...new Set((messages || []).map((raw: any) => normalizeJid(raw?.key?.remoteJid)))],
                }
              : undefined,
        })
      }

      rememberAlbums(messages || [])

      let appendCandidates = 0
      for (const raw of messages || []) {
        observeMainTestMessage(raw)
        rememberAudioSticker(raw)
        rememberViewOnce(raw)
        rememberQuotedMedia(raw)
        if (isAppend) {
          const chat = normalizeJid(raw?.key?.remoteJid)
          const stamp =
            Number((raw?.messageTimestamp as any)?.toNumber?.() ?? raw?.messageTimestamp ?? 0) * 1000
          const fresh = Boolean(stamp) && Date.now() - stamp <= 15 * 60_000
          if (raw?.key?.fromMe) {
            if (chat && chat !== 'status@broadcast' && fresh) {
              void handleAfkMessage(sock, raw)
            }
            continue
          }
          if (!chat || chat === 'status@broadcast' || chat.endsWith('@g.us')) continue
          if (!fresh) continue
          appendCandidates += 1
        }

        const messageChat = normalizeJid(raw?.key?.remoteJid)
        const messageSender = normalizeJid(raw?.key?.participant || raw?.key?.remoteJid)
        if (messageChat.endsWith('@g.us') && !raw?.key?.fromMe) {
          recordGroupMessage(messageChat, messageSender, raw?.pushName || '')
          if (isSilenced(messageChat, messageSender)) {
            void Promise.resolve(sock.sendMessage(messageChat, { delete: raw.key })).catch(() => null)
            continue
          }
        }
        void handleAfkMessage(sock, raw)
        if (!shouldProcessIncoming(sock, raw)) continue
        if (!claimIncoming(raw)) continue
        void (async () => {
          try {
            if (!raw?.message) return
            const chat = normalizeJid(raw.key?.remoteJid)
            if (chat.endsWith('@g.us')) rememberMainGroup(chat)
            const m = await smsg(sock, raw)
            const approved = await handleStickerGroupApproval(sock, m).catch(() => false)
            if (!approved) await handler(sock, m)
          } catch (error: any) {
            console.log(chalk.gray(`[mensaje] ${error?.message || error}`))
            logEvent('error', {
              scope: 'main',
              event: 'handler-error',
              message: error?.message || String(error),
              error,
            })
          }
        })()
      }
      if (isAppend) {
        const list = messages || []
        const stamps = list
          .map((raw: any) =>
            Number((raw?.messageTimestamp as any)?.toNumber?.() ?? raw?.messageTimestamp ?? 0)
          )
          .filter((stamp: number) => stamp > 0)
        const fromMe = list.filter((raw: any) => raw?.key?.fromMe).length
        const groups = list.filter((raw: any) =>
          String(raw?.key?.remoteJid || '').endsWith('@g.us')
        ).length
        const privateSenders = [
          ...new Set(
            list
              .filter(
                (raw: any) =>
                  !raw?.key?.fromMe && !String(raw?.key?.remoteJid || '').endsWith('@g.us')
              )
              .map((raw: any) => normalizeJid(raw?.key?.remoteJid))
          ),
        ]
        logEvent('info', {
          scope: 'main',
          event: 'append-stats',
          data: {
            total: list.length,
            fromMe,
            groups,
            private: list.length - fromMe - groups,
            privateSenders,
            recentPrivate: appendCandidates,
            oldest: stamps.length ? Math.min(...stamps) : 0,
            newest: stamps.length ? Math.max(...stamps) : 0,
          },
        })
      }
      if (isAppend && appendCandidates) {
        logEvent('info', {
          scope: 'main',
          event: 'append-processed',
          message: `${appendCandidates} mensaje(s) reciente(s) de historial procesado(s).`,
        })
      }
    })

    sock.ev.on('group-participants.update', async (update: any) => {
      invalidateGroupMeta(update?.id)
      invalidateMainGroups()
      void syncMainGroups(true)
      try {
        await groupEvents(sock, update)
      } catch (error: any) {
        console.log(chalk.gray(`[grupo] ${error?.message || error}`))
      }
    })

    sock.ev.on('groups.upsert', () => {
      invalidateMainGroups()
      void syncMainGroups(true)
    })

    sock.ev.on('groups.update', (updates: any) => {
      for (const update of Array.isArray(updates) ? updates : [updates]) {
        invalidateGroupMeta(update?.id)
      }
      invalidateMainGroups()
      void syncMainGroups(true)
    })

    sock.sendText = (jid: string, text: string, quoted: any = '', options: any = {}) =>
      sock.sendMessage(jid, { text, ...options }, { quoted })

    sock.decodeJid = (jid: string) => {
      if (!jid) return jid
      if (/:\d+@/gi.test(jid)) {
        const decoded = jidDecode(jid) || ({} as any)
        return decoded.user && decoded.server ? `${decoded.user}@${decoded.server}` : jid
      }
      return jid
    }
  } catch (error: any) {
    starting = false
    console.log(chalk.red('Error iniciando Tensura:'), error?.message || error)
    logEvent('error', {
      scope: 'main',
      event: 'start-failed',
      message: error?.message || String(error),
      error,
    })
    setTimeout(() => void startBot(), 5000)
  }
}

installConsoleFilter()

;(async () => {
  banner()
  initDB()
  const pendingPairingPhone = cleanupIncompleteSession()
  const commandsPromise = seeCommands()

  const options = await connectionOptions(pendingPairingPhone)
  useCode = options.code
  phoneNumber = options.phone

  const total = await commandsPromise
  console.log(chalk.gray(`[cmds] ${total} comandos cargados.`))
  setBeforeRestart(stopServices)
  startProjectWatcher()

  try {
    await subBotManager.init()
    subBotManager.pauseSupervisor()
    ;(global as any).subbotManager = subBotManager
  } catch (error: any) {
    console.log(chalk.red('[subbots] No se pudo iniciar:'), error?.message || error)
  }

  for (const assignment of multiServerStore.assignments()) {
    subBotManager.setExternalBot(assignment.botId, true)
  }
  let controller: Awaited<ReturnType<typeof getMultiServerController>> | null = null
  try {
    controller = await getMultiServerController({
      setExternalBot: (botId, external) => subBotManager.setExternalBot(botId, external),
      stopLocalBot: botId => subBotManager.stopLocalBot(botId).then(() => undefined),
      startLocalBot: botId => subBotManager.startBot(botId).then(() => undefined),
      disableLocalBot: botId => subBotManager.stopBot(botId).then(() => undefined),
    })
    controller.setSharedEnv(sharedSubBotEnv())
    subBotManager.setPairedHook(async botId => {
      if (!controller) return
      const record = await subBotStore.get(botId).catch(() => null)
      const account = record?.ownerAccountId
        ? await webAccountStore.getById(record.ownerAccountId).catch(() => null)
        : null
      const key = account ? decryptSecret(account.raylaisKeyEnc) : ''
      await controller.assignBot({
        botId,
        ...(key ? { env: { RAYLAIS_API_KEY: key } } : {}),
      })
    })
    const imported = await controller.reconcileExistingBots()
    console.log(
      chalk.cyan(
        `[multiserver] controlador activo${imported ? ` · ${imported} sub bot(s) movidos` : ''}.`
      )
    )
    await controller.applySharedEnv()
    await applyStoredAccountKeys(controller)
  } catch (error: any) {
    console.log(chalk.red('[multiserver] No se pudo iniciar:'), error?.message || error)
  }

  await subBotManager
    .startAll(
      record =>
        subBotManager.isExternalBot(record.botId) ||
        Boolean(multiServerStore.getAssignment(record.botId))
    )
    .catch((error: any) => {
      console.log(chalk.red('[subbots] No se pudo iniciar:'), error?.message || error)
    })
  subBotManager.resumeSupervisor()

  if (/^(1|true|yes|on)$/i.test(String(process.env.SUBBOT_WEB_ENABLED || ''))) {
    const rawPort = Number(process.env.SUBBOT_WEB_PORT || 3000)
    const port = Number.isInteger(rawPort) && rawPort > 0 ? rawPort : 3000
    const host = String(process.env.SUBBOT_WEB_HOST || '0.0.0.0')
    const ownerPhone = String(process.env.SUBBOT_WEB_PHONE || '')
    const ownerPassword = String(process.env.SUBBOT_WEB_PASSWORD || '')
    try {
      webServer = await startSubBotWebServer({
        manager: subBotManager,
        host,
        port,
        ownerPhone,
        ownerPassword,
        pairing: {
          createPairing: async input => {
            if (!controller) throw new Error('El multiserver no está disponible.')
            const result = await controller.createPairing({
              method: input.method,
              phone: input.phone,
              managerPhone: input.managerPhone,
              ownerAccountId: input.ownerAccountId,
            })
            return result.pairing
          },
          getPairing: async (pairingId, ownerAccountId) => {
            if (!controller) return null
            const result = await controller.getPairing(pairingId, ownerAccountId)
            return result?.pairing || null
          },
          cancelPairing: async (pairingId, ownerAccountId) => {
            if (!controller) return false
            return controller.cancelPairing(pairingId, ownerAccountId)
          },
        },
        removeRemoteBot: async botId => {
          if (controller) await controller.removeBot(botId)
        },
        stopRemoteBot: async botId => {
          if (controller) await controller.stopBot(botId)
        },
        applyBotSettings: async (botId, settings) => {
          if (!controller) return
          try {
            await controller.applyBotSettings(botId, settings)
          } catch (error: any) {
            console.log(
              `[web] no se pudieron sincronizar los ajustes de ${botId}: ${error?.message || error}`
            )
          }
        },
        applyAccountKey: async (accountId, key) => {
          if (!controller) return
          const records = (await subBotStore.list()).filter(
            record => record.ownerAccountId === accountId
          )
          for (const record of records) {
            try {
              await controller.applyBotEnv(record.botId, { RAYLAIS_API_KEY: key })
            } catch (error: any) {
              console.log(
                `[web] no se pudo aplicar la key Raylais a ${record.botId}: ${error?.message || error}`
              )
            }
          }
        },
        remoteView: botId => {
          const assignment = multiServerStore.getAssignment(botId)
          if (!assignment) return null
          const snapshot = controller?.snapshot()
          const node = snapshot?.nodes.find(item => item.id === assignment.nodeId)
          const worker = node?.bots.find(item => item.botId === botId)
          const online = Boolean(worker && worker.status === 'running' && node?.status === 'online')
          return {
            remote: true,
            status: online ? 'online' : worker ? 'connecting' : 'offline',
            connected: online,
            lastStartedAt: online ? assignment.movedAt || assignment.updatedAt : null,
            lastError: assignment.lastError || worker?.lastError || null,
          }
        },
      })
      console.log(chalk.cyan(`[web] Panel disponible en http://${host}:${port}`))
    } catch (error: any) {
      console.log(chalk.red('[web] No se pudo iniciar el panel:'), error?.message || error)
    }
  }

  await startBot()
})()

let shuttingDown = false
const shutdown = async () => {
  if (shuttingDown) return
  shuttingDown = true
  try {
    await stopServices()
  } finally {
    process.exit(0)
  }
}

process.once('SIGINT', () => void shutdown())
process.once('SIGTERM', () => void shutdown())

process.on('uncaughtException', error => {
  const message = String((error as any)?.message || error || '')
  if (/rate-overlimit|timed out|Connection Closed|ECONNRESET/i.test(message)) return
  console.log(chalk.red('[uncaughtException]'), message)
})

process.on('unhandledRejection', reason => {
  const message = String((reason as any)?.message || reason || '')
  if (/rate-overlimit|timed out|Connection Closed|ECONNRESET/i.test(message)) return
  console.log(chalk.red('[unhandledRejection]'), message)
})
