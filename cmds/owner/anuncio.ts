import { getMultiServerController } from '../../server/multiserver/service.ts'
import { subBotManager } from '../../core/subbots/manager.ts'
import { subBotStore } from '../../core/subbots/store.ts'
import { topChats } from '../../core/system/database.ts'

export const ANNOUNCEMENT_TEXT = [
  'hola usuarios mensaje importante por parte de Neveloopp. a partir del día 8 de diciembre los sub bots usarán su propia key de Raylais  los sub bots que no se pre registren nuevamente serán eliminados junto a sus cuentas del servicio ',
  '¿que hacer?',
  've al sitio oficial de tensura y regístrate nuevamente con el nuevo método y re vincula el sub bot ',
].join('\n')

export default {
  command: ['anuncio', 'broadcast'],
  category: 'owner',
  description: 'Envía el anuncio de pre-registro a los 3 chats más activos de cada sub bot.',
  usage: '',
  example: ['#anuncio'],
  isOwner: true,
  async run({ m }: any) {
    const lines = ['╭─〔 ANUNCIO · PRE-REGISTRO 〕']
    try {
      const controller = await getMultiServerController()
      const remote = await controller.broadcast(ANNOUNCEMENT_TEXT)
      for (const result of remote.results) {
        lines.push(
          `│ ${result.node}: ${result.ok ? `${result.queued} en cola` : `error: ${result.error}`}`
        )
      }
      const local = (await subBotStore.list()).filter(
        record => record.enabled && !subBotManager.isExternalBot(record.botId)
      )
      let sentLocal = 0
      for (const record of local) {
        const chats = topChats(record.botId, 3)
        for (const chat of chats) {
          try {
            await subBotManager.sendText(record.botId, chat.id, ANNOUNCEMENT_TEXT)
            sentLocal += 1
          } catch {}
        }
      }
      if (local.length) lines.push(`│ Locales: ${sentLocal} mensaje(s) enviados`)
      lines.push(`│ ID: ${remote.id}`)
      lines.push('╰────────────')
      return m.reply(lines.join('\n'))
    } catch (error: any) {
      return m.reply(`(>_<) No se pudo enviar el anuncio: ${error?.message || error}`)
    }
  },
}
