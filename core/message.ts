/*
 * Construye el objeto "m" que reciben todos los comandos.
 * Mantiene el estilo de Megumin/Viko: m.reply, m.quoted,
 * m.mentionedJid, m.sender, m.chat, m.pushName, etc.
 */
import { downloadMediaMessage } from '@whiskeysockets/baileys'
import { albumForMessage, albumParentForMessage } from './album.ts'
import { markForwardedText } from './forwarded.ts'
import { getCachedAudioSticker, rememberAudioSticker } from './messageCache.ts'
import { getViewOnce, getViewOnceForMessage } from './viewOnce.ts'
import { getQuotedMedia, rememberQuotedMedia } from './mediaCache.ts'
import {
  ensureMediaUrl,
  hasDownloadLocation,
  mediaDownloadContext,
  mergeCachedMedia,
  recoverMediaLocation,
} from './mediaRecovery.ts'
import {
  botIdentityJids,
  getContextInfo,
  getMessageText,
  jidsMatch,
  messageType,
  normalizeJid,
  resolveLidToRealJid,
  unwrapMessage,
  jidNumber,
} from './utils.ts'

const MEDIA_TIMEOUT_MS = 60_000

function withDeadline<T>(promise: Promise<T>, message: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined
  return Promise.race([
    promise,
    new Promise<T>((_, reject) => {
      timer = setTimeout(() => reject(new Error(message)), MEDIA_TIMEOUT_MS)
      timer.unref?.()
    }),
  ]).finally(() => {
    if (timer) clearTimeout(timer)
  })
}

function contentOf(message: any, type: string) {
  return type ? message?.[type] : null
}

async function safeDownload(raw: any, sock: any): Promise<Buffer> {
  const attempt = async () => {
    mergeCachedMedia(raw)
    if (!hasDownloadLocation(raw)) {
      await recoverMediaLocation(raw, sock)
    }
    ensureMediaUrl(raw)
    return await downloadMediaMessage(raw, 'buffer', {}, mediaDownloadContext(sock, raw))
  }
  return withDeadline(attempt(), 'La descarga del archivo multimedia tardó demasiado.')
}

export async function downloadRawMedia(raw: any, sock: any): Promise<Buffer> {
  return safeDownload(raw, sock)
}

export async function smsg(sock: any, raw: any) {
  rememberAudioSticker(raw)
  rememberQuotedMedia(raw)
  const message = unwrapMessage(raw?.message)
  const mtype = messageType(message)
  const msg = contentOf(message, mtype)
  const ctx = getContextInfo(message)

  const m: any = {
    raw,
    key: raw?.key || {},
    id: raw?.key?.id || '',
    chat: normalizeJid(raw?.key?.remoteJid),
    chatId: normalizeJid(raw?.key?.remoteJid),
    fromMe: Boolean(raw?.key?.fromMe),
    isGroup: String(raw?.key?.remoteJid || '').endsWith('@g.us'),
    pushName: raw?.pushName || '',
    message,
    mtype,
    msg,
    text: getMessageText(message),
    mentionedJid: (ctx?.mentionedJid || []).map((jid: string) => normalizeJid(jid)),
  }

  m.album = albumForMessage(m.id)
  m.albumParentId = albumParentForMessage(m.id)

  m.sender = normalizeJid(raw?.key?.participant || raw?.key?.remoteJid)
  m.senderName = m.pushName || jidNumber(m.sender)
  m.from = {
    id: jidNumber(m.sender),
    jid: m.sender,
    first_name: m.pushName || 'Usuario',
    username: null,
  }

  if (m.isGroup) {
    m.sender = await resolveLidToRealJid(m.sender, sock, m.chat)
    m.from.id = jidNumber(m.sender)
    m.from.jid = m.sender
    m.mentionedJid = await Promise.all(
      m.mentionedJid.map((jid: string) => resolveLidToRealJid(jid, sock, m.chat))
    )
  }

  m.reply = async (text: string, options: any = {}) => {
    const quoted = options?.quoted || raw
    const content: any = { text: String(text ?? ''), ...options }
    delete content.quoted
    const payload = markForwardedText(content, m.chat)
    try {
      return await sock.sendMessage(m.chat, payload, { quoted })
    } catch (error: any) {
      if (/message to be replied|not found/i.test(String(error?.message || ''))) {
        return await sock.sendMessage(m.chat, payload)
      }
      throw error
    }
  }

  m.send = async (content: any, options: any = {}) => {
    return sock.sendMessage(m.chat, markForwardedText(content, m.chat), {
      quoted: raw,
      ...options,
    })
  }

  m.react = async (emoji: string) => {
    return sock.sendMessage(m.chat, { react: { text: emoji, key: raw.key } }).catch(() => null)
  }

  m.delete = async () => {
    return sock.sendMessage(m.chat, { delete: raw.key }).catch(() => null)
  }

  m.download = async () => safeDownload(raw, sock)

  m.quoted = null
  const cachedViewOnceById = getViewOnce(ctx?.stanzaId)
  const cachedMediaById = getQuotedMedia(ctx?.stanzaId, m.chat)
  const cachedOriginalById = cachedMediaById || cachedViewOnceById
  if (ctx && (ctx.quotedMessage || cachedOriginalById)) {
    let quotedSource = cachedOriginalById?.message || ctx?.quotedMessage
    if ((!quotedSource || !messageType(quotedSource)) && ctx?.quotedMessage) {
      quotedSource = ctx.quotedMessage
    }
    const quotedMessage = unwrapMessage(quotedSource)
    const quotedType = messageType(quotedMessage)
    if (!quotedType) return m
    const quotedMsg = contentOf(quotedMessage, quotedType)
    const cachedRawKey = cachedOriginalById?.key || {}
    const contextParticipant = normalizeJid(ctx.participant || '')
    const cachedParticipant = normalizeJid(cachedRawKey.participant || '')
    const quotedParticipant = contextParticipant || cachedParticipant
    const ownIds = botIdentityJids(sock)
    const ownId =
      ownIds.find((id: string) => id.endsWith('@s.whatsapp.net')) ||
      normalizeJid(sock?.user?.id || '') ||
      ownIds[0] ||
      ''
    let quotedFromMe = cachedOriginalById ? Boolean(cachedRawKey.fromMe) : false
    if (!cachedOriginalById && quotedParticipant) {
      quotedFromMe = ownIds.some((id: string) => jidsMatch(id, quotedParticipant))
    }
    let quotedSenderSeed = quotedParticipant
    if (!quotedSenderSeed && !m.isGroup && cachedOriginalById) {
      quotedSenderSeed = cachedRawKey.fromMe ? ownId : m.chat
    }
    const quotedKey: any = {
      remoteJid: m.chat,
      fromMe: quotedFromMe,
      id: ctx.stanzaId || String(cachedRawKey.id || ''),
      participant: quotedParticipant,
    }
    const quotedSender = await resolveLidToRealJid(quotedSenderSeed, sock, m.chat)
    const cachedViewOnce = cachedOriginalById || getViewOnceForMessage(quotedMessage)

    m.quoted = {
      key: quotedKey,
      id: quotedKey.id,
      message: quotedMessage,
      mtype: quotedType,
      msg: quotedMsg,
      album: albumForMessage(quotedKey.id),
      albumParentId: albumParentForMessage(quotedKey.id),
      sender: quotedSender,
      from: {
        id: jidNumber(quotedSender),
        jid: quotedSender,
        first_name: '',
        username: null,
      },
      text: getMessageText(quotedMessage),
      isImage: quotedType === 'imageMessage',
      isVideo: quotedType === 'videoMessage',
      isGif: quotedType === 'videoMessage' && Boolean(quotedMsg?.gifPlayback),
      isAudio: quotedType === 'audioMessage',
      isSticker: quotedType === 'stickerMessage',
      isDocument: quotedType === 'documentMessage',
      raw: cachedViewOnce || null,
      download: async () =>
        safeDownload(
          cachedViewOnce || {
            key: quotedKey,
            message: quotedMessage,
          },
          sock
        ),
    }

    if (quotedType === 'stickerMessage' && quotedMsg && !quotedMsg.audioMessage) {
      const audio = getCachedAudioSticker(quotedKey.id)
      if (audio) quotedMsg.audioMessage = audio
    }
  }

  return m
}
