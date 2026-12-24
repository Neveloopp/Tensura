/*
 * Descargas y APIs usadas por los comandos de dow/.
 * Todas las claves salen de settings.ts / .env.
 */
import fs from 'fs'
import path from 'path'
import axios from 'axios'
import { Readable, Transform } from 'stream'
import { pipeline } from 'stream/promises'
import botConfig from '../settings.ts'
import { ensureTmpDir, extensionFromMime, formatBytes, sanitizeFilename, tempFile } from './utils.ts'
import { Youtube } from './youtube.ts'

const API_TIMEOUT_MS = 30_000
const TEXT_TIMEOUT_MS = 30_000
const BUFFER_TIMEOUT_MS = 90_000
const FILE_TIMEOUT_MS = 120_000
const SEARCH_TIMEOUT_MS = 20_000

function withDeadline<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined
  return Promise.race([
    promise,
    new Promise<T>((_, reject) => {
      timer = setTimeout(() => reject(new Error(message)), ms)
      timer.unref?.()
    }),
  ]).finally(() => {
    if (timer) clearTimeout(timer)
  })
}

export const http = axios.create({
  timeout: API_TIMEOUT_MS,
  maxRedirects: 5,
  headers: {
    'User-Agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  },
})

const BROWSER_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  Accept: '*/*',
  'Accept-Language': 'es-ES,es;q=0.9,en;q=0.8',
}

export async function getJson(url: string, config: any = {}) {
  try {
    const response = await http.get(url, { ...config, responseType: 'json' })
    return response.data
  } catch (error: any) {
    const data = error?.response?.data
    const message =
      typeof data?.error === 'string'
        ? data.error
        : data?.error?.message || data?.message
    if (message) throw new Error(message)
    throw error
  }
}

export async function getText(url: string, config: any = {}) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), Number(config.timeout) || TEXT_TIMEOUT_MS)
  try {
    const response = await fetch(url, {
      headers: { ...BROWSER_HEADERS, ...(config.headers || {}) },
      redirect: 'follow',
      signal: controller.signal,
    })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    return await response.text()
  } finally {
    clearTimeout(timer)
  }
}

export async function getBuffer(url: string, maxBytes = botConfig.download.maxBytes) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), BUFFER_TIMEOUT_MS)
  try {
    const response = await fetch(url, { headers: BROWSER_HEADERS, redirect: 'follow', signal: controller.signal })
    if (!response.ok) throw new Error(`No se pudo descargar el archivo (HTTP ${response.status}).`)
    const contentType = String(response.headers.get('content-type') || '').toLowerCase()
    if (contentType.includes('text/html')) {
      throw new Error('La API devolvió una página en vez del archivo.')
    }
    const length = Number(response.headers.get('content-length') || 0)
    if (length && length > maxBytes) {
      throw new Error(`El archivo pesa ${formatBytes(length)} y el límite es ${formatBytes(maxBytes)}.`)
    }
    const buffer = Buffer.from(await response.arrayBuffer())
    if (buffer.length > maxBytes) {
      throw new Error(`El archivo pesa ${formatBytes(buffer.length)} y el límite es ${formatBytes(maxBytes)}.`)
    }
    return buffer
  } finally {
    clearTimeout(timer)
  }
}

export async function downloadToFile(
  url: string,
  filePath: string,
  maxBytes = botConfig.download.maxBytes
) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), FILE_TIMEOUT_MS)
  try {
    const response = await fetch(url, { headers: BROWSER_HEADERS, redirect: 'follow', signal: controller.signal })
    if (!response.ok || !response.body) {
      throw new Error(`No se pudo descargar el archivo (HTTP ${response.status}).`)
    }

    const length = Number(response.headers.get('content-length') || 0)
    if (length && length > maxBytes) {
      throw new Error(`El archivo pesa ${formatBytes(length)} y el límite es ${formatBytes(maxBytes)}.`)
    }

    let total = 0
    const counter = new Transform({
      transform(chunk, _encoding, callback) {
        total += chunk.length
        if (total > maxBytes) {
          callback(new Error(`El archivo supera el límite de ${formatBytes(maxBytes)}.`))
          return
        }
        callback(null, chunk)
      },
    })

    await pipeline(Readable.fromWeb(response.body as any), counter, fs.createWriteStream(filePath))
    return {
      size: total || length,
      contentType: String(response.headers.get('content-type') || ''),
      filename: filenameFromHeaders(response.headers.get('content-disposition')) || path.basename(filePath),
    }
  } catch (error) {
    fs.rmSync(filePath, { force: true })
    throw error
  } finally {
    clearTimeout(timer)
  }
}

function filenameFromHeaders(value: any): string {
  const header = String(value || '')
  const utf8 = header.match(/filename\*=UTF-8''([^;]+)/i)
  if (utf8) {
    try {
      return decodeURIComponent(utf8[1])
    } catch {}
  }
  const basic = header.match(/filename="?([^";]+)"?/i)
  return basic ? basic[1] : ''
}

export function ensureDownloadDir() {
  ensureTmpDir()
  return ensureTmpDir()
}

export function downloadFile(prefix: string, extension: string) {
  return tempFile(prefix, extension)
}

export function cleanup(...files: (string | null | undefined)[]) {
  for (const file of files) {
    if (!file) continue
    try {
      fs.rmSync(file, { force: true })
    } catch {}
  }
}

export { formatBytes, sanitizeFilename }

export async function evogb(endpoint: string, params: Record<string, any> = {}) {
  const url = new URL(`${botConfig.api.evogb.url}${endpoint}`)
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') {
      url.searchParams.set(key, String(value))
    }
  }
  url.searchParams.set('key', botConfig.api.evogb.key)
  return getJson(url.toString())
}

export async function raylais(
  endpoint: string,
  params: Record<string, any> = {},
  config: any = {}
) {
  const url = new URL(`${botConfig.api.raylais.url}${endpoint}`)
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') {
      url.searchParams.set(key, String(value))
    }
  }
  return getJson(url.toString(), {
    ...config,
    headers: {
      'x-api-key': botConfig.api.raylais.key,
      ...(config.headers || {}),
    },
  })
}

export type RaylaisUploadInput = {
  data: Buffer
  filename?: string
  mimetype?: string
  key?: string
  baseUrl?: string
  timeoutMs?: number
}

export type RaylaisUploadResult = {
  url: string
  raw: any
}

function raylaisUploadError(status: number, detail: string) {
  const clean = String(detail || '').replace(/\s+/g, ' ').trim().slice(0, 180)
  if (status === 400) {
    return `Raylais rechazó el archivo: ${clean || 'No file provided'}.`
  }
  if (status === 401 || status === 403) {
    return 'Raylais rechazó la clave API: clave ausente o inválida.'
  }
  if (status === 429) {
    return 'Raylais agotó el límite mensual de subidas.'
  }
  if (status >= 500) {
    return `Raylais no pudo leer el archivo o subirlo a GitHub${clean ? `: ${clean}` : '.'}`
  }
  return `Raylais respondió HTTP ${status}${clean ? `: ${clean}` : '.'}`
}

export async function raylaisUpload(input: RaylaisUploadInput): Promise<RaylaisUploadResult> {
  const key = String(input?.key ?? botConfig.api.raylais.key ?? '').trim()
  if (!key) throw new Error('Falta configurar la clave API de Raylais.')
  const data = input?.data
  if (!Buffer.isBuffer(data) || !data.length) {
    throw new Error('El archivo para subir a Raylais está vacío.')
  }
  const baseUrl = String(input?.baseUrl ?? botConfig.api.raylais.url ?? 'https://app.raylais.cc.cd')
    .trim()
    .replace(/\/+$/, '')
  if (!/^https?:\/\//i.test(baseUrl)) {
    throw new Error('La URL base de Raylais no es válida.')
  }
  const mimetype = String(input?.mimetype || 'application/octet-stream').trim()
  let filename = sanitizeFilename(input?.filename || 'archivo', 'archivo')
  if (!/\.[A-Za-z0-9]{2,5}$/.test(filename)) {
    filename += extensionFromMime(mimetype, '.bin')
  }

  const form = new FormData()
  form.append('file', new Blob([new Uint8Array(data)], { type: mimetype }), filename)

  const timeoutMs = Math.max(5_000, Number(input?.timeoutMs || 60_000))
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetch(`${baseUrl}/api/cdnupload`, {
      method: 'POST',
      headers: {
        'x-api-key': key,
        accept: 'application/json',
      },
      body: form,
      signal: controller.signal,
    })
    let body: any = null
    try {
      body = await response.json()
    } catch {
      body = null
    }
    if (!response.ok) {
      throw new Error(raylaisUploadError(response.status, body?.error || body?.message || ''))
    }
    const url = String(body?.result?.url || '').trim()
    if (body?.success !== true || !url) {
      throw new Error(
        raylaisUploadError(
          response.status,
          body?.error || body?.message || 'La respuesta de Raylais no incluyó una URL.'
        )
      )
    }
    let parsed: URL
    try {
      parsed = new URL(url)
    } catch {
      throw new Error('Raylais devolvió una URL inválida.')
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('Raylais devolvió una URL inválida.')
    }
    return { url, raw: body }
  } catch (error: any) {
    if (error?.name === 'AbortError') {
      throw new Error('Raylais tardó demasiado en responder.')
    }
    throw error
  } finally {
    clearTimeout(timer)
  }
}

export function parseYouTubeId(value: string): string {
  const text = String(value || '').trim()
  if (/^[\w-]{11}$/.test(text)) return text
  const match = /(?:youtu\.be\/|[?&]v=|\/shorts\/|\/embed\/|\/live\/)([\w-]{11})/.exec(text)
  return match ? match[1] : ''
}

export async function searchYouTube(query: string, limit = 8) {
  const mod: any = await import('yt-search')
  const yts = mod?.default || mod
  const result = await withDeadline(
    Promise.resolve().then(() => yts(query)),
    SEARCH_TIMEOUT_MS,
    'La búsqueda en YouTube tardó demasiado.'
  )
  return (result?.videos || []).slice(0, limit).map((video: any) => ({
    url: `https://youtu.be/${video.videoId}`,
    videoId: video.videoId,
    title: video.title || 'YouTube',
    author: video.author?.name || '',
    duration: video.duration?.timestamp || '',
    views: video.views ? `${video.views.toLocaleString('es-ES')} vistas` : '',
    thumbnail: video.thumbnail || '',
  }))
}

export async function resolveYouTube(input: string) {
  const text = String(input || '').trim()
  const id = parseYouTubeId(text)

  if (id) {
    const mod: any = await import('yt-search')
    const yts = mod?.default || mod
    const result = await withDeadline(
      Promise.resolve().then(() => yts({ videoId: id })),
      SEARCH_TIMEOUT_MS,
      'YouTube tardó demasiado en responder.'
    )
    if (result?.videoId) {
      return {
        url: `https://youtu.be/${result.videoId}`,
        videoId: result.videoId,
        title: result.title || 'YouTube',
        author: result.author?.name || '',
        duration: result.duration?.timestamp || '',
        views: result.views ? `${result.views.toLocaleString('es-ES')} vistas` : '',
        thumbnail: result.thumbnail || '',
      }
    }
  }

  const results = await searchYouTube(text, 1)
  if (!results.length) throw new Error('No encontré resultados en YouTube.')
  return results[0]
}

export interface YouTubeDownload {
  url?: string
  buffer?: Buffer
  title?: string
  duration?: string
  size?: string
  provider?: string
  filename?: string
  mimetype?: string
  format?: string
}

const LOADERTO_TIMEOUT_MS = 90_000

function sleep(ms: number) {
  return new Promise<void>(resolve => {
    const timer = setTimeout(resolve, ms)
    timer.unref?.()
  })
}

function apiErrorMessage(json: any, fallback: string) {
  const error = json?.error
  if (typeof error === 'string' && error.trim()) return error
  if (error?.message) return String(error.message)
  if (json?.message) return String(json.message)
  return fallback
}

function loadertoFormat(format: 'audio' | 'video', mode: string) {
  if (format === 'audio') return 'mp3'
  if (mode === 'fast') return '360'
  if (mode === 'best') return '1080'
  return '720'
}

async function raylaisYtDownload(
  url: string,
  format: 'audio' | 'video',
  mode: string
): Promise<YouTubeDownload> {
  const apiFormat = format === 'audio' ? 'mp3' : 'mp4'
  const json = await raylais('/api/dl/yt', { url, format: apiFormat, mode })
  if (json?.success === false) {
    throw new Error(apiErrorMessage(json, 'Raylais no pudo procesar el video.'))
  }
  const direct = json?.url || json?.data?.url || json?.download
  if (!direct) throw new Error('Raylais no devolvió un enlace de descarga.')
  return {
    url: direct,
    title: json?.title || '',
    duration: json?.duration || '',
    size: json?.size || '',
    provider: 'Raylais',
    format: json?.format || apiFormat,
    mimetype: format === 'audio' ? 'audio/mpeg' : 'video/mp4',
  }
}

function loadertoMime(format: string, selected: string) {
  if (format === 'video') return 'video/mp4'
  if (selected === 'm4a') return 'audio/mp4'
  if (selected === 'webm') return 'audio/webm'
  if (selected === 'aac') return 'audio/aac'
  if (selected === 'flac') return 'audio/flac'
  if (selected === 'opus') return 'audio/opus'
  if (selected === 'ogg') return 'audio/ogg'
  if (selected === 'wav') return 'audio/wav'
  return 'audio/mpeg'
}

async function loadertoDownload(
  url: string,
  format: 'audio' | 'video',
  mode: string,
  overrideFormat?: string
): Promise<YouTubeDownload> {
  const selected = overrideFormat || loadertoFormat(format, mode)
  let json = await raylais(
    '/api/loaderto/download',
    { url, format: selected, timeout: 60 },
    { timeout: LOADERTO_TIMEOUT_MS }
  )

  for (let attempt = 0; json?.pending && json?.id && attempt < 6; attempt++) {
    await sleep(2500)
    json = await raylais(
      '/api/loaderto/download',
      { id: json.id, timeout: 60 },
      { timeout: LOADERTO_TIMEOUT_MS }
    )
  }

  if (json?.success === false) {
    throw new Error(apiErrorMessage(json, 'Loader.to no pudo procesar el video.'))
  }
  const rawDirect = json?.download_url || json?.url || json?.data?.download_url
  if (!rawDirect) throw new Error('Loader.to no devolvió un enlace de descarga.')
  const direct = /^https?:\/\//i.test(String(rawDirect))
    ? String(rawDirect)
    : new URL(String(rawDirect), botConfig.api.raylais.url).toString()
  return {
    url: direct,
    title: json?.title || '',
    duration: json?.duration || '',
    size: json?.size || '',
    provider: overrideFormat ? `Loader.to ${overrideFormat}` : 'Loader.to',
    filename: json?.filename || '',
    format: json?.format || selected,
    mimetype: loadertoMime(format, selected),
  }
}

function youtubePlayResult(result: any, isVideo: boolean): YouTubeDownload {
  if (!result?.status || !result?.data?.response) {
    throw new Error(result?.msg || 'SaveTube no pudo descargar el contenido.')
  }
  const buffer = Buffer.isBuffer(result.data.response)
    ? result.data.response
    : Buffer.from(result.data.response)
  if (!buffer.length) throw new Error('SaveTube devolvió un archivo vacío.')
  if (buffer.length > botConfig.download.maxBytes) {
    throw new Error(
      `El archivo pesa ${formatBytes(buffer.length)} y el límite es ${formatBytes(botConfig.download.maxBytes)}.`
    )
  }
  const extension = String(result.data.extension || (isVideo ? 'mp4' : 'mp3'))
    .replace(/^\./, '')
    .toLowerCase()
  const fallbackName = `YouTube.${extension}`
  const filename = String(result.data.filename || fallbackName)
  const mimetype = isVideo
    ? 'video/mp4'
    : extension === 'm4a'
      ? 'audio/mp4'
      : extension === 'ogg' || extension === 'opus'
        ? 'audio/ogg'
        : 'audio/mpeg'
  return {
    buffer,
    title: result.title || '',
    duration: result.duration || '',
    size: result.data.size || formatBytes(buffer.length),
    provider: 'YouTube (SaveTube)',
    filename,
    mimetype,
    format: result.data.quality || (isVideo ? 'video' : 'audio'),
  }
}

export async function* youtubeDownloadSources(
  url: string,
  format: 'audio' | 'video',
  mode = 'medium'
): AsyncGenerator<YouTubeDownload> {
  const youtube = new Youtube()
  const providers: Array<[string, () => Promise<YouTubeDownload>]> = [
    [
      'YouTube',
      async () => {
        if (format === 'audio') {
          return youtubePlayResult(await youtube.audio(url), false)
        }
        const quality = mode === 'fast' ? 360 : 720
        return youtubePlayResult(await youtube.video(url, quality), true)
      },
    ],
    ['Raylais', () => raylaisYtDownload(url, format, mode)],
    ['Loader.to', () => loadertoDownload(url, format, mode)],
  ]
  if (format === 'audio') {
    providers.push(['Loader.to m4a', () => loadertoDownload(url, format, mode, 'm4a')])
  }
  if (format === 'video' && mode !== 'fast') {
    providers.push(['Loader.to 360', () => loadertoDownload(url, format, 'fast')])
  }

  const errors: string[] = []
  for (const [name, provider] of providers) {
    try {
      const result = await provider()
      if (result?.url || result?.buffer?.length) yield result
    } catch (error: any) {
      errors.push(`${name}: ${error?.message || 'error desconocido'}`)
    }
  }

  if (errors.length) {
    throw new Error(`No pude descargar el contenido. ${errors.slice(0, 3).join(' | ')}`)
  }
}

export async function youtubeDownload(
  url: string,
  format: 'audio' | 'video',
  mode = 'medium'
) {
  for await (const source of youtubeDownloadSources(url, format, mode)) {
    return source
  }
  throw new Error('No pude descargar el contenido.')
}
