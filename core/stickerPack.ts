import crypto from 'crypto'
import fs from 'fs'
import { execFile } from 'child_process'
import { fileURLToPath } from 'url'
import { promisify } from 'util'
import {
  MEDIA_HKDF_KEY_MAPPING,
  MEDIA_PATH_MAP,
  generateMessageIDV2,
  generateWAMessageFromContent,
  getMediaKeys,
  jidNormalizedUser,
  proto,
  unixTimestampSeconds,
} from '@whiskeysockets/baileys'
import { tempFile, removeFile } from './utils.ts'

const execFileAsync = promisify(execFile)

const STICKER_PACK_PATH = '/mms/sticker-pack'
const STICKER_PACK_THUMBNAIL_PATH = '/mms/thumbnail-sticker-pack'
const STICKER_PACK_HKDF = 'Sticker Pack'
const STICKER_PACK_THUMBNAIL_HKDF = 'Sticker Pack Thumbnail'
const MAX_STICKERS = 60
const MAX_STICKER_BYTES = 1024 * 1024
const THUMBNAIL_SIZE = 252
export const STICKER_PACK_CHANNEL_LINK =
  'https://whatsapp.com/channel/0029VbDt0ID9Gv7YzDCsgW09'

export function stickerPackDescription(value?: string) {
  const base = String(value || '').trim()
  if (!base) return STICKER_PACK_CHANNEL_LINK
  if (base.includes(STICKER_PACK_CHANNEL_LINK)) return base
  return `${base}\n${STICKER_PACK_CHANNEL_LINK}`
}

let mediaMappingsReady = false
let baileysStickerPackPatchChecked = false

function assertBaileysStickerPackPatch() {
  if (baileysStickerPackPatchChecked) return
  const filePath = fileURLToPath(
    new URL(
      '../node_modules/@whiskeysockets/baileys/lib/Socket/messages-send.js',
      import.meta.url
    )
  )
  let source = ''
  try {
    source = fs.readFileSync(filePath, 'utf8')
  } catch (error: any) {
    if (error?.code === 'ENOENT') return
    throw error
  }
  if (!source.includes("return 'sticker_pack'")) {
    throw new Error(
      'Baileys no tiene aplicado el parche sticker_pack; ejecuta npm run postinstall o inicia con npm start.'
    )
  }
  baileysStickerPackPatchChecked = true
}

export function ensureStickerPackMediaMappings() {
  if (mediaMappingsReady) return
  mediaMappingsReady = true
  ;(MEDIA_PATH_MAP as any)['sticker-pack'] = STICKER_PACK_PATH
  ;(MEDIA_PATH_MAP as any)['thumbnail-sticker-pack'] = STICKER_PACK_THUMBNAIL_PATH
  ;(MEDIA_HKDF_KEY_MAPPING as any)['sticker-pack'] = STICKER_PACK_HKDF
  ;(MEDIA_HKDF_KEY_MAPPING as any)['thumbnail-sticker-pack'] =
    STICKER_PACK_THUMBNAIL_HKDF
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let i = 0; i < 256; i++) {
    let c = i
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
    table[i] = c >>> 0
  }
  return table
})()

export function crc32(data: Buffer): number {
  let crc = 0xffffffff
  for (let i = 0; i < data.length; i++) {
    crc = CRC_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8)
  }
  return (crc ^ 0xffffffff) >>> 0
}

export type ZipEntry = { name: string; data: Buffer }

export function buildStoredZip(entries: ZipEntry[]): Buffer {
  const localParts: Buffer[] = []
  const centralParts: Buffer[] = []
  const now = new Date()
  const dosTime =
    ((now.getHours() & 0x1f) << 11) |
    ((now.getMinutes() & 0x3f) << 5) |
    ((Math.floor(now.getSeconds() / 2) & 0x1f) << 0)
  const dosDate =
    (((now.getFullYear() - 1980) & 0x7f) << 9) |
    (((now.getMonth() + 1) & 0x0f) << 5) |
    ((now.getDate() & 0x1f) << 0)

  let offset = 0
  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8')
    const data = entry.data
    const crc = crc32(data)

    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0x0800, 6)
    local.writeUInt16LE(0, 8)
    local.writeUInt16LE(dosTime, 10)
    local.writeUInt16LE(dosDate, 12)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(data.length, 18)
    local.writeUInt32LE(data.length, 22)
    local.writeUInt16LE(name.length, 26)
    local.writeUInt16LE(0, 28)

    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(0x0800, 8)
    central.writeUInt16LE(0, 10)
    central.writeUInt16LE(dosTime, 12)
    central.writeUInt16LE(dosDate, 14)
    central.writeUInt32LE(crc, 16)
    central.writeUInt32LE(data.length, 20)
    central.writeUInt32LE(data.length, 24)
    central.writeUInt16LE(name.length, 28)
    central.writeUInt16LE(0, 30)
    central.writeUInt16LE(0, 32)
    central.writeUInt16LE(0, 34)
    central.writeUInt16LE(0, 36)
    central.writeUInt32LE(0, 38)
    central.writeUInt32LE(offset, 42)

    localParts.push(local, name, data)
    centralParts.push(central, name)
    offset += local.length + name.length + data.length
  }

  const centralDirectory = Buffer.concat(centralParts)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(0, 4)
  eocd.writeUInt16LE(0, 6)
  eocd.writeUInt16LE(entries.length, 8)
  eocd.writeUInt16LE(entries.length, 10)
  eocd.writeUInt32LE(centralDirectory.length, 12)
  eocd.writeUInt32LE(offset, 16)
  eocd.writeUInt16LE(0, 20)

  return Buffer.concat([...localParts, centralDirectory, eocd])
}

function sha256(data: Buffer): Buffer {
  return crypto.createHash('sha256').update(data).digest()
}

export async function encryptMediaWithKey(
  data: Buffer,
  mediaKey: Buffer,
  mediaType: 'sticker-pack' | 'thumbnail-sticker-pack'
) {
  ensureStickerPackMediaMappings()
  const { cipherKey, iv, macKey } = (await getMediaKeys(mediaKey, mediaType as any)) as {
    cipherKey: Uint8Array
    iv: Uint8Array
    macKey: Uint8Array
  }
  const cipher = crypto.createCipheriv(
    'aes-256-cbc',
    Buffer.from(cipherKey),
    Buffer.from(iv)
  )
  const encrypted = Buffer.concat([cipher.update(data), cipher.final()])
  const mac = crypto
    .createHmac('sha256', Buffer.from(macKey))
    .update(Buffer.from(iv))
    .update(encrypted)
    .digest()
    .subarray(0, 10)
  const encryptedWithMac = Buffer.concat([encrypted, mac])
  return {
    encryptedWithMac,
    fileSha256: sha256(data),
    fileEncSha256: sha256(encryptedWithMac),
    fileLength: data.length,
  }
}

function isWebPBuffer(buffer: Buffer): boolean {
  return (
    buffer.length >= 12 &&
    buffer.toString('ascii', 0, 4) === 'RIFF' &&
    buffer.toString('ascii', 8, 12) === 'WEBP'
  )
}

export function isAnimatedWebP(buffer: Buffer): boolean {
  if (!isWebPBuffer(buffer)) return false
  let offset = 12
  while (offset + 8 <= buffer.length) {
    const id = buffer.toString('ascii', offset, offset + 4)
    const size = buffer.readUInt32LE(offset + 4)
    if (id === 'VP8X' && offset + 9 <= buffer.length) {
      return (buffer[offset + 8] & 0x02) !== 0
    }
    if (id === 'ANIM' || id === 'ANMF') return true
    offset += 8 + size + (size % 2)
  }
  return false
}

async function renderImageAsset(
  input: Buffer,
  options: { ext: '.png' | '.jpg'; size: number; background: string }
): Promise<Buffer> {
  if (isWebPBuffer(input)) {
    const inputPath = tempFile('sticker-pack-cover-input', '.webp')
    const outputPath = tempFile('sticker-pack-cover', options.ext)
    fs.writeFileSync(inputPath, input)
    try {
      const filter = [
        `scale=${options.size}:${options.size}:force_original_aspect_ratio=decrease`,
        `pad=${options.size}:${options.size}:(ow-iw)/2:(oh-ih)/2:color=${options.background}`,
        'setsar=1',
      ].join(',')
      const args = [
        '-y',
        '-loglevel',
        'error',
        '-i',
        inputPath,
        '-vf',
        filter,
        '-frames:v',
        '1',
      ]
      if (options.ext === '.png') {
        args.push('-c:v', 'png')
      } else {
        args.push('-c:v', 'mjpeg', '-q:v', '3')
      }
      args.push(outputPath)
      await execFileAsync('ffmpeg', args, { timeout: 30_000 })
      return fs.readFileSync(outputPath)
    } finally {
      removeFile(inputPath)
      removeFile(outputPath)
    }
  }
  throw new Error('La portada del pack debe estar en formato WebP.')
}

async function uploadEncrypted(
  upload: (filePath: string, opts: any) => Promise<any>,
  data: Buffer,
  mediaKey: Buffer,
  mediaType: 'sticker-pack' | 'thumbnail-sticker-pack',
  timeoutMs?: number
) {
  const encrypted = await encryptMediaWithKey(data, mediaKey, mediaType)
  const file = tempFile(`sticker-pack-${mediaType}`, '.enc')
  fs.writeFileSync(file, encrypted.encryptedWithMac)
  try {
    const result = await upload(file, {
      fileEncSha256B64: encrypted.fileEncSha256.toString('base64'),
      mediaType,
      timeoutMs,
    })
    if (!result?.directPath) {
      throw new Error(`WhatsApp no devolvió directPath para ${mediaType}.`)
    }
    return { ...encrypted, directPath: String(result.directPath) }
  } finally {
    removeFile(file)
  }
}

export type StickerPackInput = {
  stickers: Buffer[]
  name: string
  publisher: string
  description?: string
  packId?: string
  emojis?: string[]
  accessibilityLabel?: string
  cover?: Buffer
  thumbnail?: Buffer
}

export type MediaUpload = (
  filePath: string,
  opts: {
    fileEncSha256B64: string
    mediaType: any
    timeoutMs?: number
  }
) => Promise<{ directPath: string; mediaUrl?: string }>

export async function buildStickerPackMessage(
  input: StickerPackInput,
  upload: MediaUpload,
  options: { timeoutMs?: number; logger?: any } = {}
): Promise<proto.Message.IStickerPackMessage> {
  ensureStickerPackMediaMappings()

  const stickers = (input.stickers || []).filter(Boolean)
  if (!stickers.length) throw new Error('El pack debe incluir al menos un sticker.')
  if (stickers.length > MAX_STICKERS) {
    throw new Error(`El pack admite como máximo ${MAX_STICKERS} stickers.`)
  }
  const name = String(input.name || '').trim().slice(0, 60)
  const publisher = String(input.publisher || '').trim().slice(0, 60)
  if (!name) throw new Error('El pack necesita un nombre.')
  if (!publisher) throw new Error('El pack necesita un autor.')

  const packId = input.packId || generateMessageIDV2()
  const trayIconFileName = `${packId}.webp`
  const stickerEntries: ZipEntry[] = []
  const seen = new Set<string>()
  const stickerMetadata: proto.Message.StickerPackMessage.ISticker[] = []

  for (let index = 0; index < stickers.length; index++) {
    const buffer = stickers[index]
    if (!isWebPBuffer(buffer)) {
      throw new Error(`El sticker ${index + 1} no es un WebP válido.`)
    }
    if (buffer.length > MAX_STICKER_BYTES) {
      throw new Error(`El sticker ${index + 1} supera 1 MB.`)
    }
    const hash = sha256(buffer).toString('base64').replace(/\//g, '-')
    const fileName = `${hash}.webp`
    if (!seen.has(fileName)) {
      seen.add(fileName)
      stickerEntries.push({ name: fileName, data: buffer })
    }
    stickerMetadata.push({
      fileName,
      mimetype: 'image/webp',
      isAnimated: isAnimatedWebP(buffer),
      emojis: input.emojis || [],
      accessibilityLabel: input.accessibilityLabel,
      isLottie: false,
    })
  }

  const cover = input.cover || stickers[0]
  if (!isWebPBuffer(cover)) {
    throw new Error('La portada del pack debe ser un WebP válido.')
  }
  const trayIcon = cover
  const thumbnail =
    input.thumbnail ||
    (await renderImageAsset(cover, {
      ext: '.jpg',
      size: THUMBNAIL_SIZE,
      background: '0xffffffff',
    }))

  stickerEntries.push({ name: trayIconFileName, data: trayIcon })
  const zipBuffer = buildStoredZip(stickerEntries)
  const mediaKey = crypto.randomBytes(32)
  const packUpload = await uploadEncrypted(
    upload,
    zipBuffer,
    mediaKey,
    'sticker-pack',
    options.timeoutMs
  )

  const description = stickerPackDescription(input.description)
  const stickerPackMessage: proto.Message.IStickerPackMessage = {
    name,
    publisher,
    stickerPackId: packId,
    caption: description,
    packDescription: description,
    stickerPackOrigin: proto.Message.StickerPackMessage.StickerPackOrigin.USER_CREATED,
    stickerPackSize: zipBuffer.length,
    stickers: stickerMetadata,
    fileSha256: packUpload.fileSha256,
    fileEncSha256: packUpload.fileEncSha256,
    mediaKey,
    directPath: packUpload.directPath,
    fileLength: packUpload.fileLength,
    mediaKeyTimestamp: unixTimestampSeconds() as any,
    trayIconFileName,
  }

  try {
    const thumbUpload = await uploadEncrypted(
      upload,
      thumbnail,
      mediaKey,
      'thumbnail-sticker-pack',
      options.timeoutMs
    )
    Object.assign(stickerPackMessage, {
      thumbnailDirectPath: thumbUpload.directPath,
      thumbnailSha256: thumbUpload.fileSha256,
      thumbnailEncSha256: thumbUpload.fileEncSha256,
      thumbnailHeight: THUMBNAIL_SIZE,
      thumbnailWidth: THUMBNAIL_SIZE,
      imageDataHash: sha256(thumbnail).toString('base64'),
    })
  } catch (error: any) {
    options.logger?.warn?.(
      `[sticker-pack] no se pudo preparar el thumbnail: ${error?.message || error}`
    )
  }

  return stickerPackMessage
}

export async function sendStickerPack(
  sock: any,
  chat: string,
  input: Omit<StickerPackInput, 'packId'>,
  options: {
    quoted?: any
    messageId?: string
    timeoutMs?: number
    logger?: any
  } = {}
) {
  if (typeof sock?.waUploadToServer !== 'function') {
    throw new Error('El socket no puede subir archivos de sticker pack.')
  }
  if (typeof sock?.relayMessage !== 'function') {
    throw new Error('El socket no puede retransmitir el sticker pack.')
  }
  assertBaileysStickerPackPatch()
  const stickerPackMessage = await buildStickerPackMessage(
    input,
    sock.waUploadToServer.bind(sock),
    { timeoutMs: options.timeoutMs, logger: options.logger || sock.logger }
  )
  const userJid = jidNormalizedUser(sock?.user?.id || '')
  const waMessage = generateWAMessageFromContent(
    chat,
    {
      stickerPackMessage,
      messageContextInfo: { messageSecret: crypto.randomBytes(32) },
    } as any,
    {
      quoted: options.quoted,
      userJid,
      messageId: options.messageId,
    } as any
  )
  try {
    await sock.relayMessage(chat, waMessage.message, {
      messageId: waMessage.key.id,
      additionalAttributes: { type: 'media' },
      awaitServerAck: true,
    })
  } catch (error: any) {
    const status = Number(error?.output?.statusCode ?? error?.data?.statusCode ?? 0)
    const reason = String(error?.message || error || 'error desconocido')
    const detail =
      status === 479
        ? 'WhatsApp rechazó el stanza del pack (479 smax-invalid).'
        : status
          ? `WhatsApp rechazó el pack (${status}): ${reason}`
          : reason
    throw new Error(`No se pudo enviar el pack: ${detail}`)
  }
  return { messageId: waMessage.key.id, stickerPackMessage }
}
