#!/usr/bin/env node
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const defaultTarget = path.join(
  repoRoot,
  'node_modules/@whiskeysockets/baileys/lib/Socket/messages-send.js'
)
const defaultValidationTarget = path.join(
  repoRoot,
  'node_modules/@whiskeysockets/baileys/lib/Utils/validate-connection.js'
)
const defaultCompanionTarget = path.join(
  repoRoot,
  'node_modules/@whiskeysockets/baileys/lib/Utils/companion-reg-client-utils.js'
)

export function patchBaileysAndroidIdentity(
  validationFile = defaultValidationTarget,
  companionFile = defaultCompanionTarget
) {
  if (!fs.existsSync(validationFile) || !fs.existsSync(companionFile)) {
    return { patched: false, changed: false, missing: true }
  }
  let changed = false
  const validation = fs.readFileSync(validationFile, 'utf8')
  if (!validation.includes("device: config.browser[1].toLocaleLowerCase().includes('android')")) {
    const devicePattern = /^([ \t]*)device: 'Desktop',$/m
    if (!devicePattern.test(validation)) {
      throw new Error(
        'No se encontró device Desktop en getUserAgent de Baileys; ajusta scripts/patch-baileys.mjs.'
      )
    }
    const updated = validation.replace(
      devicePattern,
      (_, indent) =>
        `${indent}device: config.browser[1].toLocaleLowerCase().includes('android') ? 'Android' : 'Desktop',`
    )
    fs.writeFileSync(validationFile, updated, 'utf8')
    changed = true
  }

  let companion = fs.readFileSync(companionFile, 'utf8')
  if (!companion.includes('const name = android ? os : browserName;')) {
    const companionPattern =
      /export const getCompanionWebClientType = \(\[os, browserName\]\) => \{\s*if \(browserName === 'Desktop'\) \{\s*return os === 'Windows' \? CompanionWebClientType\.UWP : CompanionWebClientType\.ELECTRON;\s*\}\s*return BROWSER_TO_COMPANION_WEB_CLIENT\[browserName\] \|\| CompanionWebClientType\.OTHER_WEB_CLIENT;\s*\}/
    if (!companionPattern.test(companion)) {
      throw new Error(
        'No se encontró getCompanionWebClientType en Baileys; ajusta scripts/patch-baileys.mjs.'
      )
    }
    companion = companion.replace(
      companionPattern,
      `export const getCompanionWebClientType = ([os, browserName]) => {
    const android = browserName.toLowerCase().includes('android');
    const name = android ? os : browserName;
    if (name === 'Desktop') {
        return os === 'Windows' ? CompanionWebClientType.UWP : CompanionWebClientType.ELECTRON;
    }
    return BROWSER_TO_COMPANION_WEB_CLIENT[name] || CompanionWebClientType.OTHER_WEB_CLIENT;
}`
    )
    changed = true
  }
  if (companion.includes('display: `${browserName} (${os})`')) {
    companion = companion.replace(
      'display: `${browserName} (${os})`',
      'display: `${os} (${browserName})`'
    )
    changed = true
  }
  if (!companion.includes('display: `${os} (${browserName})`')) {
    throw new Error(
      'No se encontró el display de emparejamiento Android en Baileys; ajusta scripts/patch-baileys.mjs.'
    )
  }
  if (changed) fs.writeFileSync(companionFile, companion, 'utf8')
  return { patched: true, changed, missing: false }
}

export function patchBaileysMessagesSend(filePath = defaultTarget) {
  if (!fs.existsSync(filePath)) return { patched: false, changed: false, missing: true }
  const source = fs.readFileSync(filePath, 'utf8')
  if (source.includes('else if (message.stickerPackMessage)')) {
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
    const sticker = patchBaileysMessagesSend()
    const identity = patchBaileysAndroidIdentity()
    if (sticker.missing && identity.missing) {
      console.warn('[patch-baileys] Baileys no está instalado; se omiten los parches.')
    } else {
      console.log(
        `[patch-baileys] sticker_pack: ${sticker.missing ? 'omitido' : sticker.changed ? 'aplicado' : 'ya aplicado'}`
      )
      console.log(
        `[patch-baileys] identidad Android: ${identity.missing ? 'omitido' : identity.changed ? 'aplicada' : 'ya aplicada'}`
      )
    }
  } catch (error) {
    console.warn(`[patch-baileys] No se pudieron aplicar los parches: ${error?.message || error}`)
  }
}
