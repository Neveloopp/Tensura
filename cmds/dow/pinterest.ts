/*
 * Pinterest: descarga un pin o busca imágenes.
 */
import { sendMediaAlbum } from '../../core/album.ts'
import { evogb, formatBytes, getBuffer } from '../../core/downloader.ts'
import { extractUrl, sanitizeFilename } from '../../core/utils.ts'

function isPinterestUrl(value: string) {
  return /^https?:\/\/(?:www\.)?(?:pinterest\.[a-z.]+|pin\.it)\//i.test(value)
}

export default {
  command: ['pinterest', 'pin'],
  category: 'dow',
  description: 'Descarga un pin o busca imágenes en Pinterest.',
  usage: '<enlace | búsqueda>',
  example: ['#pinterest https://pin.it/...', '#pinterest gatos aesthetic'],
  async run({ sock, m, args, text }: any) {
    const input = args.join(' ').trim()
    if (!input) return m.reply('(>_<) Envíame un enlace o una búsqueda de Pinterest.')

    const url = extractUrl(input)

    if (url && isPinterestUrl(url)) {
      const status = await m.reply('(^_^) Descargando pin...')
      try {
        const json = await evogb('/dl/pinterest', { url })
        const data = json?.data
        if (!json?.status || !data?.dl) throw new Error('No pude obtener el contenido del pin.')

        const links = (Array.isArray(data.dl) ? data.dl : [data.dl]).filter(Boolean)
        const type = String(data.type || '').toLowerCase()
        const media: any[] = []
        let totalBytes = 0
        const failures: string[] = []

        for (let index = 0; index < links.length; index++) {
          const link = links[index]
          try {
            const buffer = await getBuffer(link)
            totalBytes += buffer.length
            const isVideo =
              type === 'video' || /\.(?:mp4|mov|webm)(?:\?|$)/i.test(String(link))
            const item: any = isVideo
              ? {
                  video: buffer,
                  mimetype: 'video/mp4',
                  fileName: `${sanitizeFilename(data.title || 'pinterest')}-${index + 1}.mp4`,
                }
              : { image: buffer }
            media.push(item)
          } catch (error: any) {
            failures.push(`• Archivo ${index + 1}: ${error?.message || 'no se pudo descargar'}`)
          }
        }

        if (!media.length) throw new Error('No pude descargar el contenido del pin.')

        await sock.sendMessage(m.chat, { delete: status.key }).catch(() => null)

        const caption = [
          `(＾▽＾) *${data.title || 'Pinterest'}*`,
          '',
          `• Autor: ${data.author || 'Desconocido'}`,
          data.username ? `• Usuario: @${data.username}` : '',
          `• Archivos: ${media.length}`,
          `• Tamaño: ${formatBytes(totalBytes)}`,
        ]
          .filter(Boolean)
          .join('\n')

        media[0].caption = caption
        await sendMediaAlbum(sock, m.chat, media)
        if (failures.length) {
          await m.reply(
            [`(>_<) Algunos archivos no se pudieron descargar:`, ...failures.slice(0, 5)].join('\n')
          )
        }
        return
      } catch (error: any) {
        await sock.sendMessage(m.chat, { delete: status.key }).catch(() => null)
        return m.reply(`(x_x) ${error?.message || 'No pude descargar el pin.'}`)
      }
    }

    const query = input
    const status = await m.reply(`(^_^) Buscando *${query}* en Pinterest...`)

    try {
      const json = await evogb('/search/pinterest', { query })
      const list = Array.isArray(json?.data)
        ? json.data.filter((item: any) => item && (item.hd || item.mini))
        : []

      if (!json?.status || !list.length) throw new Error('No encontré imágenes para esa búsqueda.')

      await sock.sendMessage(m.chat, { delete: status.key }).catch(() => null)

      const selected = list.slice(0, 5)
      const media: any[] = []
      const failures: string[] = []

      for (let index = 0; index < selected.length; index++) {
        const item = selected[index]
        const imageUrl = item.hd || item.mini
        try {
          const buffer = await getBuffer(imageUrl)
          media.push({ image: buffer })
        } catch (error: any) {
          failures.push(`• Imagen ${index + 1}: ${error?.message || 'no se pudo descargar'}`)
        }
      }

      if (!media.length) throw new Error('No pude descargar las imágenes de esa búsqueda.')

      media[0].caption = `(＾▽＾) *Pinterest*\n\n• Búsqueda: ${query}\n• Mostrando: ${media.length}`
      await sendMediaAlbum(sock, m.chat, media)
      if (failures.length) {
        await m.reply(
          [`(>_<) Algunas imágenes no se pudieron descargar:`, ...failures.slice(0, 5)].join('\n')
        )
      }

      return
    } catch (error: any) {
      await sock.sendMessage(m.chat, { delete: status.key }).catch(() => null)
      return m.reply(`(x_x) ${error?.message || 'No pude buscar en Pinterest.'}`)
    }
  },
}
