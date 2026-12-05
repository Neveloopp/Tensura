import { fetchLatestWaWebVersion } from '@whiskeysockets/baileys'

export const BAILEYS_WA_VERSION: [number, number, number] = [2, 3000, 1057510314]
export const BAILEYS_PACKAGE_VERSION = '7.0.0-rc14'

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
