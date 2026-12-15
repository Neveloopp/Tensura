import { formatCoins } from '../../core/economy.ts'
import { tradeCards } from '../../core/gachaActions.ts'
import { cardLabel } from '../../core/gacha.ts'
import { botJid, getTarget, isBotIdentity } from '../../core/group.ts'
import { jidNumber, normalizeJid } from '../../core/utils.ts'

export default {
  command: ['trade', 'intercambiar'],
  category: 'economia',
  description: 'Intercambia una carta tuya por una de otro usuario.',
  usage: '<@usuario> <tu carta> | <su carta>',
  example: ['#trade @usuario Pikachu | Naruto'],
  async run({ sock, m, args }: any) {
    const target = await getTarget(sock, m, args)
    if (!target?.jid) {
      return m.reply('(>_<) Menciona, responde o escribe el número de la otra persona.')
    }
    if (target.jid === botJid(sock) || isBotIdentity(sock, target.jid)) {
      return m.reply('(>_<) No puedes intercambiar con un bot.')
    }
    const rest = args.slice(target.consumed).join(' ').trim()
    const parts = rest.split(/\s*\|\s*|\s+(?:por|->|=>)\s+/i).map(part => part.trim()).filter(Boolean)
    if (parts.length < 2) {
      return m.reply(
        '(>_<) Usa el formato: #trade @usuario <tu carta> | <su carta>\n' +
          '➛ Ejemplo: #trade @usuario Pikachu | Naruto'
      )
    }
    const result = tradeCards(normalizeJid(m.sender), target.jid, parts[0], parts[1])
    if (!result.ok) return m.reply(`(>_<) ${result.error}`)
    return m.reply(
      `🤝 Intercambio completado con @${jidNumber(target.jid)}.\n` +
        `➛ Entregaste: ${cardLabel(result.fromCard)}\n` +
        `➛ Recibiste: ${cardLabel(result.toCard)}\n` +
        `➛ Tu saldo: *${formatCoins(result.from.coins)}* TC`,
      { mentions: [target.jid] }
    )
  },
}
