import { unoHistory } from '../../core/unoStats.ts'
import { jidNumber } from '../../core/utils.ts'

export default {
  command: ['unohistory', 'unohistorial'],
  category: 'juegos',
  description: 'Muestra las últimas partidas de UNO terminadas en el grupo.',
  usage: '[cantidad]',
  groupOnly: true,
  example: ['#unohistory', '#unohistory 5'],
  async run({ m, args }: any) {
    const history = unoHistory(m.chat, Number(args[0]) || 10)
    if (!history.length) return m.reply('(>_<) Todavía no hay partidas de UNO terminadas en este grupo.')
    const lines = ['╭─〔 🃏 HISTORIAL UNO 〕']
    history.forEach((item, index) => {
      const date = new Date(item.at).toLocaleString('es-ES', { hour12: false })
      lines.push(`│ ${index + 1}. ${item.winnerName || jidNumber(item.winner)} · ${item.playerCount} jugadores`)
      lines.push(`│    ↳ ${date}`)
    })
    lines.push('╰────────────')
    return m.reply(lines.join('\n'))
  },
}
