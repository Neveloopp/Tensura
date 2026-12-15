import { afkDuration, clearAfk, getAfk, setAfk } from '../../core/afk.ts'

export default {
  command: ['afk', 'ausente'],
  category: 'social',
  description: 'Marca tu estado de ausencia o quítalo.',
  usage: '[motivo] | off | status',
  async run({ m, args }: any) {
    const parts = Array.isArray(args) ? args.map(arg => String(arg)) : []
    const sub = String(parts[0] || '').toLowerCase()
    const single = parts.length === 1
    const current = getAfk(m.sender)

    if (single && (sub === 'off' || sub === 'no' || sub === 'quitar')) {
      if (!current) return m.reply('No tienes un estado AFK activo.')
      clearAfk(m.sender)
      return m.reply('✅ Tu estado AFK fue eliminado.')
    }

    if ((single && sub === 'status') || (!sub && current)) {
      if (!current) return m.reply('No estás AFK. Usa #afk <motivo> para activarlo.')
      return m.reply(
        `🌙 Estás AFK desde hace ${afkDuration(current.since)}.\n➛ Motivo: ${current.reason}`
      )
    }

    const reason = parts.join(' ').trim()
    setAfk(m.sender, m.pushName, reason)
    return m.reply(
      `🌙 *${m.pushName || 'Usuario'}* ahora está ausente${reason ? `: ${reason}` : '.'}\n➛ Te avisaré cuando alguien te mencione.`
    )
  },
}
