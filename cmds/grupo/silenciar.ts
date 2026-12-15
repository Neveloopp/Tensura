import {
  formatSilence,
  listSilenced,
  parseDuration,
  removeSilenced,
  setSilenced,
  silenceRemaining,
} from '../../core/moderation.ts'
import { botJid, getTarget, isBotIdentity } from '../../core/group.ts'
import { isJidAdminInGroup, isBotAdminInGroup, jidNumber } from '../../core/utils.ts'

const DEFAULT_DURATION = 30 * 60_000

export default {
  command: ['silenciar', 'mute', 'desilenciar', 'unmute', 'silenciados'],
  category: 'grupo',
  description: 'Silencia a un miembro: sus mensajes se eliminan y sus comandos se bloquean.',
  usage: '[@usuario] [10m|1h|1d] [motivo] | off @usuario | lista',
  groupOnly: true,
  isAdmin: true,
  example: ['#silenciar @usuario 30m flood', '#desilenciar @usuario', '#silenciados'],
  async run({ sock, m, args, command, isOwner }: any) {
    const action = String(command || '').toLowerCase()

    if (action === 'silenciados' || String(args[0] || '').toLowerCase() === 'lista') {
      const list = listSilenced(m.chat)
      if (!list.length) return m.reply('✅ No hay miembros silenciados en este grupo.')
      const lines = ['╭─〔 🔇 SILENCIADOS 〕']
      for (const item of list.slice(0, 40)) {
        const name = item.entry.name || jidNumber(item.jid)
        lines.push(
          `│ @${jidNumber(item.jid)} · ${formatSilence(item.entry.until - Date.now())} restantes`
        )
        if (item.entry.reason) lines.push(`│   ↳ ${item.entry.reason}`)
        if (name && name !== jidNumber(item.jid)) lines.push(`│   ↳ ${name}`)
      }
      lines.push('╰────────────')
      return m.reply(lines.join('\n'), { mentions: list.map(item => item.jid) })
    }

    const target = await getTarget(sock, m, args)
    if (!target?.jid) {
      return m.reply(
        'ꕤ Menciona, responde o escribe el número del miembro.\n➛ Ejemplo: #silenciar @usuario 30m flood'
      )
    }
    if (target.jid === botJid(sock) || isBotIdentity(sock, target.jid)) {
      return m.reply('No puedo silenciar a un bot.')
    }
    if (target.jid === m.sender) {
      return m.reply('No puedes silenciarte a ti mismo.')
    }

    const targetIsAdmin = await isJidAdminInGroup(sock, m.chat, target.jid).catch(() => false)
    if (targetIsAdmin && !isOwner) {
      return m.reply('No puedo silenciar a un administrador del grupo.')
    }

    if (action === 'desilenciar' || action === 'unmute' || String(args[0] || '').toLowerCase() === 'off') {
      const removed = removeSilenced(m.chat, target.jid)
      return m.reply(
        removed
          ? `🔊 @${jidNumber(target.jid)} ya no está silenciado.`
          : `@${jidNumber(target.jid)} no estaba silenciado.`,
        { mentions: [target.jid] }
      )
    }

    const rest = args.slice(target.consumed)
    let duration = DEFAULT_DURATION
    let reasonParts = rest
    const parsed = parseDuration(rest[0] || '')
    if (parsed) {
      duration = Math.min(parsed, 30 * 86_400_000)
      reasonParts = rest.slice(1)
    }
    const reason = reasonParts.join(' ').trim()
    const entry = setSilenced(
      m.chat,
      target.jid,
      duration,
      m.sender,
      reason,
      target.participant?.name || target.participant?.notify || '',
      target.jids || []
    )
    if (!entry) return m.reply('No pude guardar el silencio. Intenta de nuevo.')

    const botAdmin = await isBotAdminInGroup(sock, m.chat).catch(() => false)
    return m.reply(
      [
        `🔇 @${jidNumber(target.jid)} fue silenciado por ${formatSilence(silenceRemaining(m.chat, target.jid))}.`,
        `➛ Motivo: ${entry.reason}`,
        botAdmin
          ? '➛ Sus mensajes serán eliminados automáticamente.'
          : '⚠️ No soy administrador: bloquearé sus comandos, pero no podré borrar sus mensajes.',
      ].join('\n'),
      { mentions: [target.jid] }
    )
  },
}
