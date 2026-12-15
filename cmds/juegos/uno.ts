import { handleUno } from '../../core/uno.ts'

export default {
  command: ['uno'],
  category: 'juegos',
  description: 'Juega UNO en el grupo: crea una sala, únete, roba y tira cartas.',
  usage: '[unirse|start|jugar <carta>|robar|pasar|mano|mesa|salir]',
  groupOnly: true,
  example: ['#uno', '#uno unirse', '#uno start', '#uno jugar rojo 7', '#uno robar'],
  async run({ sock, m, args, isOwner }: any) {
    const result = handleUno({
      chat: m.chat,
      sender: m.sender,
      name: m.pushName,
      args,
      isOwner,
    })

    if (result.privateText) {
      try {
        await sock.sendMessage(m.sender, { text: result.privateText })
      } catch {
        if (!result.text) return m.reply(result.privateText)
        return m.reply(`${result.text}\n\n${result.privateText}`)
      }
    }

    if (!result.text) return
    return m.reply(result.text, { mentions: result.mentions || [] })
  },
}
