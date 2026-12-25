/*
 * TikTok: video o audio (API SnapTik de Raylais).
 */
import fs from 'fs'
import { formatBytes, getBuffer, raylais } from '../../core/downloader.ts'
import { extractAudioMp3 } from '../../core/exif.ts'
import { removeFile, sanitizeFilename, tempFile } from '../../core/utils.ts'

function formatNumber(value: any) {
  const number = Number(value || 0)
  return number ? number.toLocaleString('es-ES') : '0'
}

function extractTiktokUrl(input: any) {
  const match = String(input || '').match(
    /(?<![a-z0-9@._\-/])(?:https?:\/\/)?(?:[a-z0-9-]+\.)*tiktok\.com\/[^\s]+/i
  )
  if (!match) return ''
  const token = match[0].replace(/[),.;!?]+$/g, '')
  const normalized = /^https?:\/\//i.test(token) ? token : `https://${token}`
  try {
    const parsed = new URL(normalized)
    const host = parsed.hostname.toLowerCase()
    if (host !== 'tiktok.com' && !host.endsWith('.tiktok.com')) return ''
    return parsed.toString()
  } catch {
    return ''
  }
}

function mediaUrl(value: any) {
  const url = String(value || '').trim()
  return /^https?:\/\//i.test(url) ? url : ''
}

function mediaUrls(...values: any[]) {
  const urls: string[] = []
  for (const value of values) {
    const url = mediaUrl(value)
    if (url && !urls.includes(url)) urls.push(url)
  }
  return urls
}

function photoUrl(value: any) {
  if (typeof value === 'string') return mediaUrl(value)
  return mediaUrl(value?.url || value?.image || value?.src || value?.download_url)
}

function apiError(json: any) {
  const error = json?.error
  if (typeof error === 'string' && error.trim()) return error.trim()
  if (error && typeof error === 'object') {
    const message = error.message || error.error
    if (typeof message === 'string' && message.trim()) return message.trim()
  }
  if (typeof json?.message === 'string' && json.message.trim()) return json.message.trim()
  return ''
}

function snapTikError(error: any) {
  const raw = String(error?.message || '').trim()
  const status = Number(
    error?.status ||
      error?.response?.status ||
      raw.match(/(?:status code|HTTP)\s*(\d{3})/i)?.[1] ||
      0
  )
  if (status === 400) return 'El enlace de TikTok no es válido o está incompleto.'
  if (status === 404) return 'SnapTik no encontró enlaces de descarga para este TikTok.'
  if (status === 429) return 'SnapTik está limitando las solicitudes. Inténtalo de nuevo en unos minutos.'
  if (status === 502) return 'SnapTik no pudo conectar con TikTok o recibió una respuesta inválida.'
  if (status === 504) return 'SnapTik tardó demasiado en responder. Inténtalo de nuevo.'
  return raw || 'No pude descargar el video.'
}

async function downloadFirst(urls: string[]) {
  let lastError: any = null
  for (const url of urls) {
    try {
      return { buffer: await getBuffer(url), url }
    } catch (error) {
      lastError = error
    }
  }
  throw lastError || new Error('La API no devolvió un enlace de descarga.')
}

function buildCaption(data: any, extraLines: string[]) {
  const title = data.title || data.description || 'TikTok'
  const author = data.author?.nickname || data.author?.username || data.author?.name || 'Desconocido'
  const usernameRaw = data.author?.username || data.author?.unique_id || ''
  const username = usernameRaw ? `@${String(usernameRaw).replace(/^@/, '')}` : ''
  const stats = data.stats || {}

  return [
    `(＾▽＾) *${String(title).slice(0, 150)}*`,
    '',
    `• Autor: ${author} ${username}`.trim(),
    `• Vistas: ${formatNumber(stats.plays)}`,
    `• Likes: ${formatNumber(stats.likes)}`,
    `• Comentarios: ${formatNumber(stats.comments)}`,
    `• Compartidos: ${formatNumber(stats.shares)}`,
    ...extraLines,
  ].join('\n')
}

export default {
  command: ['tiktok', 'tt', 'tiktokaudio', 'tta'],
  category: 'dow',
  description: 'Descarga videos o audio de TikTok.',
  usage: '<enlace>',
  example: ['#tiktok https://vm.tiktok.com/...', '#tta https://vm.tiktok.com/...'],
  async run({ sock, m, args, command, text }: any) {
    const url = extractTiktokUrl([text, ...args].join(' '))
    if (!url) {
      return m.reply('(>_<) Envíame un enlace válido de TikTok.')
    }

    const audioOnly =
      ['tiktokaudio', 'tta'].includes(command) || /(?:^|\s)(-aud|audio)(?:\s|$)/i.test(text)

    const status = await m.reply('(^_^) Obteniendo datos de TikTok...')

    try {
      const json = await raylais('/api/snaptik', { url })
      if (!json?.success || !json?.data) {
        throw new Error(apiError(json) || 'No pude obtener información del video.')
      }

      const data = json.data
      const downloads = data.downloads || {}
      const videoLinks = mediaUrls(downloads.no_watermark, downloads.watermark)
      const audioLinks = mediaUrls(downloads.mp3, data.audio)
      const photos = Array.isArray(data.photos)
        ? mediaUrls(...data.photos.map(photoUrl)).slice(0, 10)
        : []

      if (!audioOnly && photos.length) {
        await sock.sendMessage(m.chat, { delete: status.key }).catch(() => null)
        const caption = buildCaption(data, [`• Fotos: ${photos.length}`])
        for (let index = 0; index < photos.length; index++) {
          const buffer = await getBuffer(photos[index])
          await m.send({
            image: buffer,
            caption: index === 0 ? caption : '',
          })
        }
        return
      }

      let buffer: Buffer
      let mimetype = 'audio/mpeg'

      if (audioOnly) {
        try {
          const audio = await downloadFirst(audioLinks)
          buffer = audio.buffer
          mimetype = /\.m4a(\?|$)/i.test(audio.url) ? 'audio/mp4' : 'audio/mpeg'
        } catch (audioError) {
          if (!videoLinks.length) throw audioError

          const video = await downloadFirst(videoLinks)
          const input = tempFile('tiktok-audio-input', '.mp4')
          const output = tempFile('tiktok-audio-output', '.mp3')
          fs.writeFileSync(input, video.buffer)

          try {
            const extracted = await extractAudioMp3(input, output)
            buffer = extracted.buffer
          } finally {
            removeFile(input)
            removeFile(output)
          }
        }
      } else {
        if (!videoLinks.length) {
          throw new Error('La API no devolvió un enlace de video de TikTok.')
        }
        buffer = (await downloadFirst(videoLinks)).buffer
      }

      await sock.sendMessage(m.chat, { delete: status.key }).catch(() => null)

      const caption = buildCaption(data, [`• Tamaño: ${formatBytes(buffer.length)}`])
      const title = sanitizeFilename(data.title || data.description || 'TikTok')

      if (audioOnly) {
        await m.reply(caption)
        return m.send({
          audio: buffer,
          mimetype,
          fileName: `${title}.${mimetype === 'audio/mp4' ? 'm4a' : 'mp3'}`,
          ptt: false,
        })
      }

      return m.send({
        video: buffer,
        mimetype: 'video/mp4',
        fileName: `${title}.mp4`,
        caption,
      })
    } catch (error: any) {
      await sock.sendMessage(m.chat, { delete: status.key }).catch(() => null)
      return m.reply(`(x_x) ${snapTikError(error)}`)
    }
  },
}
