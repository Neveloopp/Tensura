/*
 * Recupera y reenvía multimedia citado, incluido el de una sola vista.
 * El wrapper original se guarda en core/viewOnce.ts al recibir el mensaje.
 */
export default {
  command: ['ver', 'viewonce', 'vv', 'vo'],
  category: 'owner',
  description: 'Recupera y reenvía una imagen, video, audio, documento o sticker citado.',
  usage: '',
  example: ['#ver (respondiendo a un mensaje de una sola vista)'],
  isOwner: true,
  async run({ m }: any) {
    const quoted = m.quoted
    if (!quoted) {
      return m.reply(
        '(>_<) Responde a una imagen, video, audio, documento o sticker para reenviarlo.'
      )
    }

    const message = quoted.msg || {}
    const mimetype = String(message.mimetype || '')
    const isImage = Boolean(quoted.isImage || /^image\//i.test(mimetype))
    const isVideo = Boolean(quoted.isVideo || quoted.isGif || /^video\//i.test(mimetype))
    const isAudio = Boolean(quoted.isAudio || /^audio\//i.test(mimetype))
    const isSticker = Boolean(quoted.isSticker)
    const isDocument = Boolean(quoted.isDocument || /^(application|text)\//i.test(mimetype))

    if (!isImage && !isVideo && !isAudio && !isSticker && !isDocument) {
      return m.reply(
        '(>_<) El mensaje citado no contiene una imagen, video, audio, documento o sticker.'
      )
    }

    try {
      const buffer = await quoted.download()
      if (!buffer?.length) throw new Error('El archivo citado está vacío.')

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
        `(x_x) No pude recuperar el archivo citado: ${error?.message || 'error desconocido'}`
      )
    }
  },
}
