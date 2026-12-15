import {
  activityAge,
  getGroupActivity,
  memberActivity,
  resetGroupActivity,
} from '../../core/groupActivity.ts'
import { getCachedGroupMeta, jidNumber, participantJids } from '../../core/utils.ts'

export default {
  command: ['fantasmas', 'inactivos'],
  category: 'grupo',
  description: 'Detecta miembros del grupo que nunca o casi nunca han hablado.',
  usage: '[días] | reset',
  groupOnly: true,
  isAdmin: true,
  example: ['#fantasmas', '#fantasmas 7', '#fantasmas reset'],
  async run({ sock, m, args }: any) {
    const sub = String(args[0] || '').toLowerCase()
    if (sub === 'reset' || sub === 'reiniciar') {
      const reset = resetGroupActivity(m.chat)
      return m.reply(
        reset
          ? '🧹 Historial de actividad del grupo reiniciado. Vuelve a observar mensajes desde ahora.'
          : 'No había historial de actividad para reiniciar.'
      )
    }

    const daysArg = Number(String(args[0] || '').replace(/[^0-9]/g, ''))
    const days = Number.isFinite(daysArg) && daysArg > 0 ? Math.min(90, daysArg) : 7
    const cutoff = Date.now() - days * 86_400_000

    const meta = await getCachedGroupMeta(sock, m.chat)
    const participants = (meta?.participants || []).filter((participant: any) => {
      const ids = participantJids(participant)
      return ids.length > 0 && !ids.some(id => id === m.sender)
    })

    if (!participants.length) {
      return m.reply('No pude leer la lista de miembros del grupo. Intenta de nuevo en unos segundos.')
    }

    const ghosts: Array<{ jid: string; name: string; last: number }> = []
    const almost: Array<{ jid: string; name: string; count: number }> = []
    let measured = 0

    for (const participant of participants) {
      if (participant?.admin === 'admin' || participant?.admin === 'superadmin') continue
      const ids = participantJids(participant)
      const activity = memberActivity(m.chat, ids)
      if (activity) measured += 1
      const jid = ids.find(id => id.endsWith('@s.whatsapp.net')) || ids[0]
      const name = participant?.name || participant?.notify || jidNumber(jid)
      if (!activity || activity.last < cutoff) ghosts.push({ jid, name, last: activity?.last || 0 })
      else if (activity.count <= 2) almost.push({ jid, name, count: activity.count })
    }

    if (!getGroupActivity(m.chat)) {
      return m.reply(
        '👻 Aún no tengo historial de este grupo. Estoy empezando a contar mensajes; usa #fantasmas más tarde.'
      )
    }

    if (!ghosts.length && !almost.length) {
      return m.reply(`✅ Nadie lleva ${days} día(s) sin hablar. Actividad medida durante ${activityAge(m.chat)}.`)
    }

    const lines = ['╭─〔 👻 MIEMBROS FANTASMAS 〕']
    lines.push(`│ ➛ Observando desde hace: *${activityAge(m.chat)}*`)
    lines.push(`│ ➛ Sin hablar hace ${days} día(s): *${ghosts.length}*`)
    if (ghosts.length) {
      for (const item of ghosts.slice(0, 35)) {
        const detail = item.last ? `último hace ${Math.max(1, Math.floor((Date.now() - item.last) / 86_400_000))}d` : 'sin mensajes'
        lines.push(`│ ⚪ ${item.name} · @${jidNumber(item.jid)} · ${detail}`)
      }
      if (ghosts.length > 35) lines.push(`│ … y ${ghosts.length - 35} más.`)
    }
    if (almost.length) {
      lines.push(`│`)
      lines.push(`│ 💤 Casi inactivos (≤2 mensajes): ${almost.length}`)
      for (const item of almost.slice(0, 15)) {
        lines.push(`│ ${item.count} · ${item.name} · @${jidNumber(item.jid)}`)
      }
    }
    lines.push('╰────────────')
    lines.push(`Medidos: ${measured}/${participants.length}. Los administradores no se cuentan.`)

    return m.reply(lines.join('\n'), {
      mentions: [...ghosts, ...almost].map(item => item.jid),
    })
  },
}
