import { getMultiServerController } from '../../server/multiserver/service.ts'
import { subBotStore } from '../../core/subbots/store.ts'
import { formatBytes } from '../../core/utils.ts'

function short(value: unknown, max = 90) {
  const text = String(value || '').replace(/\s+/g, ' ').trim()
  return text.length > max ? `${text.slice(0, max)}...` : text
}

function chunkLines(text: string, max = 3_500) {
  const chunks: string[] = []
  let current = ''
  for (const line of text.split('\n')) {
    if (current && current.length + line.length + 1 > max) {
      chunks.push(current)
      current = line
    } else {
      current = current ? `${current}\n${line}` : line
    }
  }
  if (current) chunks.push(current)
  return chunks
}

function formatUptime(seconds: number) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0))
  const days = Math.floor(total / 86_400)
  const hours = Math.floor((total % 86_400) / 3_600)
  const minutes = Math.floor((total % 3_600) / 60)
  if (days) return `${days}d ${hours}h`
  if (hours) return `${hours}h ${minutes}m`
  return `${minutes}m`
}

export default {
  command: ['sv', 'servers', 'nodos'],
  category: 'owner',
  description: 'Muestra el estado de todos los servidores del sistema multi-servidor.',
  usage: '',
  example: ['#sv'],
  isOwner: true,
  async run({ m }: any) {
    try {
      const controller = await getMultiServerController()
      await controller.refreshAll(true)
      const snapshot = controller.snapshot()
      const names = new Map(snapshot.nodes.map(node => [node.id, node.name]))
      const lines = [
        '╭─〔 SERVIDORES · ESTADO 〕',
        `│ Nodos: ${snapshot.nodes.length} · Asignaciones: ${snapshot.assignments.length}`,
        '│',
      ]

      if (!snapshot.nodes.length) {
        lines.push(
          '│ No hay servidores configurados.',
          '│ Usa #addserver <ip> <puerto> <token> [nombre]',
          '╰────────────'
        )
        return m.reply(lines.join('\n'))
      }

      for (const node of snapshot.nodes) {
        const metrics = node.metrics
        lines.push(`│ ➛ ${node.name} [${node.status}]`)
        lines.push(
          `│   ${node.host}:${node.port} · ${node.bots.length}/${node.maxBots} bots · ${node.realBots ? 'real' : 'simulado'}`
        )
        if (metrics) {
          lines.push(
            `│   RAM libre ${formatBytes(metrics.memFree)} · CPU ${metrics.cpuPercent.toFixed(1)}%`
          )
          lines.push(
            `│   Load ${metrics.load1.toFixed(2)}/${metrics.cpuCores} · Score ${(node.score ?? 0).toFixed(2)} · host ${formatUptime(metrics.uptimeSec)}`
          )
        } else {
          lines.push('│   Sin métricas del agente.')
        }
        if (node.lastError) lines.push(`│   ! ${short(node.lastError)}`)
      }

      lines.push('│')
      if (!snapshot.assignments.length) {
        lines.push('│ Sin sub bots asignados a servidores remotos.')
      } else {
        lines.push('│ Asignaciones:')
        for (const assignment of snapshot.assignments) {
          const nodeName = names.get(assignment.nodeId) || assignment.nodeId
          lines.push(`│ ➛ ${assignment.botId} → ${nodeName} [${assignment.status}]`)
        }
      }

      try {
        const assigned = new Set(snapshot.assignments.map(item => item.botId))
        const records = await subBotStore.list()
        const local = records.filter(record => record.enabled && !assigned.has(record.botId))
        if (local.length) {
          lines.push('│')
          lines.push('│ En el servidor principal (local):')
          for (const record of local) lines.push(`│ ➛ ${record.botId} → local`)
        }
      } catch {
      }

      lines.push('╰────────────')
      for (const chunk of chunkLines(lines.join('\n'))) await m.reply(chunk)
      return
    } catch (error: any) {
      return m.reply(`(x_x) No pude consultar los servidores:\n${error?.message || error}`)
    }
  },
}
