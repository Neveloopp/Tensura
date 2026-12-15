import { topHarems } from '../../core/gachaActions.ts'
import { jidNumber } from '../../core/utils.ts'

export default {
  command: ['haremtop', 'topwaifu'],
  category: 'economia',
  description: 'Ranking de los harenes con más personajes y poder.',
  usage: '[cantidad]',
  example: ['#haremtop', '#haremtop 15'],
  async run({ m, args }: any) {
    const limit = Math.max(1, Math.min(25, Math.floor(Number(args[0]) || 10)))
    const top = topHarems(limit)
    if (!top.length) return m.reply('(>_<) Todavía nadie tiene personajes.')
    const lines = ['╭─〔 🏆 TOP HARENES 〕']
    top.forEach((item, index) => {
      const name = item.account.name || jidNumber(item.account.id)
      lines.push(
        `│ ${index + 1}. ${name} · *${item.unique}* únicos · ${item.copies} copias · Poder ${item.power}`
      )
    })
    lines.push('╰────────────')
    return m.reply(lines.join('\n'))
  },
}
