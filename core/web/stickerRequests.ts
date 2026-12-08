import fs from 'fs'
import path from 'path'
import crypto from 'crypto'
import { getChannelConfig, type ChannelConfig } from '../channel.ts'
import { createStickerBuffer, probeDuration, type StickerMetadata } from '../exif.ts'
import { sendAudioSticker } from '../audioSticker.ts'
import { getSettings } from '../system/database.ts'
import { extensionFromMime, jidNumber, normalizeJid, removeFile, tempFile } from '../utils.ts'

export type StickerRequestKind = 'normal' | 'audio'
export type StickerRequestStatus = 'pending' | 'processing' | 'done' | 'rejected' | 'failed'
export type StickerGroupStatus = 'sending' | 'sent' | 'error'

export type StickerRequest = {
  id: string
  accountId: string
  accountLabel: string
  kind: StickerRequestKind
  mime: string
  filename: string
  size: number
  note: string
  status: StickerRequestStatus
  groupStatus: StickerGroupStatus
  groupError: string
  groupMessageId: string
  channelMessageId: string
  error: string
  rejectReason: string
  mediaFile: string
  createdAt: string
  updatedAt: string
  reviewedAt: string
  reviewedBy: string
}

export type StickerRequestInput = {
  accountId: string
  accountLabel: string
  kind: StickerRequestKind
  mime: string
  filename: string
  note?: string
}

type RuntimeCheck = {
  ok: boolean
  status: number
  error: string
  sock: any
  config: ChannelConfig | null
}

const DB_FILE = path.resolve(
  process.env.STICKER_REQUESTS_FILE || path.join('database', 'sticker-requests.json')
)
const MEDIA_DIR = path.resolve(
  process.env.STICKER_REQUESTS_MEDIA_DIR || path.join('database', 'sticker-requests-media')
)

function now() {
  return new Date().toISOString()
}

function clean(value: any, limit: number) {
  return String(value || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, limit)
}

function normalizeStored(raw: any): StickerRequest | null {
  if (!raw || typeof raw !== 'object') return null
  const id = clean(raw.id, 40)
  const accountId = clean(raw.accountId, 80)
  const mediaFile = path.basename(String(raw.mediaFile || ''))
  if (!id || !accountId || !mediaFile) return null
  const kind: StickerRequestKind = raw.kind === 'audio' ? 'audio' : 'normal'
  const status: StickerRequestStatus = [
    'pending',
    'processing',
    'done',
    'rejected',
    'failed',
  ].includes(raw.status)
    ? raw.status
    : 'pending'
  const groupStatus: StickerGroupStatus = ['sending', 'sent', 'error'].includes(raw.groupStatus)
    ? raw.groupStatus
    : 'sending'
  return {
    id,
    accountId,
    accountLabel: clean(raw.accountLabel, 80) || accountId,
    kind,
    mime: clean(raw.mime, 100) || 'application/octet-stream',
    filename: clean(raw.filename, 160) || mediaFile,
    size: Math.max(0, Number(raw.size) || 0),
    note: clean(raw.note, 500),
    status,
    groupStatus,
    groupError: clean(raw.groupError, 300),
    groupMessageId: clean(raw.groupMessageId, 100),
    channelMessageId: clean(raw.channelMessageId, 100),
    error: clean(raw.error, 300),
    rejectReason: clean(raw.rejectReason, 300),
    mediaFile,
    createdAt: String(raw.createdAt || now()),
    updatedAt: String(raw.updatedAt || raw.createdAt || now()),
    reviewedAt: String(raw.reviewedAt || ''),
    reviewedBy: clean(raw.reviewedBy, 80),
  }
}

class StickerRequestStore {
  private requests: StickerRequest[] = []
  private initialized = false

  async init() {
    if (this.initialized) return
    await fs.promises.mkdir(path.dirname(DB_FILE), { recursive: true })
    await fs.promises.mkdir(MEDIA_DIR, { recursive: true })
    try {
      const raw = await fs.promises.readFile(DB_FILE, 'utf8')
      const parsed = JSON.parse(raw)
      const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.requests) ? parsed.requests : []
      this.requests = list.map(normalizeStored).filter(Boolean) as StickerRequest[]
      this.requests.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
    } catch (error: any) {
      if (error?.code !== 'ENOENT') {
        console.log(`[web] No se pudo leer ${DB_FILE}: ${error?.message || error}`)
      }
    }
    this.initialized = true
  }

  private persist() {
    fs.mkdirSync(path.dirname(DB_FILE), { recursive: true })
    const tmp = `${DB_FILE}.tmp`
    fs.writeFileSync(tmp, JSON.stringify({ requests: this.requests }, null, 2), 'utf8')
    fs.renameSync(tmp, DB_FILE)
  }

  listForAccount(accountId: string): StickerRequest[] {
    return this.requests
      .filter(request => request.accountId === accountId)
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
      .slice(0, 100)
  }

  listAll(): StickerRequest[] {
    return [...this.requests]
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
      .slice(0, 200)
  }

  get(id: string): StickerRequest | null {
    return this.requests.find(request => request.id === id) || null
  }

  findByGroupMessageId(messageId: string): StickerRequest | null {
    const id = String(messageId || '')
    if (!id) return null
    return this.requests.find(request => request.groupMessageId === id) || null
  }

  countActive(accountId: string): number {
    return this.requests.filter(
      request =>
        request.accountId === accountId &&
        (request.status === 'pending' || request.status === 'processing')
    ).length
  }

  async create(input: StickerRequestInput, media: Buffer): Promise<StickerRequest> {
    const id = crypto.randomBytes(10).toString('hex')
    const extension = extensionFromMime(input.mime, '.bin')
    const mediaFile = `${id}${extension}`
    const created = now()
    const record: StickerRequest = {
      id,
      accountId: clean(input.accountId, 80),
      accountLabel: clean(input.accountLabel, 80),
      kind: input.kind === 'audio' ? 'audio' : 'normal',
      mime: clean(input.mime, 100),
      filename: clean(input.filename, 160),
      size: media.length,
      note: clean(input.note, 500),
      status: 'pending',
      groupStatus: 'sending',
      groupError: '',
      groupMessageId: '',
      channelMessageId: '',
      error: '',
      rejectReason: '',
      mediaFile,
      createdAt: created,
      updatedAt: created,
      reviewedAt: '',
      reviewedBy: '',
    }
    await fs.promises.mkdir(MEDIA_DIR, { recursive: true })
    await fs.promises.writeFile(path.join(MEDIA_DIR, mediaFile), media)
    this.requests.unshift(record)
    try {
      this.persist()
    } catch (error) {
      this.requests = this.requests.filter(item => item.id !== id)
      await fs.promises.rm(path.join(MEDIA_DIR, mediaFile), { force: true }).catch(() => undefined)
      throw error
    }
    return record
  }

  update(id: string, patch: Partial<StickerRequest>): StickerRequest | null {
    const index = this.requests.findIndex(request => request.id === id)
    if (index < 0) return null
    const updated: StickerRequest = {
      ...this.requests[index],
      ...patch,
      updatedAt: now(),
    }
    this.requests[index] = updated
    this.persist()
    return updated
  }

  mediaPath(request: StickerRequest): string {
    const resolved = path.resolve(MEDIA_DIR, request.mediaFile)
    if (!resolved.startsWith(`${MEDIA_DIR}${path.sep}`)) {
      throw new Error('Archivo de solicitud no válido.')
    }
    return resolved
  }
}

export const stickerRequestStore = new StickerRequestStore()

export function stickerRequestView(request: StickerRequest) {
  const { mediaFile, ...rest } = request
  return { ...rest, mediaUrl: `/api/stickers/requests/${request.id}/media` }
}

function mainSocket(): any {
  const sock = (global as any).sock
  if (!sock || !sock.user?.id) {
    const error: any = new Error('El bot principal no está conectado.')
    error.statusCode = 503
    throw error
  }
  return sock
}

function runtime(target: 'group' | 'channel'): RuntimeCheck {
  try {
    const sock = mainSocket()
    const botId = normalizeJid(sock.user.id)
    const config = getChannelConfig(getSettings(botId))
    if (!config.enabled) {
      return {
        ok: false,
        status: 409,
        error: 'STCH está desactivado. Pídele al administrador que lo active.',
        sock: null,
        config: null,
      }
    }
    if (target === 'group' && !config.group) {
      return {
        ok: false,
        status: 409,
        error: 'El grupo de revisión no está configurado. Usa stch --config group -here.',
        sock: null,
        config: null,
      }
    }
    if (target === 'channel' && !config.channel) {
      return {
        ok: false,
        status: 409,
        error: 'El canal de destino no está configurado. Usa stch --config channel <enlace>.',
        sock: null,
        config: null,
      }
    }
    return { ok: true, status: 200, error: '', sock, config }
  } catch (error: any) {
    return {
      ok: false,
      status: Number(error?.statusCode) || 503,
      error: String(error?.message || 'El bot principal no está disponible.'),
      sock: null,
      config: null,
    }
  }
}

export function checkStickerGroup(): RuntimeCheck {
  return runtime('group')
}

export function checkStickerChannel(): RuntimeCheck {
  return runtime('channel')
}

function requestCaption(request: StickerRequest) {
  const lines = [
    'Solicitud de sticker',
    `Tipo: ${request.kind === 'audio' ? 'Con sonido' : 'Normal'}`,
    `Cuenta: ${request.accountLabel || request.accountId}`,
  ]
  if (request.note) lines.push(`Mensaje: ${request.note}`)
  lines.push(`ID: ${request.id}`)
  lines.push('')
  lines.push('Responde a este mensaje con: aprobado')
  return lines.join('\n').slice(0, 1000)
}

export async function notifyStickerRequestGroup(id: string) {
  const request = stickerRequestStore.get(id)
  if (!request) return
  const check = checkStickerGroup()
  if (!check.ok) {
    stickerRequestStore.update(id, { groupStatus: 'error', groupError: check.error })
    return
  }
  const sock = check.sock
  const config = check.config
  if (!sock || !config) {
    stickerRequestStore.update(id, { groupStatus: 'error', groupError: check.error || 'STCH no disponible.' })
    return
  }
  try {
    const media = await fs.promises.readFile(stickerRequestStore.mediaPath(request))
    const payload: any = request.mime.startsWith('video/')
      ? { video: media, mimetype: request.mime, caption: requestCaption(request) }
      : { image: media, caption: requestCaption(request) }
    const sent = await sock.sendMessage(config.group, payload)
    stickerRequestStore.update(id, {
      groupStatus: 'sent',
      groupError: '',
      groupMessageId: String(sent?.key?.id || ''),
    })
  } catch (error: any) {
    stickerRequestStore.update(id, {
      groupStatus: 'error',
      groupError: String(error?.message || error).slice(0, 300),
    })
  }
}

export type StickerReviewResult = {
  ok: boolean
  status: number
  error?: string
  request?: StickerRequest
}

export function approveStickerRequest(id: string, reviewedBy: string): StickerReviewResult {
  const request = stickerRequestStore.get(id)
  if (!request) return { ok: false, status: 404, error: 'Solicitud no encontrada.' }
  if (!['pending', 'failed'].includes(request.status)) {
    return { ok: false, status: 409, error: 'Esta solicitud ya fue revisada.' }
  }
  const ready = checkStickerChannel()
  if (!ready.ok) return { ok: false, status: ready.status, error: ready.error }
  const updated = stickerRequestStore.update(request.id, {
    status: 'processing',
    reviewedAt: new Date().toISOString(),
    reviewedBy: clean(reviewedBy, 80),
    error: '',
    rejectReason: '',
  })
  void processStickerRequest(request.id)
  return { ok: true, status: 202, request: updated || request }
}

export function rejectStickerRequest(
  id: string,
  reviewedBy: string,
  reason = ''
): StickerReviewResult {
  const request = stickerRequestStore.get(id)
  if (!request) return { ok: false, status: 404, error: 'Solicitud no encontrada.' }
  if (['done', 'processing', 'rejected'].includes(request.status)) {
    return { ok: false, status: 409, error: 'Esta solicitud ya fue revisada.' }
  }
  const updated = stickerRequestStore.update(request.id, {
    status: 'rejected',
    reviewedAt: new Date().toISOString(),
    reviewedBy: clean(reviewedBy, 80),
    rejectReason: clean(reason, 300),
    error: '',
  })
  return { ok: true, status: 200, request: updated || request }
}

export async function handleStickerGroupApproval(sock: any, m: any): Promise<boolean> {
  if (!m?.isGroup || m.fromMe) return false
  if (!/^aprobado[.!]*$/i.test(String(m.text || '').trim())) return false
  const quotedId = String(m.quoted?.id || '')
  if (!quotedId) return false
  const request = stickerRequestStore.findByGroupMessageId(quotedId)
  if (!request || !['pending', 'failed'].includes(request.status)) return false
  const botId = normalizeJid(sock?.user?.id || '')
  if (!botId) return false
  const config = getChannelConfig(getSettings(botId))
  if (!config.enabled || !config.group || normalizeJid(m.chat) !== normalizeJid(config.group)) {
    return false
  }
  const result = approveStickerRequest(request.id, `group:${jidNumber(m.sender)}`)
  if (result.ok) {
    const mention = `@${jidNumber(m.sender)}`
    await sock
      .sendMessage(
        m.chat,
        {
          text: `✅ *Solicitud aprobada* por ${mention}. Publicando en el canal...`,
          mentions: [m.sender],
        },
        { quoted: m.raw }
      )
      .catch(() => null)
  } else {
    await m.reply(`(>_<) ${result.error}`).catch(() => null)
  }
  return true
}

export async function processStickerRequest(id: string) {
  const request = stickerRequestStore.get(id)
  if (!request) return
  const check = checkStickerChannel()
  if (!check.ok) {
    stickerRequestStore.update(id, { status: 'failed', error: check.error })
    return
  }
  const sock = check.sock
  const config = check.config
  if (!sock || !config) {
    stickerRequestStore.update(id, { status: 'failed', error: check.error || 'STCH no disponible.' })
    return
  }
  const metadata: StickerMetadata = {
    packname: config.pack,
    author: config.author,
  }
  try {
    const input = stickerRequestStore.mediaPath(request)
    if (request.kind === 'normal') {
      const media = await fs.promises.readFile(input)
      const sticker = await createStickerBuffer({ mimetype: request.mime, data: media }, metadata)
      const sent = await sock.sendMessage(config.channel, { sticker })
      stickerRequestStore.update(id, {
        status: 'done',
        error: '',
        channelMessageId: String(sent?.key?.id || ''),
      })
      return
    }

    if (!request.mime.startsWith('video/')) {
      throw new Error('La solicitud con sonido debe ser un video.')
    }
    const outputPath = tempFile(`sticker-request-${id}`, '.webp')
    const audioPath = tempFile(`sticker-request-${id}`, '.ogg')
    try {
      const duration = await probeDuration(input, config.maxSeconds)
      await sendAudioSticker({
        sock,
        chat: config.channel,
        inputPath: input,
        outputPath,
        audioPath,
        maxSeconds: config.maxSeconds,
        metadata,
        duration,
      })
      stickerRequestStore.update(id, { status: 'done', error: '', channelMessageId: '' })
    } finally {
      removeFile(outputPath)
      removeFile(audioPath)
    }
  } catch (error: any) {
    stickerRequestStore.update(id, {
      status: 'failed',
      error: String(error?.message || error).slice(0, 300),
    })
  }
}
