import { RARITIES } from '../../core/gacha.ts'
import { spawnCard } from '../../core/gachaActions.ts'
import { normalizeJid } from '../../core/utils.ts'

export default {
  command: ['rollwaifu', 'roll'],
  category: 'economia',
  description: 'Invoca un personaje aleatorio para que alguien lo reclame.',
  usage: '[nombre o id]',
  example: ['#rollwaifu', '#rollwaifu Naruto'],
  async run({ m, args }: any) {
    const result = await spawnCard(m.chat, normalizeJid(m.sender), args.join(' '))
    if (!result.ok) return m.reply(`(>_<) ${result.error}`)
    const { card } = result
    const caption = [
      '🌸 *¡Un personaje apareció!*',
      '',
      `${RARITIES[card.rarity].icon} *${card.name}*`,
      `➛ Anime: ${card.anime}`,
      `➛ Rareza: ${RARITIES[card.rarity].label}`,
      `➛ Poder: ${card.power}`,
      '',
      'Reclámalo con *#claim* antes de que escape.',
    ].join('\n')
    if (card.image) {
      try {
        return await m.send({ image: { url: card.image }, caption })
      } catch {}
    }
    return m.reply(caption)
  },
}
