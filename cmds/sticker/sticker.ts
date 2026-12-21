/*
 * Sticker normal y sticker con audio (-aud).
 */
import fs from 'fs'
import botConfig from '../../settings.ts'
import { createStickerBuffer, probeDuration } from '../../core/exif.ts'
import { sendAudioSticker } from '../../core/audioSticker.ts'
import { albumForMessage } from '../../core/album.ts'
import { sendStickerPack } from '../../core/stickerPack.ts'
import { downloadRawMedia } from '../../core/message.ts'
import { createProgress } from '../../core/progress.ts'
import { getStickerMeta } from '../../core/system/database.ts'
import {
  extensionFromMime,
  messageType,
  removeFile,
  tempFile,
  unwrapMessage,
} from '../../core/utils.ts'

type StickerSource = {
  raw: any
  msg: any
  mimetype: string
  isVideo: boolean
  download: () => Promise<Buffer>
}

const albumLocks = new Map<string, number>()
const ALBUM_LOCK_MS = 60_000
const ALBUM_WAIT_MS = 2_800
const ALBUM_POLL_MS = 120
const ALBUM_SETTLE_MS = 350

function sleep(ms: number) {
  return new Promise<void>(resolve => setTimeout(resolve, ms))
}

function currentAlbumMessages(quoted: any, m: any): any[] {
  const parentId = String(quoted?.albumParentId || m.albumParentId || '')
  if (parentId) {
    const items = albumForMessage(parentId)
    if (items.length) return items
  }
  if (quoted?.album?.length) return quoted.album
  if (m.album?.length) return m.album
  return []
}

export async function resolveAlbumMessages(m: any, quoted: any, withAudio: boolean): Promise<any[]> {
  const parentId = String(quoted?.albumParentId || m.albumParentId || '')
  let items = currentAlbumMessages(quoted, m)
  if (withAudio || !parentId) return items

  // Los hijos de un álbum pueden llegar en upserts separados; espera breve a que se completen.
  const started = Date.now()
  let lastCount = items.length
  let lastChange = started
  while (Date.now() - started < ALBUM_WAIT_MS) {
    await sleep(ALBUM_POLL_MS)
    items = currentAlbumMessages(quoted, m)
    const now = Date.now()
    if (items.length !== lastCount) {
      lastCount = items.length
      lastChange = now
    }
    if (items.length > 1 && now - lastChange >= ALBUM_SETTLE_MS) break
  }
  return items
}

function claimAlbum(parentId: string): boolean {
  const now = Date.now()
  for (const [id, until] of albumLocks) {
    if (until <= now) albumLocks.delete(id)
  }
  if (!parentId) return true
  const until = albumLocks.get(parentId) || 0
  if (until > now) return false
  albumLocks.set(parentId, now + ALBUM_LOCK_MS)
  return true
}

function shortError(error: any) {
  const raw = String(error?.message || 'error desconocido')
  if (/resource temporarily unavailable/i.test(raw)) {
    return 'FFmpeg no pudo procesar el video por falta de recursos. Intenta de nuevo o usa un video más corto.'
  }
  const lines = raw
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean)
  const useful = lines.filter(line =>
    /error|failed|invalid|unsupported|no such|cannot|too (large|short)|conversion|reinitializing/i.test(line)
  )
  return (useful.length ? useful : lines).slice(-3).join(' | ').slice(0, 400) || raw.slice(0, 400)
}

function buildSource(raw: any, sock: any): StickerSource | null {
  if (!raw?.message) return null
  const message = unwrapMessage(raw.message)
  const type = messageType(message)
  const msg = type ? message?.[type] : null
  const mimetype = String(msg?.mimetype || '')
  const isVideo = type === 'videoMessage' || /^video\//i.test(mimetype)
  const isImage = type === 'imageMessage' || /^image\//i.test(mimetype)
  if (!isImage && !isVideo) return null

  return {
    raw,
    msg,
    mimetype,
    isVideo,
    download: () => downloadRawMedia(raw, sock),
  }
}

export default {
  command: ['sticker', 's', 'stiker'],
  category: 'sticker',
  description: 'Convierte imágenes o videos en stickers. Usa -aud para incluir el audio del video.',
  usage: '[-aud]',
  example: ['#s (respondiendo a una imagen/video)', '#s -aud (respondiendo a un video)'],
  async run({ sock, m, args, text }: any) {
    const quoted = m.quoted
    const withAudio = /(?:^|\s)-aud(?:\s|$)/i.test(`${text || ''} ${m.text || ''} ${args.join(' ')}`)

    if (!quoted && m.albumParentId && !claimAlbum(m.albumParentId)) return

    const replyTarget = quoted
      ? { key: quoted.key, message: quoted.message, participant: quoted.key?.participant }
      : { key: m.raw?.key || m.key, message: m.message, participant: m.key?.participant }

    const albumMessages = await resolveAlbumMessages(m, quoted, withAudio)

    const sources: StickerSource[] = []
    if (albumMessages.length) {
      for (const raw of albumMessages) {
        const source = buildSource(raw, sock)
        if (source) sources.push(source)
      }
    } else {
      const fallbackRaw = quoted?.raw || (quoted ? { key: quoted.key, message: quoted.message } : m.raw)
      const source = fallbackRaw ? buildSource(fallbackRaw, sock) : null
      if (source) sources.push(source)
    }

    if (!sources.length) {
      return m.reply('(>_<) Envía una imagen o video con el comando, o responde a uno.')
    }

    if (withAudio && !sources.some(source => source.isVideo)) {
      return m.reply('(>_<) Responde a un video con #s -aud para crear un sticker con audio.')
    }

    const total = sources.length
    const metadata = getStickerMeta(m.sender)
    const stickerMetadata = {
      packname: metadata.pack || botConfig.sticker.pack,
      author: metadata.author || botConfig.sticker.author,
      emojis: metadata.emojis || botConfig.sticker.emojis,
    }

    let progress: any = null
    let completed = 0
    const failures: string[] = []
    const packMode = albumMessages.length > 1 && !withAudio
    const packStickers: Buffer[] = []

    try {
      progress = await createProgress(sock, m.chat, {
        title: 'Descargando',
        body: total > 1 ? `Obteniendo ${total} archivos...` : 'Obteniendo el archivo...',
        description: 'Creando sticker',
      })

      for (let index = 0; index < sources.length; index++) {
        const source = sources[index]
        const position = total > 1 ? ` (${index + 1}/${total})` : ''
        let input = ''
        let output = ''
        let audioOutput = ''

        try {
          await progress.step({
            title: 'Descargando',
            body: `Obteniendo el archivo${position}...`,
          })

          const buffer = await source.download()
          if (!buffer?.length) throw new Error('El archivo está vacío.')

          input = tempFile(
            'sticker-input',
            extensionFromMime(source.mimetype, source.isVideo ? '.mp4' : '.jpg')
          )
          fs.writeFileSync(input, buffer)

          if (withAudio && source.isVideo) {
            await progress.step({
              title: 'Analizando video',
              body: `Midiendo la duración y preparando el audio${position}...`,
            })

            const duration = await probeDuration(input, botConfig.sticker.audioMaxSeconds)
            output = tempFile('sticker-output', '.webp')
            audioOutput = tempFile('sticker-audio', '.ogg')

            await progress.step({
              title: 'Preparando sticker con audio',
              body: `Convirtiendo el video y extrayendo la pista de audio${position}...`,
            })

            await sendAudioSticker({
              sock,
              chat: m.chat,
              inputPath: input,
              outputPath: output,
              audioPath: audioOutput,
              maxSeconds: botConfig.sticker.audioMaxSeconds,
              metadata: stickerMetadata,
              duration,
              quoted: replyTarget,
            })
          } else {
            await progress.step({
              title: source.isVideo ? 'Convirtiendo video' : 'Convirtiendo imagen',
              body: source.isVideo
                ? `Creando el sticker animado${position}...`
                : `Ajustando la imagen a 512×512${position}...`,
            })

            const sticker = await createStickerBuffer(
              {
                mimetype: source.mimetype || (source.isVideo ? 'video/mp4' : 'image/jpeg'),
                data: buffer,
              },
              stickerMetadata
            )

            if (packMode) {
              packStickers.push(sticker)
              await progress.step({
                title: 'Preparando pack',
                body: `Añadiendo sticker al pack${position}...`,
              })
            } else {
              await progress.step({
                title: 'Enviando sticker',
                body: `Enviando el sticker al chat${position}...`,
              })

              await m.send({ sticker }, { quoted: replyTarget })
            }
          }

          completed += 1
        } catch (error: any) {
          failures.push(`${total > 1 ? `${index + 1}/${total}: ` : ''}${shortError(error)}`)
        } finally {
          removeFile(input)
          removeFile(output)
          removeFile(audioOutput)
        }
      }

      if (packMode && packStickers.length) {
        await progress.step({
          title: 'Enviando pack',
          body: `Subiendo el pack de ${packStickers.length} stickers...`,
        })
        await sendStickerPack(
          sock,
          m.chat,
          {
            stickers: packStickers,
            cover: packStickers[0],
            name: stickerMetadata.packname,
            publisher: stickerMetadata.author,
            emojis: stickerMetadata.emojis,
          },
          { quoted: replyTarget }
        )
      }

      if (failures.length) {
        const summary =
          total > 1
            ? `(>_<) Convertí ${completed}/${total} archivos.`
            : '(x_x) No pude crear el sticker.'
        await progress?.fail?.(summary)
        return m.reply(
          [summary, ...failures.slice(0, 5).map(failure => `• ${failure}`)].join('\n')
        )
      }

      await progress.done({
        title: 'Listo',
        body:
          packMode && packStickers.length
            ? `Pack con ${packStickers.length} stickers enviado.`
            : total > 1
              ? `${completed} stickers enviados.`
              : 'Sticker creado.',
        description:
          packMode && packStickers.length
            ? 'Pack de stickers creado'
            : total > 1
              ? 'Stickers creados'
              : 'Sticker creado',
      })
      return
    } catch (error: any) {
      const message = shortError(error)
      await progress?.fail(message)
      return m.reply(`(x_x) No pude crear el sticker: ${message}`)
    }
  },
}
