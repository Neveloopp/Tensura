/*
 * Menú principal y ayuda por comando.
 */
import botConfig from '../../settings.ts'
import { commands, getCategories, getCommandsByCategory } from '../../core/system/comandos.ts'
import { formatMs } from '../../core/utils.ts'

const CATEGORY_INFO: Record<string, { icon: string; label: string }> = {
  info: { icon: 'ℹ️', label: 'INFORMACIÓN' },
  grupo: { icon: '👥', label: 'GRUPOS' },
  dow: { icon: '📥', label: 'DESCARGAS' },
  sticker: { icon: '🎨', label: 'STICKERS' },
  otros: { icon: '🧩', label: 'OTROS' },
  owner: { icon: '🛡️', label: 'OWNER' },
}

function categoryInfo(category: string) {
  return CATEGORY_INFO[category] || { icon: '📦', label: category.toUpperCase() }
}

function botName(settings: any) {
  return String(settings?.namebot || botConfig.botName)
}

function botName2(settings: any) {
  return String(settings?.namebot2 || botConfig.botName2 || botName(settings))
}

function buildClassic(settings: any, pushName: string, prefix: string) {
  const visible = commands.filter(command => !command.hidden)
  const categories = getCategories()
  const uptime = formatMs(process.uptime() * 1000)
  const lines = [
    `╭─〔 ${botName(settings).toUpperCase()} 〕`,
    `│ ฅ^•ﻌ•^ฅ Hola, ${pushName || 'usuario'}`,
    '│',
    `│ ➛ Prefijo: ${prefix || '(sin prefijo)'}`,
    `│ ➛ Comandos: ${visible.length}`,
    `│ ➛ Uptime: ${uptime}`,
    `│ ➛ Owner: ${settings.owner || botConfig.owner[0] || '—'}`,
    '╰────────────',
    '',
  ]
  for (const category of categories) {
    const list = getCommandsByCategory(category)
    if (!list.length) continue
    const info = categoryInfo(category)
    lines.push(`╭─〔 ${info.icon} ${info.label} 〕`)
    for (const command of list) {
      const usage = command.usage ? ` ${command.usage}` : ''
      lines.push(`│ ✦ ${prefix}${command.name}${usage}`)
    }
    lines.push('╰────────────', '')
  }
  lines.push(
    `> ${botName2(settings)} · v${botConfig.version}`,
    settings.link ? `> ${settings.link}` : ''
  )
  return lines.filter(line => line !== '').join('\n')
}

function buildMinimal(settings: any, pushName: string, prefix: string) {
  const visible = commands.filter(command => !command.hidden)
  const lines = [
    `✦ ${botName(settings)}`,
    `${pushName || 'usuario'} · ${visible.length} comandos · prefijo ${prefix || '—'}`,
    '',
  ]
  for (const category of getCategories()) {
    const list = getCommandsByCategory(category)
    if (!list.length) continue
    lines.push(`— ${categoryInfo(category).label}`)
    for (const command of list) lines.push(`  ${prefix}${command.name}`)
    lines.push('')
  }
  lines.push(`> ${botName2(settings)} · v${botConfig.version}`)
  return lines.join('\n').trim()
}

function buildCards(settings: any, pushName: string, prefix: string) {
  const visible = commands.filter(command => !command.hidden)
  const uptime = formatMs(process.uptime() * 1000)
  const lines = [
    `┏━━━━━━━━━━━━━━━━━━┓`,
    `┃ ${botName(settings).toUpperCase().slice(0, 18).padEnd(18)} ┃`,
    `┗━━━━━━━━━━━━━━━━━━┛`,
    `Hola ${pushName || 'usuario'} · ${visible.length} comandos`,
    `Prefijo: ${prefix || '—'} · Uptime: ${uptime}`,
    '',
  ]
  for (const category of getCategories()) {
    const list = getCommandsByCategory(category)
    if (!list.length) continue
    const info = categoryInfo(category)
    lines.push(`${info.icon} ${info.label}`)
    lines.push(list.map(command => `  ▸ ${prefix}${command.name}`).join('\n'))
    lines.push('')
  }
  lines.push(`> ${botName2(settings)} · v${botConfig.version}`)
  return lines.join('\n').trim()
}

function categoryBlocks(prefix: string, style: string) {
  const lines: string[] = []
  for (const category of getCategories()) {
    const list = getCommandsByCategory(category)
    if (!list.length) continue
    const info = categoryInfo(category)
    if (style === 'minimal') {
      lines.push(`— ${info.label}`)
      for (const command of list) lines.push(`  ${prefix}${command.name}`)
      lines.push('')
      continue
    }
    if (style === 'tarjetas') {
      lines.push(`${info.icon} ${info.label}`)
      lines.push(list.map(command => `  ▸ ${prefix}${command.name}`).join('\n'))
      lines.push('')
      continue
    }
    lines.push(`╭─〔 ${info.icon} ${info.label} 〕`)
    for (const command of list) {
      const usage = command.usage ? ` ${command.usage}` : ''
      lines.push(`│ ✦ ${prefix}${command.name}${usage}`)
    }
    lines.push('╰────────────', '')
  }
  return lines.join('\n').trim()
}

function buildCustom(settings: any, pushName: string, prefix: string, style: string) {
  const template = String(settings.menuCustom || '').trim()
  if (!template) return ''
  const visible = commands.filter(command => !command.hidden)
  const values: Record<string, string> = {
    nombre: botName(settings),
    nombre2: botName2(settings),
    prefijo: prefix || '',
    usuario: pushName || 'usuario',
    comandos: String(visible.length),
    uptime: formatMs(process.uptime() * 1000),
    owner: String(settings.owner || botConfig.owner[0] || ''),
    link: String(settings.link || ''),
    categorias: categoryBlocks(prefix, style),
  }
  values.menu = values.categorias
  let text = template
  for (const [key, value] of Object.entries(values)) {
    text = text.split(`{${key}}`).join(value)
  }
  return text.trim()
}

function buildMenu(settings: any, pushName: string, prefix: string, style = 'clasico') {
  if (style === 'minimal') return buildMinimal(settings, pushName, prefix)
  if (style === 'tarjetas') return buildCards(settings, pushName, prefix)
  return buildClassic(settings, pushName, prefix)
}

function commandHelp(name: string, prefix: string) {
  const command = commands.find(item => item.name === name || item.aliases.includes(name))
  if (!command) return ''

  const lines = [
    `╭─〔 COMANDO: ${command.name} 〕`,
    `│ ${command.description}`,
    `│`,
    `│ ➛ Categoría: ${command.category}`,
    `│ ➛ Uso: ${prefix}${command.name}${command.usage ? ` ${command.usage}` : ''}`,
  ]

  if (command.aliases.length) lines.push(`│ ➛ Alias: ${command.aliases.join(', ')}`)
  if (command.isAdmin) lines.push('│ ➛ Solo administradores')
  if (command.botAdmin) lines.push('│ ➛ El bot debe ser administrador')
  if (command.groupOnly) lines.push('│ ➛ Solo grupos')
  if (command.example?.length) {
    lines.push('│', '│ Ejemplos:')
    for (const example of command.example.slice(0, 4)) lines.push(`│   ${example}`)
  }

  lines.push('╰────────────')
  return lines.join('\n')
}

function mediaKind(url: string, configured: string) {
  if (configured === 'video' || configured === 'image') return configured
  const clean = String(url || '').split('?')[0].toLowerCase()
  if (/\.(png|jpe?g|webp|gif)$/.test(clean)) return 'image'
  if (/\.(mp4|webm|mov|m4v)$/.test(clean)) return 'video'
  return 'auto'
}

async function sendMenuMedia(m: any, settings: any, text: string, compactText: string) {
  const media = String(settings.menuGif || botConfig.menuGif || '').trim()
  const kind = mediaKind(media, String(settings.menuType || 'auto'))
  const captions = [...new Set([text.length > 1024 ? compactText : text, compactText])]

  const sendImage = async (url: string) => {
    for (const caption of captions) {
      try {
        return await m.send({ image: { url }, caption })
      } catch {}
    }
    return null
  }
  const sendVideo = async (url: string) => {
    for (const caption of captions) {
      try {
        return await m.send({
          video: { url },
          mimetype: 'video/mp4',
          gifPlayback: true,
          caption,
        })
      } catch {}
    }
    return null
  }

  if (media) {
    if (kind === 'image') {
      const sent = await sendImage(media)
      if (sent) return sent
    } else {
      const sent = await sendVideo(media)
      if (sent) return sent
      if (kind === 'auto') {
        const image = await sendImage(media)
        if (image) return image
      }
    }
  }

  if (settings.banner) {
    const sent = await sendImage(String(settings.banner))
    if (sent) return sent
  }
  return null
}

export default {
  command: ['menu', 'help', 'allmenu', 'comandos'],
  category: 'info',
  description: 'Muestra el menú completo de Tensura o la ayuda de un comando.',
  usage: '[comando]',
  example: ['#menu', '#help sticker'],
  async run({ m, args, prefix, usedPrefix, settings }: any) {
    const activePrefix = prefix || usedPrefix || botConfig.prefixes[0]

    if (args[0]) {
      const help = commandHelp(String(args[0]).toLowerCase(), activePrefix)
      return m.reply(help || `ꕤ No encontré el comando *${args[0]}*.`)
    }

    const style = String(settings.menuStyle || 'clasico')
    const custom = buildCustom(settings, m.pushName, activePrefix, style)
    if (custom && custom.length > 1024) {
      const sent = await sendMenuMedia(m, settings, '', '')
      await m.reply(custom)
      return sent
    }
    const text = custom || buildMenu(settings, m.pushName, activePrefix, style)
    const compactText = custom && custom.length <= 1024
      ? custom
      : buildMenu(settings, m.pushName, activePrefix, 'minimal')
    const sent = await sendMenuMedia(m, settings, text, compactText)
    if (sent) return sent

    return m.reply(text)
  },
}
