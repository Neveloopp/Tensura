import { getMultiServerController } from '../../server/multiserver/service.ts'
import { subBotManager } from '../../core/subbots/manager.ts'
import {
  isRaylaisRegistered,
  preRegistrationDeadline,
  purgeEnforced,
  purgeUnregistered,
} from '../../core/web/preRegistration.ts'
import { webAccountStore } from '../../core/web/accounts.ts'
import { subBotStore } from '../../core/subbots/store.ts'
import { removeWebAccountSessions } from '../../core/web/server.ts'

async function summary(dryRun: boolean) {
  const controller = await getMultiServerController().catch(() => null)
  const result = await purgeUnregistered({
    dryRun,
    manager: subBotManager,
    removeRemoteBot: async botId => {
      if (controller) await controller.removeBot(botId)
    },
  })
  if (!dryRun) removeWebAccountSessions(result.accounts.map(account => account.id))
  const accounts = await webAccountStore.list()
  const bots = await subBotStore.list()
  const registered = accounts.filter(isRaylaisRegistered).length
  const lines = [
    '╭─〔 PRE-REGISTRO · RAYLAIS 〕',
    `│ Modo: ${dryRun ? 'simulación' : 'BORRADO EJECUTADO'}`,
    `│ Fecha límite: ${new Date(preRegistrationDeadline()).toLocaleString('es')}`,
    `│ Borrado automático: ${purgeEnforced() ? 'activo' : 'desactivado'}`,
    `│ Cuentas registradas en Raylais: ${registered}/${accounts.length}`,
    `│ Sub bots: ${bots.length} · a borrar: ${result.bots.length}`,
    `│ Cuentas a borrar: ${result.accounts.length} · protegidas: ${result.protectedAccounts}`,
  ]
  if (!dryRun) {
    lines.push(`│ Eliminados: ${result.removedAccounts} cuenta(s), ${result.removedBots} sub bot(s)`)
  } else if (result.accounts.length) {
    lines.push('│')
    for (const account of result.accounts.slice(0, 15)) {
      lines.push(`│ - ${account.phone || account.id} · ${account.bots} bot(s)`)
    }
    if (result.accounts.length > 15) lines.push(`│ … y ${result.accounts.length - 15} más`)
  }
  if (result.errors.length) lines.push(`│ Errores: ${result.errors.length}`)
  lines.push('╰────────────')
  if (dryRun) {
    lines.push('', 'Para ejecutar el borrado: #preregistro confirmar')
  }
  return lines.join('\n')
}

export default {
  command: ['preregistro', 'preregistration'],
  category: 'owner',
  description: 'Simula o ejecuta el borrado de cuentas y sub bots sin pre-registro.',
  usage: '[confirmar]',
  example: ['#preregistro', '#preregistro confirmar'],
  isOwner: true,
  async run({ m, args }: any) {
    const confirm = String(args?.[0] || '').toLowerCase() === 'confirmar'
    try {
      return m.reply(await summary(!confirm))
    } catch (error: any) {
      return m.reply(`(>_<) No se pudo revisar el pre-registro: ${error?.message || error}`)
    }
  },
}
