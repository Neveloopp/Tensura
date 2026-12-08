/*
 * Enlace de invitación del grupo.
 */
import { updateGroupParticipant } from '../../core/group.ts'
import { jidNumber, normalizeJid } from '../../core/utils.ts'

export default {
  command: ['invite', 'linkgrupo', 'invitar'],
  category: 'grupo',
  description: 'Muestra o restablece el enlace de invitación, o añade a un número al grupo.',
  usage: '[reset | -add <número>]',
  groupOnly: true,
  isAdmin: true,
  botAdmin: true,
  example: ['#invite', '#invite reset', '#invite -add 521234567890'],
  async run({ sock, m, args }: any) {
    const list = Array.isArray(args) ? args : []
    const addIndex = list.findIndex(arg => String(arg).toLowerCase() === '-add')

    if (addIndex >= 0) {
      const numberArg = list
        .slice(addIndex + 1)
        .find(arg => /^\+?\d{8,16}$/.test(String(arg).replace(/[\s-]/g, '')))
      const digits = String(numberArg || '').replace(/\D/g, '')

      if (!digits) {
        return m.reply(
          '(>_<) Uso: #invite -add <número con código de país>\nEjemplo: #invite -add 521234567890'
        )
      }

      const jid = normalizeJid(`${digits}@s.whatsapp.net`)
      const result = await updateGroupParticipant(sock, m.chat, jid, 'add')
      if (!result.ok) {
        return m.reply(
          `(x_x) No pude añadir a @${jidNumber(jid)} al grupo.\n${result.error}`,
          { mentions: [jid] }
        )
      }

      return m.reply(`(＾▽＾) @${jidNumber(jid)} fue añadido al grupo.`, { mentions: [jid] })
    }

    const reset = String(list[0] || '').toLowerCase() === 'reset'

    try {
      const result = reset ? await sock.groupRevokeInvite(m.chat) : await sock.groupInviteCode(m.chat)
      const code = typeof result === 'string' ? result : result?.code
      if (!code) throw new Error('WhatsApp no devolvió el enlace.')

      return m.reply(
        reset
          ? `(＾▽＾) Nuevo enlace:\nhttps://chat.whatsapp.com/${code}`
          : `(＾▽＾) Enlace del grupo:\nhttps://chat.whatsapp.com/${code}`
      )
    } catch (error: any) {
      return m.reply(
        `(x_x) No pude ${reset ? 'restablecer' : 'obtener'} el enlace del grupo.\n` +
          `${error?.message || 'WhatsApp rechazó la solicitud.'}\n` +
          'Verifica que siga siendo administrador y que el grupo permita el enlace.'
      )
    }
  },
}
