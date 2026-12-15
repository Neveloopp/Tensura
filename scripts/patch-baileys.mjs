#!/usr/bin/env node
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const defaultTarget = path.join(
  repoRoot,
  'node_modules/@whiskeysockets/baileys/lib/Socket/messages-send.js'
)

export function patchBaileysMessagesSend(filePath = defaultTarget) {
  if (!fs.existsSync(filePath)) return { patched: false, changed: false, missing: true }
  const source = fs.readFileSync(filePath, 'utf8')
  if (source.includes("return 'sticker_pack'")) {
    return { patched: true, changed: false, missing: false }
  }
  const pattern = /([ \t]*)else if \(message\.stickerMessage\) \{\s*return 'sticker';\s*\}/
  if (!pattern.test(source)) {
    throw new Error(
      'No se encontró el bloque getMediaType de stickerMessage en Baileys; ajusta scripts/patch-baileys.mjs.'
    )
  }
  const updated = source.replace(
    pattern,
    (match, indent) =>
      `${match}\n${indent}else if (message.stickerPackMessage) {\n${indent}    return 'sticker_pack';\n${indent}}`
  )
  fs.writeFileSync(filePath, updated, 'utf8')
  return { patched: true, changed: true, missing: false }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const result = patchBaileysMessagesSend()
    if (result.missing) {
      console.warn('[patch-baileys] Baileys no está instalado; se omite el parche.')
    } else {
      console.log(
        result.changed
          ? '[patch-baileys] Parche sticker_pack aplicado a Baileys.'
          : '[patch-baileys] Parche sticker_pack ya aplicado.'
      )
    }
  } catch (error) {
    console.warn(
      `[patch-baileys] No se pudo aplicar el parche sticker_pack: ${error?.message || error}`
    )
  }
}
