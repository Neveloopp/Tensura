/*
 * Selección del resultado de play: aud/vid y -doc.
 * Se permite sin prefijo cuando se responde a la tarjeta de play.
 */
import { executePlaySelection } from './play.ts'

export default {
  command: ['aud', 'vid', 'audio', 'video'],
  category: 'dow',
  description: 'Descarga el audio o video del resultado de play.',
  usage: 'aud | vid | aud -doc | vid -doc (respondiendo a la tarjeta)',
  example: ['aud', 'vid -doc'],
  hidden: true,
  async run({ sock, m, command, text }: any) {
    const isVideo = command === 'vid' || command === 'video'
    const asDocument = /(?:^|\s)-doc(?:\s|$)/i.test(String(text || ''))
    return executePlaySelection({ sock, m, isVideo, asDocument })
  },
}
