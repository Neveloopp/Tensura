import { getAccount, setAccountName } from '../../core/economy.ts'
import { normalizeJid } from '../../core/utils.ts'
import { RARITIES, cardLabel, ensureRoster, equip, gachaInfo, ownedCards, pull, refreshRoster } from '../../core/gacha.ts'

export default {
  command: ['gacha', 'pull', 'coleccion', 'inventario', 'equipar'],
  category: 'economia',
  description: 'Invoca personajes de Raylais ACDB y administra tu colección.',
  run: async ({ sock, m, args, command, isOwner }: any) => {
    const jid = normalizeJid(m.sender)
    const action = String(command || '').toLowerCase()
    const sub = String(args[0] || '').toLowerCase()

    setAccountName(jid, m.pushName)

    if (action === 'equipar') {
      const result = equip(jid, args.join(' '))
      if (!result.ok) return m.reply(result.error)
      return m.reply(`✦ Carta activa: ${cardLabel(result.card)}`)
    }

    if (action === 'coleccion' || action === 'inventario') {
      const owned = ownedCards(jid)
      if (!owned.length) {
        return m.reply('Tu colección está vacía. Usa #gacha o #gacha 10 para invocar personajes.')
      }
      const lines = owned.slice(0, 40).map(item => {
        const active = item.card.id === getAccount(jid).activeCard ? ' ✦' : ''
        return `${RARITIES[item.card.rarity].icon} ${item.card.name}${active} ×${item.count} · ${item.card.anime}`
      })
      const extra = owned.length > 40 ? `\n… y ${owned.length - 40} más.` : ''
      return m.reply(`📚 *Colección de ${m.pushName || 'jugador'}*\n\n${lines.join('\n')}${extra}`)
    }

    if (sub === 'refrescar' || sub === 'actualizar') {
      if (!isOwner) return m.reply('Solo el owner puede actualizar el catálogo ACDB.')
      await m.reply('Consultando personajes en Raylais ACDB…')
      const before = gachaInfo().length
      const after = await refreshRoster(30, 12)
      return m.reply(
        after > before
          ? `Catálogo actualizado: ${after} personajes (+${after - before}).`
          : `Sin personajes nuevos. Catálogo actual: ${after}.`
      )
    }

    if (sub === 'info' || sub === 'personajes') {
      await ensureRoster()
      const list = gachaInfo()
      const counts = (['legendaria', 'epica', 'rara', 'comun'] as const)
        .map(rarity => `${RARITIES[rarity].icon} ${RARITIES[rarity].label}: ${list.filter(card => card.rarity === rarity).length}`)
        .join(' · ')
      return m.reply(
        `🌸 *Catálogo Raylais ACDB*\n\n${counts}\nTotal: ${list.length} personajes.\n\nUsa #gacha 1 (100 coins) o #gacha 10 (900 coins).`
      )
    }

    const count = sub === '10' || sub === 'x10' ? 10 : 1
    await m.reply(count === 10 ? 'Invocando 10 personajes…' : 'Invocando un personaje…')
    const result = await pull(jid, count)
    if (!result.ok) return m.reply(result.error)

    const results = result.results || []
    const lines = results.map((entry, index) => {
      const base = `${index + 1}. ${RARITIES[entry.card.rarity].icon} *${entry.card.name}*\n   ${entry.card.anime} · Poder ${entry.card.power}`
      return entry.duplicate ? `${base}\n   ♻️ Duplicado → +${entry.shards} fragmentos` : base
    })
    const best = [...results].sort(
      (left, right) =>
        (['legendaria', 'epica', 'rara', 'comun'] as const).indexOf(left.card.rarity) -
          (['legendaria', 'epica', 'rara', 'comun'] as const).indexOf(right.card.rarity) ||
        right.card.power - left.card.power
    )[0]

    const caption = `🎴 *Invocación${count === 10 ? ' x10' : ''}*\n\n${lines.join('\n')}\n\n💰 Costo: ${result.cost} coins · Saldo: ${result.account?.coins ?? 0}\n🔄 Pity: ${result.account?.pity ?? 0}/80 · Épica: ${result.account?.epicPity ?? 0}/10`

    if (best?.card.image) {
      try {
        return await m.send({ image: { url: best.card.image }, caption })
      } catch {}
    }
    return m.reply(caption)
  },
}
