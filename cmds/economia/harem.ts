import { RARITIES } from '../../core/gacha.ts'
import { harem } from '../../core/gachaActions.ts'
import { normalizeJid } from '../../core/utils.ts'

export default {
  command: ['harem', 'waifus'],
  category: 'economia',
  description: 'Muestra tu colección de personajes y su poder total.',
  usage: '[usuario]',
  example: ['#harem'],
  async run({ m }: any) {
    const data = harem(normalizeJid(m.sender))
    if (!data.owned.length) {
      return m.reply('Tu harén está vacío. Usa #rollwaifu y #claim, o compra en #haremshop.')
    }
    const lines = ['╭─〔 🌸 TU HARÉN 〕']
    lines.push(`│ Personajes únicos: *${data.unique}*`)
    lines.push(`│ Copias totales: *${data.copies}*`)
    lines.push(`│ Poder total: *${data.power}*`)
    lines.push(`│ Carta activa: ${data.active ? data.active.name : 'ninguna'}`)
    lines.push('├────────────')
    for (const item of data.owned.slice(0, 40)) {
      const active = item.card.id === data.account.activeCard ? ' ✦' : ''
      lines.push(
        `│ ${RARITIES[item.card.rarity].icon} ${item.card.name}${active} ×${item.count} · ${item.card.anime}`
      )
    }
    if (data.owned.length > 40) lines.push(`│ … y ${data.owned.length - 40} más.`)
    lines.push('╰────────────')
    return m.reply(lines.join('\n'))
  },
}
