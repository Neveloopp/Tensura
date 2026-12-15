import {
  formatSilence,
  listSilenced,
  parseDuration,
  removeSilenced,
  setSilenced,
  silenceRemaining,
} from '../../core/moderation.ts'
import { botJid, getTarget, isBotIdentity } from '../../core/group.ts'
import { isJidAdminInGroup, isBotAdminInGroup, jidNumber, normalizeJid } from '../../core/utils.ts'

const DEFAULT_DURATION = 30 * 60_000
const MAX_DURATION = 30 * 86_400_000
const REMOVE_FLAGS = new Set(['off', 'quitar', 'quitar-silencio', 'unmute', 'desilenciar', '-quitar', '-off'])
const LIST_FLAGS = new Set(['lista', 'listar', 'silenciados', '-lista', '-listar'])

function isRemove(value: string) {
  return REMOVE_FLAGS.has(String(value || '').toLowerCase())
}

function isList(value: string) {
  return LIST_FLAGS.has(String(value || '').toLowerCase())
}

function findTargetToken(tokens: string[], jid: string) {
  const digits = jidNumber(jid)
  if (!digits) return -1
  return tokens.findIndex(token => {
    const value = String(token || '').replace(/[\s-]/g, '')
    return value.includes(digits) && /^[@+\d]/.test(value)
  })
}

function extractDuration(tokens: string[]) {
  const rest = [...tokens]
  let duration = 0

  const timeIndex = rest.findIndex(token => /^-(?:tiempo|time|dur)$/i.test(String(token)))
  if (timeIndex >= 0) {
    const value = rest[timeIndex + 1] || ''
    duration = parseDuration(value)
    rest.splice(timeIndex, value ? 2 : 1)
  }

  if (!duration) {
    for (let index = 0; index < rest.length; index++) {
      const parsed = parseDuration(rest[index])
      if (!parsed) continue
      duration = parsed
      rest.splice(index, 1)
      break
    }
  }

  return { duration, rest }
}

export default {
  command: ['silenciar', 'mute', 'desilenciar', 'unmute', 'silenciados'],
  category: 'grupo',
  description: 'Silencia a un miembro, retira el silencio o muestra la lista.',
  usage: '[@usuario] [10m|1h|1d] [motivo] | -quitar @usuario | -lista',
  groupOnly: true,
  isAdmin: true,
  example: [
    '#silenciar @usuario 30m flood',
    '#silenciar -quitar @usuario',
    '#desilenciar @usuario',
    '#silenciar -lista',
  ],
  async run({ sock, m, args, command, isOwner }: any) {
    const action = String(command || '').toLowerCase()
    const rawArgs = args.map((arg: any) => String(arg || ''))
    const flag = rawArgs[0] || ''

    if (action === 'silenciados' || isList(flag)) {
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

    const target = await getTarget(sock, m, rawArgs)
    if (!target?.jid) {
      return m.reply(
        'ꕤ Menciona, responde o escribe el número del miembro.\n' +
          '➛ Ejemplo: #silenciar @usuario 30m flood\n' +
          '➛ Quitar: #silenciar -quitar @usuario\n' +
          '➛ Lista: #silenciar -lista'
      )
    }

    if (target.jid === botJid(sock) || isBotIdentity(sock, target.jid)) {
      return m.reply('No puedo silenciar a un bot.')
    }
    if (target.jid === m.sender) {
      return m.reply('No puedes silenciarte a ti mismo.')
    }

    const removeRequested = action === 'desilenciar' || action === 'unmute' || isRemove(flag)

    if (removeRequested) {
      const removed = removeSilenced(m.chat, target.jid)
      return m.reply(
        removed
          ? `🔊 @${jidNumber(target.jid)} ya no está silenciado.`
          : `@${jidNumber(target.jid)} no estaba silenciado.`,
        { mentions: [target.jid] }
      )
    }

    const targetIsAdmin = await isJidAdminInGroup(sock, m.chat, target.jid).catch(() => false)
    if (targetIsAdmin && !isOwner) {
      return m.reply('No puedo silenciar a un administrador del grupo.')
    }

    let rest = rawArgs.filter(arg => !isRemove(arg) && !isList(arg))
    if (!target.quoted) {
      const index = findTargetToken(rest, target.jid)
      if (index >= 0) rest.splice(index, 1)
    }

    const parsed = extractDuration(rest)
    let duration = parsed.duration || DEFAULT_DURATION
    duration = Math.max(60_000, Math.min(duration, MAX_DURATION))
    rest = parsed.rest
      .filter(arg => !/^-(?:motivo|reason)$/i.test(String(arg)))
      .map(arg => arg.replace(/^motivo:/i, '').trim())
      .filter(Boolean)
    const reason = rest.join(' ').trim()

    const entry = setSilenced(
      m.chat,
      normalizeJid(target.jid),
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
