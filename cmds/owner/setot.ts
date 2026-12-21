/*
 * Configuración rápida del bot:
 * --baner sube una imagen o video a Raylais y lo usa en el menú.
 * --name cambia el nombre visible del bot.
 */
import { botJid } from '../../core/group.ts'
import { raylaisUpload } from '../../core/downloader.ts'
import { downloadRawMedia } from '../../core/message.ts'
import { updateSettings } from '../../core/system/database.ts'
import {
  extensionFromMime,
  messageType,
  normalizeJid,
  unwrapMessage,
} from '../../core/utils.ts'

type SetotMedia = {
  raw: any
  kind: 'image' | 'video'
  mimetype: string
  fromQuoted: boolean
}

function mediaInfo(raw: any): Omit<SetotMedia, 'fromQuoted'> | null {
  if (!raw?.message) return null
  const inner = unwrapMessage(raw.message)
  const type = messageType(inner)
  if (type !== 'imageMessage' && type !== 'videoMessage') return null
  const msg = inner?.[type] || {}
  const kind: 'image' | 'video' = type === 'videoMessage' ? 'video' : 'image'
  const mimetype =
    String(msg?.mimetype || '').trim().toLowerCase() ||
    (kind === 'video' ? 'video/mp4' : 'image/jpeg')
  return { raw, kind, mimetype }
}

export function findMedia(m: any): SetotMedia | null {
  const ownRaw =
    m?.raw?.message
      ? m.raw
      : m?.key && m?.message
        ? { key: m.key, message: m.message }
        : null
  const own = mediaInfo(ownRaw)
  if (own) return { ...own, fromQuoted: false }

  const quoted = m?.quoted
  if (!quoted) return null
  const quotedRaw =
    quoted.raw?.message
      ? quoted.raw
      : quoted.message
        ? { key: quoted.key, message: quoted.message }
        : null
  const cited = mediaInfo(quotedRaw)
  if (cited) return { ...cited, fromQuoted: true }
  return null
}

async function downloadSource(sock: any, m: any, source: SetotMedia): Promise<Buffer> {
  let lastError: any = null
  const candidates: any[] = [source.raw]
  if (source.fromQuoted && m?.quoted?.message) {
    candidates.push({ key: m.quoted.key, message: m.quoted.message })
  }
  for (const raw of candidates) {
    try {
      const data = await downloadRawMedia(raw, sock)
      if (data?.length) return data
    } catch (error: any) {
      lastError = error
    }
  }
  if (source.fromQuoted && typeof m?.quoted?.download === 'function') {
    try {
      const data = await m.quoted.download()
      if (data?.length) return data
    } catch (error: any) {
      lastError = error
    }
  }
  throw lastError || new Error('El archivo está vacío o ya no está disponible.')
}

function helpText(prefix: string) {
  const p = prefix || '.'
  return [
    '╭─〔 SETOT · CONFIGURACIÓN 〕',
    `│ ➛ ${p}setot --baner (con una imagen/video o respondiendo a uno)`,
    '│    Sube el archivo a Raylais y lo usa como banner del menú.',
    `│ ➛ ${p}setot --name <nombre>`,
    '│    Cambia el nombre del bot.',
    '╰────────────',
  ].join('\n')
}

export default {
  command: ['setot'],
  category: 'owner',
  description: 'Configura el banner del menú o el nombre del bot.',
  usage: '--baner | --name <nombre>',
  example: [
    '#setot --baner (con una imagen/video o respondiendo a uno)',
    '#setot --name Tensura Bot',
  ],
  isOwner: true,
  async run({ sock, m, args, prefix, settings }: any) {
    const flag = String(args[0] || '').toLowerCase()
    const botId = normalizeJid(settings?.id || botJid(sock) || sock?.user?.id || '')
    if (!botId) return m.reply('(>_<) No pude identificar el bot actual.')

    if (!flag) return m.reply(helpText(prefix))

    if (flag === '--name') {
      const name = args
        .slice(1)
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 60)
      if (!name) {
        return m.reply(`(>_<) Escribe el nuevo nombre. Ejemplo: ${prefix || '.'}setot --name Tensura Bot`)
      }
      updateSettings(botId, 'namebot', name)
      return m.reply(`(＾▽＾) Nombre del bot actualizado a *${name}*.`)
    }

    if (flag === '--baner') {
      const source = findMedia(m)
      if (!source) {
        return m.reply(
          '(>_<) Envía una imagen o video con el comando o responde a uno para usar --baner.'
        )
      }
      let buffer: Buffer
      try {
        buffer = await downloadSource(sock, m, source)
      } catch (error: any) {
        return m.reply(
          `(x_x) No pude descargar el archivo: ${error?.message || 'archivo no disponible'}`
        )
      }
      const extension = extensionFromMime(
        source.mimetype,
        source.kind === 'video' ? '.mp4' : '.jpg'
      )
      let url = ''
      try {
        const uploaded = await raylaisUpload({
          data: buffer,
          filename: `setot-${Date.now()}${extension}`,
          mimetype: source.mimetype,
        })
        url = uploaded.url
      } catch (error: any) {
        return m.reply(
          `(x_x) No pude subir el archivo a Raylais: ${error?.message || 'error desconocido'}`
        )
      }
      updateSettings(botId, 'menuGif', url)
      updateSettings(botId, 'menuType', source.kind === 'video' ? 'video' : 'image')
      if (source.kind === 'image') updateSettings(botId, 'banner', url)
      return m.reply(
        `${source.kind === 'video' ? '(＾▽＾) Video del menú actualizado.' : '(＾▽＾) Banner del menú actualizado.'}\n${url}`
      )
    }

    return m.reply(helpText(prefix))
  },
}
