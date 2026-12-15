import {
  claimDaily,
  formatCoins,
  formatRemaining,
  getAccount,
  levelProgress,
  setAccountName,
  topAccounts,
  transferCoins,
  work,
} from '../../core/economy.ts'
import { botJid, getTarget, isBotIdentity } from '../../core/group.ts'
import { cardById } from '../../core/gacha.ts'
import { jidNumber, normalizeJid } from '../../core/utils.ts'

function accountLine(account: any) {
  const progress = levelProgress(account)
  const card = account.activeCard ? cardById(account.activeCard) : null
  return [
    `╭─〔 💰 CUENTA 〕`,
    `│ ➛ Cartera: *${formatCoins(account.coins)}* TC`,
    `│ ➛ Banco: *${formatCoins(account.bank)}* TC`,
    `│ ➛ Nivel: *${progress.level}* (${progress.current}/${progress.needed} XP)`,
    `│ ➛ Racha diaria: *${account.dailyStreak}* día(s)`,
    `│ ➛ Fragmentos: *${formatCoins(account.shards)}*`,
    `│ ➛ Carta activa: ${card ? card.name : 'ninguna'}`,
    `╰────────────`,
  ].join('\n')
}

function splitAmount(value: string): number {
  const clean = String(value || '').replace(/[^\d]/g, '')
  const amount = Number(clean)
  return Number.isFinite(amount) ? Math.floor(amount) : 0
}

export default {
  command: ['bal', 'balance', 'cartera', 'daily', 'diario', 'work', 'trabajar', 'pay', 'pagar', 'topeco', 'ricos'],
  category: 'economia',
  description: 'Consulta tu cuenta, reclama recompensas, trabaja, transfiere monedas o mira el ranking.',
  usage: '[@usuario] | daily | work | pay <@usuario> <cantidad> | topeco',
  example: ['#bal', '#daily', '#work', '#pay @usuario 100', '#topeco'],
  async run({ sock, m, args, command }: any) {
    setAccountName(normalizeJid(m.sender), m.pushName)

    if (command === 'daily' || command === 'diario') {
      const result = claimDaily(normalizeJid(m.sender))
      if (!result.ok) return m.reply(`(>_<) ${result.error}`)
      return m.reply(
        [
          `(＾▽＾) Recompensa diaria reclamada.`,
          `➛ Monedas: *+${formatCoins(result.coins)}*`,
          `➛ XP: *+${result.xp}*`,
          `➛ Racha: *${result.streak}* día(s)`,
          `➛ Saldo: *${formatCoins(result.account.coins)}*`,
        ].join('\n')
      )
    }

    if (command === 'work' || command === 'trabajar') {
      const result = work(normalizeJid(m.sender))
      if (!result.ok) {
        return m.reply(
          `(>_<) ${result.error}\n➛ Vuelve en *${formatRemaining(result.remaining)}*.`
        )
      }
      return m.reply(
        [
          `(＾▽＾) Trabajaste y ${result.phrase}.`,
          `➛ Monedas: *+${formatCoins(result.coins)}*`,
          `➛ XP: *+${result.xp}*`,
          `➛ Saldo: *${formatCoins(result.account.coins)}*`,
        ].join('\n')
      )
    }

    if (command === 'pay' || command === 'pagar') {
      const target = await getTarget(sock, m, args)
      if (!target?.jid) {
        return m.reply('(>_<) Menciona, responde o escribe el número de quien recibirá las monedas.')
      }
      if (target.jid === normalizeJid(m.sender) || target.jid === botJid(sock)) {
        return m.reply('(>_<) No puedes transferirte monedas a ti mismo ni al bot.')
      }
      if (isBotIdentity(sock, target.jid)) {
        return m.reply('(>_<) No puedes transferir monedas a un bot.')
      }
      const rawAmount = args.slice(target.consumed).join(' ')
      const amount = splitAmount(rawAmount)
      if (!amount) return m.reply('(>_<) Indica una cantidad válida. Ejemplo: #pay @usuario 100')
      const result = transferCoins(normalizeJid(m.sender), target.jid, amount)
      if (!result.ok) return m.reply(`(>_<) ${result.error}`)
      return m.reply(
        `(＾▽＾) Transferiste *${formatCoins(result.amount)}* Tensura Coins a @${jidNumber(target.jid)}.\n` +
          `➛ Tu saldo: *${formatCoins(result.from)}*`
      )
    }

    if (command === 'topeco' || command === 'ricos') {
      const top = topAccounts(10)
      if (!top.length) return m.reply('(>_<) Todavía nadie tiene monedas.')
      const lines = ['╭─〔 🏆 RANKING ECONÓMICO 〕']
      top.forEach((account, index) => {
        const name = account.name || jidNumber(account.id)
        lines.push(
          `│ ${index + 1}. ${name} · *${formatCoins(account.coins)}* TC · Nv.${account.level}`
        )
      })
      lines.push('╰────────────')
      return m.reply(lines.join('\n'))
    }

    const target = (await getTarget(sock, m, args))?.jid || normalizeJid(m.sender)
    return m.reply(accountLine(getAccount(target)))
  },
}
