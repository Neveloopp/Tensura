/*
 * YouTube: busca y muestra el resultado.
 * El usuario responde al mensaje con aud/vid (y -doc para documento).
 */
import {
  formatBytes,
  getBuffer,
  parseYouTubeId,
  resolveYouTube,
  youtubeDownloadSources,
} from '../../core/downloader.ts'
import { sanitizeFilename } from '../../core/utils.ts'

type PlayVideo = {
  url: string
  videoId?: string
  title?: string
  author?: string
  duration?: string
  views?: string
  thumbnail?: string
}

type PendingPlay = {
  video: PlayVideo
  createdAt: number
}

const PENDING_TTL_MS = 30 * 60_000
const pendingPlays = new Map<string, PendingPlay>()

function pendingKey(chat: string, id: string) {
  return `${chat || ''}:${id || ''}`
}

function cleanupPending() {
  const now = Date.now()
  for (const [key, item] of pendingPlays) {
    if (now - item.createdAt > PENDING_TTL_MS) pendingPlays.delete(key)
  }
}

function rememberPlay(chat: string, id: string, video: PlayVideo) {
  if (!id) return
  cleanupPending()
  if (pendingPlays.size > 500) {
    const oldest = pendingPlays.keys().next().value
    if (oldest) pendingPlays.delete(oldest)
  }
  pendingPlays.set(pendingKey(chat, id), { video, createdAt: Date.now() })
}

function recallPlay(m: any): PlayVideo | null {
  cleanupPending()
  const id = String(m?.quoted?.id || '')
  if (id) {
    const pending = pendingPlays.get(pendingKey(m.chat, id))
    if (pending) return pending.video
  }

  const quotedText = String(m?.quoted?.text || '')
  const videoId = parseYouTubeId(quotedText)
  if (!videoId) return null
  return { url: `https://youtu.be/${videoId}`, videoId }
}

function buildCaption(video: PlayVideo, userName: string) {
  const lines = [`(＾▽＾) *${video.title || 'YouTube'}*`, '']
  if (video.author) lines.push(`• Autor: ${video.author}`)
  if (video.duration) lines.push(`• Duración: ${video.duration}`)
  if (video.views) lines.push(`• Vistas: ${video.views}`)
  if (userName) lines.push(`• Usuario: ${userName}`)
  lines.push(`• Enlace: ${video.url}`)
  lines.push(
    '',
    '(^_^) Responde a este mensaje con:',
    '• aud → audio',
    '• vid → video',
    '• aud -doc → audio como documento',
    '• vid -doc → video como documento'
  )
  return lines.join('\n')
}

async function sendPlayCard(m: any, video: PlayVideo) {
  const caption = buildCaption(video, m.pushName || m.senderName || 'Usuario')
  let sent: any = null

  if (video.thumbnail) {
    try {
      sent = await m.send({ image: { url: video.thumbnail }, caption })
    } catch {}
  }
  if (!sent) sent = await m.send({ text: caption })

  const sentId = String(sent?.key?.id || '')
  if (sentId) rememberPlay(m.chat, sentId, video)
  return sent
}

function extensionFor(download: any, isVideo: boolean) {
  const name = String(download?.filename || '')
  const match = /\.(mp3|m4a|mp4|webm|mkv|opus|ogg|wav|flac|aac)$/i.exec(name)
  if (match) return match[0].toLowerCase()
  const mime = String(download?.mimetype || '')
  if (isVideo) return mime.includes('webm') ? '.webm' : '.mp4'
  if (mime.includes('m4a')) return '.m4a'
  if (mime.includes('opus')) return '.opus'
  if (mime.includes('ogg')) return '.ogg'
  return '.mp3'
}

function buildDownloadCaption(
  video: PlayVideo,
  download: any,
  size: number,
  isVideo: boolean,
  asDocument: boolean
) {
  const lines = [`(＾▽＾) *${video.title || download?.title || 'YouTube'}*`, '']
  if (video.author) lines.push(`• Autor: ${video.author}`)
  if (video.duration) lines.push(`• Duración: ${video.duration}`)
  if (video.views) lines.push(`• Vistas: ${video.views}`)
  lines.push(`• Formato: ${download?.format || (isVideo ? 'video' : 'audio')}`)
  lines.push(`• Tamaño: ${formatBytes(size)}`)
  if (download?.provider) lines.push(`• Fuente: ${download.provider}`)
  if (asDocument) lines.push('• Envío: documento')
  lines.push(`• Enlace: ${video.url}`)
  return lines.join('\n')
}

export async function executePlaySelection({
  sock,
  m,
  isVideo,
  asDocument,
}: {
  sock: any
  m: any
  isVideo: boolean
  asDocument: boolean
}) {
  if (!m.quoted) {
    return m.reply('(>_<) Responde al mensaje del resultado con aud o vid.')
  }

  let video = recallPlay(m)
  if (!video) {
    return m.reply('(>_<) No encontré el resultado. Usa play de nuevo.')
  }

  if (!video.title || !video.videoId) {
    try {
      const info = await resolveYouTube(video.url)
      video = { ...video, ...info, url: video.url }
    } catch {}
  }

  const label = isVideo ? 'video' : 'audio'
  const status = await m.reply(
    `(^_^) Descargando ${label}${asDocument ? ' como documento' : ''}...`
  )

  try {
    let buffer: Buffer | undefined
    let download: any = null
    let lastError: any = null

    for await (const source of youtubeDownloadSources(
      video.url,
      isVideo ? 'video' : 'audio',
      'medium'
    )) {
      try {
        buffer = source.buffer?.length
          ? source.buffer
          : source.url
            ? await getBuffer(source.url)
            : undefined
        if (!buffer?.length) throw new Error('No pude descargar el archivo.')
        download = source
        break
      } catch (error) {
        lastError = error
      }
    }

    if (!buffer || !download) {
      throw lastError || new Error('No pude descargar el archivo.')
    }

    await sock.sendMessage(m.chat, { delete: status.key }).catch(() => null)

    const title = video.title || download.title || 'YouTube'
    const extension = extensionFor(download, isVideo)
    const fileName = `${sanitizeFilename(title)}${extension}`
    const mimetype =
      download.mimetype || (isVideo ? 'video/mp4' : 'audio/mpeg')
    const caption = buildDownloadCaption(video, download, buffer.length, isVideo, asDocument)

    if (asDocument) {
      return m.send({
        document: buffer,
        mimetype,
        fileName,
        caption,
      })
    }

    if (isVideo) {
      return m.send({
        video: buffer,
        mimetype,
        fileName,
        caption,
      })
    }

    await m.reply(caption)
    return m.send({
      audio: buffer,
      mimetype,
      fileName,
      ptt: false,
    })
  } catch (error: any) {
    await sock.sendMessage(m.chat, { delete: status.key }).catch(() => null)
    return m.reply(`(x_x) ${error?.message || 'No pude completar la descarga.'}`)
  }
}

export default {
  command: ['play', 'play2', 'playaudio', 'playvideo', 'yt'],
  category: 'dow',
  description: 'Busca en YouTube y muestra opciones de audio o video.',
  usage: '<búsqueda | enlace>',
  example: ['#play Bad Bunny', '#play https://youtu.be/...'],
  async run({ sock, m, args, prefix }: any) {
    const input = args.join(' ').trim()

    if (!input) {
      return m.reply(
        `(>_<) Escribe qué quieres buscar.\nEjemplo: ${prefix || '#'}play Bad Bunny`
      )
    }

    const status = await m.reply('(^_^) Buscando en YouTube...')

    try {
      const video = await resolveYouTube(input)
      await sock.sendMessage(m.chat, { delete: status.key }).catch(() => null)
      return sendPlayCard(m, video)
    } catch (error: any) {
      await sock.sendMessage(m.chat, { delete: status.key }).catch(() => null)
      return m.reply(`(x_x) ${error?.message || 'No pude buscar ese contenido.'}`)
    }
  },
}
