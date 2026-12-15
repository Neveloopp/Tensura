import {
  depositCoins,
  formatCoins,
  getAccount,
  setAccountName,
} from '../../core/economy.ts'
import { normalizeJid } from '../../core/utils.ts'

function amountFrom(args: string[], available: number) {
  const raw = args.join(' ').trim()
  if (/^(all|todo|max)$/i.test(raw)) return available
  return Math.floor(Number(String(raw).replace(/[^\d]/g, '')) || 0)
}

export default {
  command: ['deposit', 'depositar'],
  category: 'economia',
  description: 'Guarda monedas de tu cartera en el banco.',
  usage: '<cantidad|all>',
  example: ['#deposit 500', '#deposit all'],
  async run({ m, args }: any) {
    const sender = normalizeJid(m.sender)
    setAccountName(sender, m.pushName)
    const account = getAccount(sender)
    const amount = amountFrom(args, account.coins)
    if (!amount) return m.reply('(>_<) Indica cuántas monedas quieres depositar. Ejemplo: #deposit 500')
    const result = depositCoins(sender, amount)
    if (!result.ok) return m.reply(`(>_<) ${result.error}`)
    return m.reply(
      `(＾▽＾) Depositaste *${formatCoins(result.amount)}* TC.\n` +
        `➛ Cartera: *${formatCoins(result.account.coins)}* TC\n` +
        `➛ Banco: *${formatCoins(result.account.bank)}* TC`
    )
  },
}
