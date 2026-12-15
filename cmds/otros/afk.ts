import { afkDuration, clearAfk, getAfk, setAfk } from '../../core/afk.ts'

export default {
  command: ['afk', 'ausente'],
  category: 'social',
  description: 'Marca tu estado de ausencia o quítalo.',
  usage: '[motivo] | off | status',
  async run({ m, args }: any) {
    const sub = String(args[0] || '').toLowerCase()
    const current = getAfk(m.sender)

    if (sub === 'off' || sub === 'no' || sub === 'quitar') {
      if (!current) return m.reply('No tienes un estado AFK activo.')
      clearAfk(m.sender)
      return m.reply('✅ Tu estado AFK fue eliminado.')
    }

    if (sub === 'status' || (!sub && current)) {
      if (!current) return m.reply('No estás AFK. Usa #afk <motivo> para activarlo.')
      return m.reply(
        `🌙 Estás AFK desde hace ${afkDuration(current.since)}.\n➛ Motivo: ${current.reason}`
      )
    }

    const reason = args.join(' ').trim()
    setAfk(m.sender, m.pushName, reason)
    return m.reply(
      `🌙 *${m.pushName || 'Usuario'}* ahora está ausente${reason ? `: ${reason}` : '.'}\n➛ Te avisaré cuando alguien te mencione.`
    )
  },
}
