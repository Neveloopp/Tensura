import { RARITIES } from '../../core/gacha.ts'
import { CARD_PRICES, buyCard, shop } from '../../core/gachaActions.ts'
import { formatCoins, getAccount } from '../../core/economy.ts'
import { normalizeJid } from '../../core/utils.ts'

export default {
  command: ['haremshop', 'waifushop'],
  category: 'economia',
  description: 'Consulta la tienda de personajes o compra uno con monedas.',
  usage: '[página] | buy <id|nombre>',
  example: ['#haremshop', '#haremshop 2', '#haremshop buy 70873'],
  async run({ m, args }: any) {
    const sub = String(args[0] || '').toLowerCase()
    if (sub === 'buy' || sub === 'comprar') {
      const query = args.slice(1).join(' ')
      if (!query) return m.reply('(>_<) Indica el id o nombre del personaje. Ejemplo: #haremshop buy 70873')
      const result = buyCard(normalizeJid(m.sender), query)
      if (!result.ok) return m.reply(`(>_<) ${result.error}`)
      return m.reply(
        `✅ Compraste a *${result.card.name}* por *${formatCoins(result.price)}* TC.` +
          (result.duplicate ? `\n♻️ Duplicado: +${result.shards} fragmentos.` : '') +
          `\n➛ Saldo: *${formatCoins(result.account.coins)}* TC`
      )
    }

    const page = Math.floor(Number(args[0]) || 1)
    const data = await shop(page)
    const lines = [`╭─〔 🛒 HAREM SHOP · ${data.page}/${data.pages} 〕`]
    for (const card of data.cards) {
      lines.push(
        `│ ${RARITIES[card.rarity].icon} ${card.name} · ${card.anime}`,
        `│   ID ${card.id} · Poder ${card.power} · *${formatCoins(CARD_PRICES[card.rarity])}* TC`
      )
    }
    lines.push('╰────────────')
    lines.push(`Tu saldo: *${formatCoins(getAccount(normalizeJid(m.sender)).coins)}* TC`)
    lines.push('Compra: #haremshop buy <id> · Página: #haremshop 2')
    return m.reply(lines.join('\n'))
  },
}
