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

const MENU_CAPTION_LIMIT = 1024
const MENU_TEXT_LIMIT = 4096

function splitMenuText(text: string, limit: number): [string, string] {
  if (text.length <= limit) return [text, '']
  let cut = text.lastIndexOf('\n', limit)
  if (cut < Math.floor(limit * 0.5)) {
    const space = text.lastIndexOf(' ', limit)
    cut = space > cut ? space : limit
  }
  if (cut <= 0) cut = limit
  return [text.slice(0, cut).trimEnd(), text.slice(cut).replace(/^\n+/, '').trimStart()]
}

function menuMediaCandidates(settings: any) {
  const media = String(settings.menuGif || botConfig.menuGif || '').trim()
  const kind = mediaKind(media, String(settings.menuType || 'auto'))
  const image = (url: string) => ({ kind: 'image' as const, content: { image: { url } } })
  const video = (url: string) => ({
    kind: 'video' as const,
    content: { video: { url }, mimetype: 'video/mp4', gifPlayback: true },
  })
  const candidates: Array<{ kind: 'image' | 'video'; content: any }> = []
  if (media) {
    if (kind === 'image') candidates.push(image(media))
    else {
      candidates.push(video(media))
      if (kind === 'auto') candidates.push(image(media))
    }
  }
  if (settings.banner) candidates.push(image(String(settings.banner)))
  return candidates
}

async function sendMenuText(m: any, text: string) {
  let pending = text
  let sent: any = null
  while (pending) {
    const [chunk, rest] = splitMenuText(pending, MENU_TEXT_LIMIT)
    sent = await m.reply(chunk)
    pending = rest
  }
  return sent
}

async function sendMenu(m: any, settings: any, text: string) {
  const candidates = menuMediaCandidates(settings)
  if (!candidates.length) return m.reply(text)

  const [caption, rest] = splitMenuText(text, MENU_CAPTION_LIMIT)
  for (const candidate of candidates) {
    try {
      const sent = await m.send({ ...candidate.content, caption })
      if (sent) {
        if (rest) await sendMenuText(m, rest)
        return sent
      }
    } catch {}
  }
  return m.reply(text)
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
    const text = custom || buildMenu(settings, m.pushName, activePrefix, style)
    return sendMenu(m, settings, text)
  },
}
