import { getMultiServerController } from '../../server/multiserver/service.ts'
import { parseEndpoint } from '../../server/multiserver/remote-agent/protocol.ts'

const USAGE = [
  '╭─〔 AGREGAR SERVIDOR 〕',
  '│ ➛ Uso: addserver <ip> <puerto> <token> [nombre]',
  '│ ➛ También: addserver <ip:puerto> <token> [nombre]',
  '│',
  '│ El token lo imprime el agente al iniciar.',
  '│ Borra el mensaje después de agregar el servidor.',
  '╰────────────',
].join('\n')

export default {
  command: ['addserver', 'addsrv', 'serveradd', 'agregarservidor'],
  category: 'owner',
  description: 'Agrega un servidor remoto al sistema multi-servidor.',
  usage: '<ip> <puerto> <token> [nombre]',
  example: [
    '#addserver 203.0.113.10 4100 TOKEN_DEL_AGENTE node-1',
    '#addserver 203.0.113.10:4100 TOKEN_DEL_AGENTE node-1',
  ],
  isOwner: true,
  async run({ m, args }: any) {
    const joined = String(args[0] || '')
    const endpointMode = joined.includes(':') || joined.startsWith('[')
    if (args.length < (endpointMode ? 2 : 3)) return m.reply(USAGE)

    let host = ''
    let port = 0
    let token = ''
    let name = ''

    try {
      if (endpointMode) {
        const endpoint = parseEndpoint(args[0])
        host = endpoint.host
        port = endpoint.port
        token = String(args[1] || '')
        name = args.slice(2).join(' ').trim()
      } else {
        host = String(args[0] || '').trim()
        port = Number(args[1])
        token = String(args[2] || '').trim()
        name = args.slice(3).join(' ').trim()
      }
    } catch {
      return m.reply(USAGE)
    }

    if (!host || !port || !token) return m.reply(USAGE)

    try {
      const controller = await getMultiServerController()
      const config = await controller.addNode({
        host,
        port,
        token,
        name: name || host,
      })
      return m.reply(
        [
          '╭─〔 SERVIDOR AGREGADO 〕',
          `│ Nombre: ${config.name}`,
          `│ Host: ${config.host}:${config.port}`,
          `│ ID: ${config.id}`,
          `│ Límite: ${config.maxBots} sub bots · reserva ${config.reserveMemMb} MB`,
          '│',
          '│ Usa #sv para ver el estado de todos los servidores.',
          '│ Borra el mensaje que contiene el token.',
          '╰────────────',
        ].join('\n')
      )
    } catch (error: any) {
      return m.reply(`(x_x) No pude agregar el servidor:\n${error?.message || error}`)
    }
  },
}
