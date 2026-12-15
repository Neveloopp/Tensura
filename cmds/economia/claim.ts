import { RARITIES, cardLabel } from '../../core/gacha.ts'
import { claimCard } from '../../core/gachaActions.ts'
import { normalizeJid } from '../../core/utils.ts'

export default {
  command: ['claim', 'reclamar'],
  category: 'economia',
  description: 'Reclama el personaje que apareció con #rollwaifu.',
  usage: '',
  example: ['#claim'],
  async run({ m }: any) {
    const result = claimCard(m.chat, normalizeJid(m.sender))
    if (!result.ok) return m.reply(`(>_<) ${result.error}`)
    const extra = result.duplicate
      ? `\n♻️ Ya lo tenías: +${result.shards} fragmentos.`
      : '\n✨ Se añadió a tu colección.'
    return m.reply(
      `🎴 ¡Reclamaste a *${result.card.name}*!\n` +
        `${cardLabel(result.card)}${extra}\n` +
        `➛ Saldo: ${result.account.coins} TC`
    )
  },
}
