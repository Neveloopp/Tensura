/*
 * Sticker normal y sticker con audio (-aud).
 */
import fs from 'fs'
import botConfig from '../../settings.ts'
import { createStickerBuffer, probeDuration } from '../../core/exif.ts'
import { sendAudioSticker } from '../../core/audioSticker.ts'
import { createProgress } from '../../core/progress.ts'
import { getStickerMeta } from '../../core/system/database.ts'
import { extensionFromMime, removeFile, tempFile } from '../../core/utils.ts'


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

export default {
  command: ['sticker', 's', 'stiker'],
  category: 'sticker',
  description: 'Convierte imágenes o videos en stickers. Usa -aud para incluir el audio del video.',
  usage: '[-aud]',
  example: ['#s (respondiendo a una imagen/video)', '#s -aud (respondiendo a un video)'],
  async run({ sock, m, args, text }: any) {
    const quoted = m.quoted
    const direct = ['imageMessage', 'videoMessage', 'documentMessage'].includes(m.mtype) ? m : null
    const source = quoted || direct

    if (!source) {
      return m.reply('(>_<) Envía una imagen o video con el comando, o responde a uno.')
    }

    const replyTarget = quoted
      ? { key: quoted.key, message: quoted.message, participant: quoted.key?.participant }
      : { key: m.raw?.key || m.key, message: m.message, participant: m.key?.participant }

    const message = quoted?.msg || m.msg
    const mimetype = String(message?.mimetype || '')
    const isVideo = quoted
      ? Boolean(quoted.isVideo || quoted.isGif)
      : m.mtype === 'videoMessage' || /video/i.test(mimetype)

    const withAudio = /(?:^|\s)-aud(?:\s|$)/i.test(`${text || ''} ${m.text || ''} ${args.join(' ')}`)

    if (withAudio && !isVideo) {
      return m.reply('(>_<) Responde a un video con #s -aud para crear un sticker con audio.')
    }

    let input = ''
    let output = ''
    let audioOutput = ''
    let progress: any = null

    try {
      progress = await createProgress(sock, m.chat, {
        title: 'Descargando',
        body: 'Obteniendo el archivo...',
        description: 'Creando sticker',
      })

      const download = quoted?.download ? quoted.download : m.download
      const buffer = await download()
      if (!buffer?.length) throw new Error('No pude descargar el archivo.')

      input = tempFile('sticker-input', extensionFromMime(mimetype, isVideo ? '.mp4' : '.jpg'))
      fs.writeFileSync(input, buffer)

      const meta = getStickerMeta(m.sender)
      const metadata = {
        packname: meta.pack || botConfig.sticker.pack,
        author: meta.author || botConfig.sticker.author,
        emojis: meta.emojis || botConfig.sticker.emojis,
      }

      if (withAudio) {
        await progress.step({
          title: 'Analizando video',
          body: 'Midiendo la duración y preparando el audio...',
        })

        const duration = await probeDuration(input, botConfig.sticker.audioMaxSeconds)
        output = tempFile('sticker-output', '.webp')
        audioOutput = tempFile('sticker-audio', '.ogg')

        await progress.step({
          title: 'Preparando sticker con audio',
          body: 'Convirtiendo el video y extrayendo la pista de audio...',
        })

        await sendAudioSticker({
          sock,
          chat: m.chat,
          inputPath: input,
          outputPath: output,
          audioPath: audioOutput,
          maxSeconds: botConfig.sticker.audioMaxSeconds,
          metadata,
          duration,
          quoted: replyTarget,
        })

        await progress.done({
          title: 'Listo',
          body: 'Sticker con audio enviado.',
          description: 'Sticker con audio listo',
        })
        return
      }

      await progress.step({
        title: isVideo ? 'Convirtiendo video' : 'Convirtiendo imagen',
        body: isVideo ? 'Creando el sticker animado...' : 'Ajustando la imagen a 512×512...',
      })

      const sticker = await createStickerBuffer(
        { mimetype: mimetype || (isVideo ? 'video/mp4' : 'image/jpeg'), data: buffer },
        metadata
      )

      await progress.step({
        title: 'Enviando sticker',
        body: 'Enviando el sticker al chat...',
      })

      await m.send({ sticker }, { quoted: replyTarget })
      await progress.done({
        title: 'Listo',
        body: 'Sticker creado.',
        description: 'Sticker creado',
      })
      return
    } catch (error: any) {
      const message = shortError(error)
      await progress?.fail(message)
      return m.reply(`(x_x) No pude crear el sticker: ${message}`)
    } finally {
      removeFile(input)
      removeFile(output)
      removeFile(audioOutput)
    }
  },
}
