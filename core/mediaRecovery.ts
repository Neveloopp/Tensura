import {
  decryptMediaRetryData,
  encryptMediaRetryRequest,
  getUrlFromDirectPath,
  proto,
} from '@whiskeysockets/baileys'
import { getQuotedMedia } from './mediaCache.ts'
import { messageType, normalizeJid, unwrapMessage } from './utils.ts'

export const MEDIA_RETRY_TIMEOUT_MS = 12_000

const SILENT_LOGGER = {
  trace() {},
  debug() {},
  info() {},
  warn() {},
  error() {},
  fatal() {},
  child() {
    return this
  },
}

type MediaInfo = {
  inner: any
  type: string
  content: any
}

function mediaInfo(raw: any): MediaInfo | null {
  const inner = unwrapMessage(raw?.message)
  const type = inner ? messageType(inner) : ''
  const content = type ? inner?.[type] : null
  if (!content || typeof content !== 'object') return null
  return { inner, type, content }
}

function isMissing(value: any): boolean {
  if (value === undefined || value === null || value === '') return true
  if ((Buffer.isBuffer(value) || value instanceof Uint8Array) && value.length === 0) return true
  return false
}

function hasLocation(content: any): boolean {
  return Boolean(content?.directPath || content?.url || content?.thumbnailDirectPath)
}

export function hasDownloadLocation(raw: any): boolean {
  const info = mediaInfo(raw)
  return Boolean(info && hasLocation(info.content))
}

export function ensureMediaUrl(raw: any): any {
  const info = mediaInfo(raw)
  const content = info?.content
  if (!content) return null
  if (content.directPath && !content.url) {
    content.url = getUrlFromDirectPath(String(content.directPath))
  }
  return content
}

const MERGE_FIELDS = [
  'directPath',
  'url',
  'thumbnailDirectPath',
  'mediaKey',
  'fileSha256',
  'fileEncSha256',
  'mimetype',
  'fileName',
  'title',
  'ptt',
  'gifPlayback',
  'viewOnce',
  'caption',
]

export function mergeCachedMedia(raw: any): boolean {
  try {
    if (!raw || typeof raw !== 'object') return false
    const id = raw?.key?.id
    if (!id) return false
    const cached = getQuotedMedia(id, raw?.key?.remoteJid || '')
    const cachedInfo = mediaInfo(cached)
    if (!cachedInfo) return false
    const info = mediaInfo(raw)
    if (!info) {
      raw.message = cached.message
      return true
    }
    if (info.type !== cachedInfo.type) return false
    if (hasLocation(info.content) && !isMissing(info.content.mediaKey)) return false
    let changed = false
    for (const field of MERGE_FIELDS) {
      if (!isMissing(info.content[field]) || isMissing(cachedInfo.content[field])) continue
      info.content[field] = cachedInfo.content[field]
      changed = true
    }
    return changed
  } catch {
    return false
  }
}

function retryKeys(raw: any): any[] {
  const key = raw?.key || {}
  const id = String(key.id || '')
  const remoteJid = normalizeJid(key.remoteJid || '')
  if (!id || !remoteJid) return []
  const participant = normalizeJid(key.participant || '')
  const base: any = { id, remoteJid, fromMe: Boolean(key.fromMe) }
  if (participant) base.participant = participant
  const keys = [base]
  if (!participant) keys.push({ ...base, fromMe: !base.fromMe })
  return keys
}

function timeoutError(): Error {
  return new Error('Tiempo de espera agotado al pedir la recarga del archivo multimedia.')
}

async function requestRetryWithSocket(sock: any, key: any, mediaKey: any): Promise<any> {
  const meId = sock?.authState?.creds?.me?.id || sock?.user?.id
  if (!meId || typeof sock?.sendNode !== 'function' || typeof sock?.ev?.on !== 'function') {
    throw new Error('El socket no puede solicitar la recarga del archivo multimedia.')
  }
  return new Promise((resolve, reject) => {
    let settled = false
    let timer: NodeJS.Timeout | undefined
    const onUpdate = (updates: any[]) => {
      try {
        for (const update of updates || []) {
          if (!update || String(update?.key?.id || '') !== key.id) continue
          if (update.key?.remoteJid && normalizeJid(update.key.remoteJid) !== key.remoteJid) continue
          if (update.error) {
            finish(new Error(String(update.error?.message || 'La recarga del archivo falló.')))
            return
          }
          if (!update.media) continue
          const media = decryptMediaRetryData(update.media, mediaKey, key.id)
          if (media.result !== proto.MediaRetryNotification.ResultType.SUCCESS) {
            const label =
              proto.MediaRetryNotification.ResultType[media.result as unknown as number] ||
              String(media.result)
            finish(new Error(`Media re-upload failed by device (${label})`))
            return
          }
          if (!media.directPath) {
            finish(new Error('La recarga no devolvió un directPath válido.'))
            return
          }
          finish(null, {
            directPath: String(media.directPath),
            url: getUrlFromDirectPath(String(media.directPath)),
          })
          return
        }
      } catch (error) {
        finish(error instanceof Error ? error : new Error(String(error)))
      }
    }
    const finish = (error?: Error | null, value?: any) => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      try {
        sock.ev.off?.('messages.media-update', onUpdate)
      } catch {}
      if (error) reject(error)
      else resolve(value)
    }
    timer = setTimeout(() => finish(timeoutError()), MEDIA_RETRY_TIMEOUT_MS)
    timer.unref?.()
    try {
      sock.ev.on('messages.media-update', onUpdate)
      const node = encryptMediaRetryRequest(key, mediaKey, meId)
      Promise.resolve(sock.sendNode(node)).catch((error: any) =>
        finish(error instanceof Error ? error : new Error(String(error)))
      )
    } catch (error) {
      finish(error instanceof Error ? error : new Error(String(error)))
    }
  })
}

async function requestRetryWithUpdateMedia(sock: any, raw: any, key: any): Promise<any> {
  if (typeof sock?.updateMediaMessage !== 'function') {
    throw new Error('El socket no puede solicitar la recarga del archivo multimedia.')
  }
  const retryMessage = { key, message: raw.message }
  let timer: NodeJS.Timeout | undefined
  try {
    await Promise.race([
      sock.updateMediaMessage(retryMessage),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(timeoutError()), MEDIA_RETRY_TIMEOUT_MS)
        timer.unref?.()
      }),
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
  const info = mediaInfo(retryMessage)
  if (!info?.content?.directPath) {
    throw new Error('La recarga no devolvió un directPath válido.')
  }
  return {
    directPath: String(info.content.directPath),
    url: String(info.content.url || getUrlFromDirectPath(String(info.content.directPath))),
  }
}

export async function recoverMediaLocation(
  raw: any,
  sock: any,
  options: { force?: boolean } = {}
): Promise<any> {
  mergeCachedMedia(raw)
  const info = mediaInfo(raw)
  if (!info?.content) throw new Error('El mensaje no contiene un archivo multimedia válido.')
  if (hasLocation(info.content) && !options.force) return ensureMediaUrl(raw)
  if (!info.content.mediaKey) {
    throw new Error('El mensaje citado no incluye la clave del archivo multimedia.')
  }
  const keys = retryKeys(raw)
  if (!keys.length) throw new Error('El mensaje citado no tiene un identificador válido.')
  let lastError: any = null
  for (const key of keys) {
    try {
      const location =
        typeof sock?.sendNode === 'function' && typeof sock?.ev?.on === 'function'
          ? await requestRetryWithSocket(sock, key, info.content.mediaKey)
          : await requestRetryWithUpdateMedia(sock, raw, key)
      info.content.directPath = location.directPath
      info.content.url = location.url || getUrlFromDirectPath(location.directPath)
      return ensureMediaUrl(raw)
    } catch (error) {
      lastError = error
    }
  }
  throw lastError instanceof Error
    ? lastError
    : new Error('No se pudo recuperar la ubicación del archivo multimedia.')
}

export function mediaDownloadContext(sock: any, raw: any) {
  return {
    logger: sock?.logger || SILENT_LOGGER,
    reuploadRequest: async (message: any) => {
      await recoverMediaLocation(message || raw, sock, { force: true })
      return message || raw
    },
  }
}
