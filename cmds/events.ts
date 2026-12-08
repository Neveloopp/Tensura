/*
 * Eventos de grupo: bienvenidas y despedidas.
 */
import { getChat } from '../core/system/database.ts'
import { jidNumber, normalizeJid, renderTemplate } from '../core/utils.ts'

async function memberName(sock: any, groupJid: string, jid: string, meta: any) {
  const target = normalizeJid(jid)
  const digits = jidNumber(target)
  const participant = (meta?.participants || []).find((item: any) => {
    const ids = [item?.id, item?.jid, item?.phoneNumber, item?.lid]
      .filter(Boolean)
      .map((value: any) => normalizeJid(value))
    return ids.includes(target) || ids.some((id: string) => jidNumber(id) === digits)
  })
  return participant?.notify || participant?.name || digits || 'Usuario'
}

function rulesBlock(rules: string) {
  const text = String(rules || '').trim()
  if (!text) return '│ Aún no hay reglas configuradas.'
  return text
    .split(/\r?\n/)
    .map(line => `│ ${line}`.trimEnd())
    .join('\n')
}

async function profilePicture(sock: any, jid: string) {
  try {
    const url = await sock.profilePictureUrl(jid, 'image')
    return typeof url === 'string' && /^https?:\/\//i.test(url) ? url : ''
  } catch {
    return ''
  }
}

export default async function groupEvents(sock: any, update: any) {
  const groupJid = String(update?.id || '')
  if (!groupJid.endsWith('@g.us')) return

  const action = String(update?.action || '')
  if (!['add', 'remove'].includes(action)) return

  const chat = getChat(groupJid)
  const enabled = action === 'add' ? chat.welcome?.enabled : chat.farewell?.enabled
  if (!enabled) return

  const meta = await sock.groupMetadata(groupJid).catch(() => null)
  const participants = Array.isArray(update?.participants) ? update.participants : []

  for (const raw of participants) {
    const jid = normalizeJid(typeof raw === 'string' ? raw : raw?.id || raw?.jid || '')
    if (!jid) continue

    const name = await memberName(sock, groupJid, jid, meta)
    const rules = rulesBlock(chat.rules)
    const values = {
      nombre: name,
      mencion: `@${jidNumber(jid)}`,
      usuario: `@${jidNumber(jid)}`,
      id: jidNumber(jid),
      grupo: meta?.subject || chat.title || 'el grupo',
      miembros: String(meta?.participants?.length || 0),
      reglas: rules,
    }

    const template = action === 'add' ? chat.welcome.message : chat.farewell.message
    let text = renderTemplate(template, values)
    if (action === 'add' && chat.rules && !String(template).includes('{reglas}')) {
      text = `${text}\n\n📜 *Reglas del grupo:*\n${rules}`
    }

    if (action === 'add') {
      const picture = await profilePicture(sock, jid)
      if (picture) {
        const sent = await sock
          .sendMessage(groupJid, { image: { url: picture }, caption: text, mentions: [jid] })
          .catch(() => null)
        if (sent) continue
      }
    }

    await sock
      .sendMessage(groupJid, { text, mentions: [jid] })
      .catch(() => null)
  }
}
