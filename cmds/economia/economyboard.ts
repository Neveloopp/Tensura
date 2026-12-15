import {
  formatCoins,
  topWealth,
  totalWealth,
} from '../../core/economy.ts'
import { jidNumber } from '../../core/utils.ts'

export default {
  command: ['economyboard', 'baltop', 'toprico'],
  category: 'economia',
  description: 'Ranking por riqueza total, incluyendo cartera y banco.',
  usage: '[cantidad]',
  example: ['#economyboard', '#economyboard 15'],
  async run({ m, args }: any) {
    const limit = Math.max(1, Math.min(25, Math.floor(Number(args[0]) || 10)))
    const top = topWealth(limit)
    if (!top.length) return m.reply('(>_<) Todavía nadie tiene monedas.')
    const lines = ['╭─〔 🏦 RANKING DE RIQUEZA 〕']
    top.forEach((account, index) => {
      const name = account.name || jidNumber(account.id)
      lines.push(
        `│ ${index + 1}. ${name} · *${formatCoins(totalWealth(account))}* TC`,
        `│    ↳ Cartera ${formatCoins(account.coins)} · Banco ${formatCoins(account.bank)}`
      )
    })
    lines.push('╰────────────')
    return m.reply(lines.join('\n'))
  },
}
