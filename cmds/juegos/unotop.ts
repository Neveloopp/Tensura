import { unoTop } from '../../core/unoStats.ts'
import { jidNumber } from '../../core/utils.ts'

export default {
  command: ['unotop', 'topuno'],
  category: 'juegos',
  description: 'Ranking global de jugadores de UNO por victorias.',
  usage: '[cantidad]',
  example: ['#unotop', '#unotop 15'],
  async run({ m, args }: any) {
    const limit = Math.max(1, Math.min(25, Math.floor(Number(args[0]) || 10)))
    const top = unoTop(limit)
    if (!top.length) return m.reply('(>_<) Todavía no hay estadísticas de UNO.')
    const lines = ['╭─〔 🏆 TOP UNO 〕']
    top.forEach((user, index) => {
      const name = user.name || jidNumber(user.jid)
      lines.push(`│ ${index + 1}. ${name} · *${user.wins}* victorias · ${user.games} partidas`)
    })
    lines.push('╰────────────')
    return m.reply(lines.join('\n'))
  },
}
