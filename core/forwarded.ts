/*
 * Marca los mensajes de texto cortos del bot como reenviados muchas veces
 * desde el canal de novedades. Los valores son fijos y no se configuran por .env.
 */
export const FORWARD_NEWSLETTER_JID = '120363414217688890@newsletter'
export const FORWARD_NEWSLETTER_NAME = 'Tensura'
export const MAX_FORWARDED_TEXT_LENGTH = 1024
export const FORWARDING_SCORE = 999

const TEXT_ONLY_KEYS = new Set(['text', 'mentions', 'mentionAll', 'contextInfo', 'linkPreview'])
const FORWARD_MARK_KEY = Symbol.for('tensura.forwardedMarking')

function characterLength(text: string): number {
  return [...text].length
}

function isEligibleChat(jid: any): boolean {
  const chat = String(jid || '').trim()
  if (!chat) return true
  if (chat.endsWith('@newsletter')) return false
  if (chat === 'status@broadcast' || chat.endsWith('@broadcast')) return false
  return true
}

function isTextOnlyContent(content: any): boolean {
  if (!content || typeof content !== 'object' || Array.isArray(content)) return false
  if (typeof content.text !== 'string') return false
  for (const key of Object.keys(content)) {
    if (!TEXT_ONLY_KEYS.has(key)) return false
  }
  return true
}

function forwardedContext(content: any) {
  const existing =
    content?.contextInfo && typeof content.contextInfo === 'object'
      ? content.contextInfo
      : {}
  if (existing.forwardedNewsletterMessageInfo) return null
  return {
    ...existing,
    forwardingScore: Math.max(Number(existing.forwardingScore) || 0, FORWARDING_SCORE),
    isForwarded: true,
    forwardedNewsletterMessageInfo: {
      newsletterJid: FORWARD_NEWSLETTER_JID,
      serverMessageId: 1,
      newsletterName: FORWARD_NEWSLETTER_NAME,
      contentType: 3,
    },
  }
}

export function markForwardedText(content: any, chat?: any): any {
  if (typeof content === 'string') {
    if (!isEligibleChat(chat)) return content
    const length = characterLength(content)
    if (!length || length > MAX_FORWARDED_TEXT_LENGTH) return content
    return {
      text: content,
      contextInfo: forwardedContext({}),
    }
  }
  if (!isTextOnlyContent(content)) return content
  if (!isEligibleChat(chat)) return content
  const length = characterLength(content.text)
  if (!length || length > MAX_FORWARDED_TEXT_LENGTH) return content
  const contextInfo = forwardedContext(content)
  if (!contextInfo) return content
  return {
    ...content,
    contextInfo,
  }
}

export function patchSocketForwardMarking(sock: any): any {
  if (!sock || typeof sock !== 'object' || typeof sock.sendMessage !== 'function') return sock
  if (sock[FORWARD_MARK_KEY]) return sock
  const original = sock.sendMessage
  const wrapped = async function (jid: string, content: any, options?: any) {
    const marked = markForwardedText(content, jid)
    return original.call(sock, jid, marked, options)
  }
  try {
    Object.defineProperty(sock, FORWARD_MARK_KEY, {
      value: true,
      enumerable: false,
      configurable: false,
      writable: false,
    })
  } catch {
    sock[FORWARD_MARK_KEY] = true
  }
  sock.sendMessage = wrapped
  return sock
}
