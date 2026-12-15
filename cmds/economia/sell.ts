import { formatCoins } from '../../core/economy.ts'
import { sellCard } from '../../core/gachaActions.ts'
import { cardLabel } from '../../core/gacha.ts'
import { normalizeJid } from '../../core/utils.ts'

export default {
  command: ['sell', 'vender'],
  category: 'economia',
  description: 'Vende una copia de una carta de tu colección.',
  usage: '<id|nombre>',
  example: ['#sell 70873', '#sell Naruto'],
  async run({ m, args }: any) {
    const query = args.join(' ').trim()
    if (!query) return m.reply('(>_<) Indica la carta que quieres vender. Usa #harem para ver tus cartas.')
    const result = sellCard(normalizeJid(m.sender), query)
    if (!result.ok) return m.reply(`(>_<) ${result.error}`)
    return m.reply(
      `💰 Vendiste una copia de ${cardLabel(result.card)}.\n` +
        `➛ Ganaste: *+${formatCoins(result.price)}* TC\n` +
        `➛ Saldo: *${formatCoins(result.account.coins)}* TC`
    )
  },
}
