import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { fetchLatestWaWebVersion } from '@whiskeysockets/baileys'

export const BAILEYS_WA_VERSION: [number, number, number] = [2, 3000, 1057510314]
export const BAILEYS_PACKAGE_VERSION = '7.2.3'

export function androidPhoneBrowser(browser = 'Chrome'): [string, string, string] {
  return [browser, 'Android', '15']
}

export function installedBaileysVersion(): string {
  try {
    const file = fileURLToPath(
      new URL('../node_modules/@whiskeysockets/baileys/package.json', import.meta.url)
    )
    const version = String(JSON.parse(fs.readFileSync(file, 'utf8'))?.version || '').trim()
    return version || 'unknown'
  } catch {
    return BAILEYS_PACKAGE_VERSION
  }
}

export async function resolveBaileysVersion(): Promise<[number, number, number]> {
  try {
    const { version } = await fetchLatestWaWebVersion()
    if (Array.isArray(version) && version.length === 3) {
      const fetched = version as [number, number, number]
      if (fetched[2] >= BAILEYS_WA_VERSION[2]) return fetched
    }
  } catch {}
  return BAILEYS_WA_VERSION
}
