import { unoStats } from '../../core/unoStats.ts'
import { getTarget } from '../../core/group.ts'
import { jidNumber, normalizeJid } from '../../core/utils.ts'

export default {
  command: ['unostats'],
  category: 'juegos',
  description: 'Consulta tus estadísticas o las de otro jugador de UNO.',
  usage: '[@usuario]',
  example: ['#unostats', '#unostats @usuario'],
  async run({ sock, m, args }: any) {
    const target = (await getTarget(sock, m, args))?.jid || normalizeJid(m.sender)
    const stats = unoStats(target)
    if (!stats) return m.reply('(>_<) No pude consultar esas estadísticas.')
    if (!stats.games) {
      return m.reply(`@${jidNumber(target)} todavía no ha terminado ninguna partida de UNO.`, {
        mentions: [target],
      })
    }
    return m.reply(
      [
        `🃏 *Estadísticas de UNO*`,
        `➛ Jugador: @${jidNumber(target)}`,
        `➛ Partidas: *${stats.games}*`,
        `➛ Victorias: *${stats.wins}*`,
        `➛ Derrotas: *${stats.losses}*`,
        `➛ Tasa de victoria: *${stats.winRate.toFixed(1)}%*`,
      ].join('\n'),
      { mentions: [target] }
    )
  },
}
