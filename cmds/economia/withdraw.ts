import {
  formatCoins,
  getAccount,
  setAccountName,
  withdrawCoins,
} from '../../core/economy.ts'
import { normalizeJid } from '../../core/utils.ts'

function amountFrom(args: string[], available: number) {
  const raw = args.join(' ').trim()
  if (/^(all|todo|max)$/i.test(raw)) return available
  return Math.floor(Number(String(raw).replace(/[^\d]/g, '')) || 0)
}

export default {
  command: ['withdraw', 'retirar'],
  category: 'economia',
  description: 'Retira monedas del banco a tu cartera.',
  usage: '<cantidad|all>',
  example: ['#withdraw 500', '#withdraw all'],
  async run({ m, args }: any) {
    const sender = normalizeJid(m.sender)
    setAccountName(sender, m.pushName)
    const account = getAccount(sender)
    const amount = amountFrom(args, account.bank)
    if (!amount) return m.reply('(>_<) Indica cuántas monedas quieres retirar. Ejemplo: #withdraw 500')
    const result = withdrawCoins(sender, amount)
    if (!result.ok) return m.reply(`(>_<) ${result.error}`)
    return m.reply(
      `(＾▽＾) Retiraste *${formatCoins(result.amount)}* TC.\n` +
        `➛ Cartera: *${formatCoins(result.account.coins)}* TC\n` +
        `➛ Banco: *${formatCoins(result.account.bank)}* TC`
    )
  },
}
