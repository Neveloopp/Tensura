import crypto from 'crypto'
import {
  activityAge,
  getGroupActivity,
  memberActivity,
  resetGroupActivity,
} from '../../core/groupActivity.ts'
import { botJid, isBotIdentity, removeGroupParticipant } from '../../core/group.ts'
import {
  getCachedGroupMeta,
  isBotAdminInGroup,
  isJidAdminInGroup,
  jidNumber,
  normalizeJid,
  participantJids,
} from '../../core/utils.ts'

const MAX_PER_CONFIRM = 20
const CONFIRM_TTL = 2 * 60_000

type GhostTarget = {
  jid: string
  ids: string[]
  name: string
  participant: any
  count?: number
}

type PendingRemoval = {
  id: string
  by: string
  targets: GhostTarget[]
  expiresAt: number
}

const pending = new Map<string, PendingRemoval>()

function sameNumber(left: string, right: string) {
  const a = jidNumber(left)
  const b = jidNumber(right)
  return Boolean(a && b && a === b)
}

function preferredJid(ids: string[]) {
  return ids.find(id => id.endsWith('@s.whatsapp.net')) || ids[0] || ''
}

async function sleep(ms: number) {
  await new Promise(resolve => setTimeout(resolve, ms))
}

export default {
  command: ['fantasmas', 'inactivos'],
  category: 'grupo',
  description: 'Detecta miembros inactivos y permite expulsarlos con confirmación.',
  usage: '[días] [mínimo] | -del | reset | confirmar <código>',
  groupOnly: true,
  isAdmin: true,
  example: [
    '#fantasmas',
    '#fantasmas 30 5',
    '#fantasmas 30 5 -del',
    '#fantasmas confirmar a1b2c3',
    '#fantasmas reset',
  ],
  async run({ sock, m, args }: any) {
    const tokens = args.map((arg: any) => String(arg || '').trim()).filter(Boolean)
    const lower = tokens.map(token => token.toLowerCase())
    const sub = lower[0] || ''

    if (sub === 'reset' || sub === 'reiniciar') {
      const reset = resetGroupActivity(m.chat)
      return m.reply(
        reset
          ? '🧹 Historial de actividad del grupo reiniciado. Vuelve a observar mensajes desde ahora.'
          : 'No había historial de actividad para reiniciar.'
      )
    }

    if (sub === 'confirmar' || sub === 'confirm') {
      const code = lower.slice(1).find(token => /^[a-f0-9]{6,12}$/.test(token)) || ''
      const request = pending.get(normalizeJid(m.chat))
      if (!request || request.expiresAt <= Date.now()) {
        pending.delete(normalizeJid(m.chat))
        return m.reply('(>_<) No hay una expulsión pendiente o el código expiró. Vuelve a usar #fantasmas -del.')
      }
      if (request.by !== normalizeJid(m.sender)) {
        return m.reply('(>_<) Solo quien solicitó la expulsión puede confirmarla.')
      }
      if (code !== request.id) {
        return m.reply('(>_<) Código incorrecto. Usa el código que envié con la lista.')
      }
      if (!(await isBotAdminInGroup(sock, m.chat).catch(() => false))) {
        pending.delete(normalizeJid(m.chat))
        return m.reply('(>_<) Necesito ser administrador para expulsar miembros.')
      }

      pending.delete(normalizeJid(m.chat))
      let kicked = 0
      let failed = 0
      let skipped = 0
      const failedNames: string[] = []

      for (const target of request.targets) {
        if (sameNumber(target.jid, botJid(sock)) || isBotIdentity(sock, target.jid)) {
          skipped += 1
          continue
        }
        const stillAdmin = await isJidAdminInGroup(sock, m.chat, target.jid).catch(() => false)
        if (stillAdmin) {
          skipped += 1
          continue
        }
        const result = await removeGroupParticipant(sock, m.chat, {
          jid: target.jid,
          participantJid: target.jid,
          jids: target.ids,
        })
        if (result.ok) kicked += 1
        else {
          failed += 1
          failedNames.push(target.name)
        }
        await sleep(1200)
      }

      return m.reply(
        [
          '🛑 *Expulsión de fantasmas completada*',
          `➛ Expulsados: *${kicked}*`,
          failed ? `➛ Fallidos: *${failed}*${failedNames.length ? ` (${failedNames.slice(0, 8).join(', ')})` : ''}` : '',
          skipped ? `➛ Omitidos (admins o bots): *${skipped}*` : '',
          '➛ Si quedaron más, vuelve a ejecutar #fantasmas -del.',
        ]
          .filter(Boolean)
          .join('\n'),
        { mentions: request.targets.map(target => target.jid) }
      )
    }

    const numbers = tokens
      .map(token => Number(String(token).replace(/[^0-9]/g, '')))
      .filter(value => Number.isFinite(value) && value >= 0)
    const daysArg = numbers[0]
    const days = daysArg && daysArg > 0 ? Math.min(90, daysArg) : 7
    const minArg = numbers.length > 1 ? numbers[1] : 2
    const min = Math.max(0, Math.min(999, minArg))
    const cutoff = Date.now() - days * 86_400_000
    const delRequested = lower.some(token => ['-del', 'del', 'eliminar', 'expulsar'].includes(token))

    const meta = await getCachedGroupMeta(sock, m.chat)
    const participants = meta?.participants || []
    if (!participants.length) {
      return m.reply('No pude leer la lista de miembros del grupo. Intenta de nuevo en unos segundos.')
    }

    if (!getGroupActivity(m.chat)) {
      return m.reply(
        '👻 Aún no tengo historial de este grupo. Estoy empezando a contar mensajes; usa #fantasmas más tarde. No se expulsará a nadie sin historial.'
      )
    }

    const ghosts: GhostTarget[] = []
    const almost: GhostTarget[] = []
    let measured = 0

    for (const participant of participants) {
      if (participant?.admin === 'admin' || participant?.admin === 'superadmin') continue
      const ids = participantJids(participant)
      if (!ids.length) continue
      if (ids.some(id => sameNumber(id, m.sender))) continue
      if (ids.some(id => sameNumber(id, botJid(sock)) || isBotIdentity(sock, id))) continue

      const activity = memberActivity(m.chat, ids)
      if (activity) measured += 1
      const jid = preferredJid(ids)
      if (!jid) continue
      const name = participant?.name || participant?.notify || jidNumber(jid)
      const target: GhostTarget = { jid, ids, name, participant }

      if (!activity || activity.last < cutoff) {
        ghosts.push(target)
        continue
      }

      const recent = Array.isArray(activity.timestamps)
        ? activity.timestamps.filter(timestamp => timestamp >= cutoff).length
        : activity.count
      if (recent <= min) almost.push({ ...target, count: recent })
    }

    const lines = ['╭─〔 👻 MIEMBROS FANTASMAS 〕']
    lines.push(`│ ➛ Observando desde hace: *${activityAge(m.chat)}*`)
    lines.push(`│ ➛ Sin hablar hace ${days} día(s): *${ghosts.length}*`)
    if (ghosts.length) {
      for (const item of ghosts.slice(0, 35)) {
        lines.push(`│ ⚪ ${item.name} · @${jidNumber(item.jid)} · sin mensajes`)
      }
      if (ghosts.length > 35) lines.push(`│ … y ${ghosts.length - 35} más.`)
    }
    if (almost.length) {
      lines.push('│')
      lines.push(`│ 💤 Con ≤${min} mensaje(s) en ${days} día(s): ${almost.length}`)
      for (const item of almost.slice(0, 15)) {
        lines.push(`│ ${item.count} · ${item.name} · @${jidNumber(item.jid)}`)
      }
      if (almost.length > 15) lines.push(`│ … y ${almost.length - 15} más.`)
    }
    lines.push('╰────────────')
    lines.push(`Medidos: ${measured}/${participants.length}. Los administradores no se cuentan.`)

    const allTargets = [...ghosts, ...almost]
    if (!delRequested) {
      if (!allTargets.length) {
        lines.push(`✅ Nadie lleva ${days} día(s) sin hablar.`)
      } else {
        lines.push(`Expulsar inactivos: #fantasmas ${days} ${min} -del`)
      }
      return m.reply(lines.join('\n'), { mentions: allTargets.map(item => item.jid) })
    }

    if (!allTargets.length) return m.reply('✅ No hay miembros inactivos que coincidan con esos filtros.')
    if (!(await isBotAdminInGroup(sock, m.chat).catch(() => false))) {
      return m.reply('(>_<) Necesito ser administrador para expulsar inactivos. No se eliminó a nadie.')
    }

    const targets = allTargets.slice(0, MAX_PER_CONFIRM)
    const id = crypto.randomUUID().replace(/-/g, '').slice(0, 8)
    pending.set(normalizeJid(m.chat), {
      id,
      by: normalizeJid(m.sender),
      targets,
      expiresAt: Date.now() + CONFIRM_TTL,
    })

    return m.reply(
      [
        ...lines,
        '',
        '⚠️ *Confirmación requerida*',
        `➛ Se expulsarán *${targets.length}* miembro(s)${allTargets.length > targets.length ? ` de ${allTargets.length}` : ''}.`,
        `➛ Código: *${id}* (válido 2 minutos)`,
        `➛ Confirma con: #fantasmas confirmar ${id}`,
        '➛ No se expulsará a administradores ni al bot.',
      ].join('\n'),
      { mentions: targets.map(item => item.jid) }
    )
  },
}
