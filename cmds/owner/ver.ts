/*
 * Recupera y reenvía multimedia citado, incluido el de una sola vista.
 * El wrapper original se guarda en core/viewOnce.ts al recibir el mensaje.
 */
import { downloadRawMedia } from '../../core/message.ts'
import { messageType, unwrapMessage } from '../../core/utils.ts'

export default {
  command: ['ver', 'viewonce', 'vv', 'vo'],
  category: 'owner',
  description: 'Recupera y reenvía una imagen, video, audio, documento o sticker citado.',
  usage: '',
  isOwner: true,
  example: ['#ver (respondiendo a un mensaje de una sola vista)'],
  async run({ sock, m }: any) {
    const quoted = m.quoted
    if (!quoted) {
      return m.reply(
        '(>_<) Responde a una imagen, video, audio, documento o sticker para reenviarlo.'
      )
    }

    const inner = unwrapMessage(quoted.message)
    const mtype = String(quoted.mtype || messageType(inner) || '')
    const message = quoted.msg || (mtype ? inner?.[mtype] : null) || {}
    const mimetype = String(message.mimetype || '')
    const isImage = mtype === 'imageMessage' || Boolean(quoted.isImage || /^image\//i.test(mimetype))
    const isVideo =
      mtype === 'videoMessage' ||
      Boolean(quoted.isVideo || quoted.isGif || /^video\//i.test(mimetype))
    const isAudio = mtype === 'audioMessage' || Boolean(quoted.isAudio || /^audio\//i.test(mimetype))
    const isSticker = mtype === 'stickerMessage' || Boolean(quoted.isSticker)
    const isDocument = Boolean(
      quoted.isDocument || mtype === 'documentMessage' || /^(application|text)\//i.test(mimetype)
    )

    if (!isImage && !isVideo && !isAudio && !isSticker && !isDocument) {
      return m.reply(
        '(>_<) El mensaje citado no contiene una imagen, video, audio, documento o sticker.'
      )
    }

    let buffer: Buffer | null = null
    let lastError: any = null
    const candidates = [
      quoted.raw,
      {
        key: quoted.key,
        message: quoted.message,
      },
    ].filter(Boolean)

    for (const raw of candidates) {
      try {
        const data = await downloadRawMedia(raw, sock)
        if (data?.length) {
          buffer = data
          break
        }
      } catch (error: any) {
        lastError = error
      }
    }

    if (!buffer) {
      try {
        buffer = await quoted.download()
      } catch (error: any) {
        lastError = error
      }
    }

    if (!buffer?.length) {
      return m.reply(
        `(x_x) No pude recuperar el archivo citado: ${
          lastError?.message || 'el archivo está vacío o ya no está disponible'
        }`
      )
    }

    try {
      if (isImage) return m.send({ image: buffer })
      if (isVideo) {
        return m.send({
          video: buffer,
          mimetype: mimetype || 'video/mp4',
          gifPlayback: Boolean(quoted.isGif || message.gifPlayback),
        })
      }
      if (isAudio) {
        return m.send({
          audio: buffer,
          mimetype: mimetype || 'audio/ogg; codecs=opus',
          ptt: Boolean(message.ptt),
        })
      }
      if (isSticker) return m.send({ sticker: buffer })

      return m.send({
        document: buffer,
        mimetype: mimetype || 'application/octet-stream',
        fileName: message.fileName || message.title || 'archivo',
      })
    } catch (error: any) {
      return m.reply(
        `(x_x) No pude reenviar el archivo citado: ${error?.message || 'error desconocido'}`
      )
    }
  },
}
