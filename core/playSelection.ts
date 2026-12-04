/*
 * Selección de descargas de play.
 * El usuario responde al mensaje del resultado con aud/vid y -doc.
 */

const PLAY_SELECTION_RE = /^(aud|vid|audio|video)(?:\s+-doc)?$/i
const PLAY_CARD_RE = /youtu\.be\/|youtube\.com\/(?:watch|shorts|embed|live)/i

export function isPlaySelection(text: string): boolean {
  return PLAY_SELECTION_RE.test(String(text || '').trim())
}

export function isPlayCardText(text: string): boolean {
  const value = String(text || '')
  return PLAY_CARD_RE.test(value) && /(?:responde|selecciona|descargar|\baud\b|\bvid\b)/i.test(value)
}
