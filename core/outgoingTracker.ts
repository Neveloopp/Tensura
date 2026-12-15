export const OUTGOING_TRACKER_KEY = Symbol.for('tensura.outgoingTracker')

const OUTGOING_ID_TTL_MS = 15 * 60_000
const DEFAULT_WAIT_MS = 1_500

type OutgoingState = {
  pending: number
  ids: Map<string, number>
}

function pruneState(state: OutgoingState, now = Date.now()) {
  for (const [id, at] of state.ids) {
    if (now - at > OUTGOING_ID_TTL_MS) state.ids.delete(id)
  }
}

function recordId(state: OutgoingState, id: any) {
  const value = String(id || '').trim()
  if (!value) return
  pruneState(state)
  state.ids.set(value, Date.now())
}

export function trackOutgoingMessages(sock: any): OutgoingState | null {
  if (!sock || typeof sock !== 'object') return null
  const existing = sock[OUTGOING_TRACKER_KEY] as OutgoingState | undefined
  if (existing?.ids instanceof Map) return existing

  const state: OutgoingState = { pending: 0, ids: new Map() }
  try {
    Object.defineProperty(sock, OUTGOING_TRACKER_KEY, {
      value: state,
      enumerable: false,
      configurable: false,
      writable: false,
    })
  } catch {
    sock[OUTGOING_TRACKER_KEY] = state
  }

  const wrap = (method: string, extractId: (result: any, args: any[]) => any) => {
    const original = sock[method]
    if (typeof original !== 'function') return
    sock[method] = async (...args: any[]) => {
      state.pending += 1
      try {
        const result = await original.apply(sock, args)
        recordId(state, extractId(result, args))
        return result
      } finally {
        state.pending = Math.max(0, state.pending - 1)
      }
    }
  }

  wrap('sendMessage', result => result?.key?.id)
  wrap('relayMessage', (_result, args) => args?.[2]?.messageId)
  return state
}

export async function isBotOutgoingMessage(
  sock: any,
  raw: any,
  timeoutMs = DEFAULT_WAIT_MS
): Promise<boolean> {
  const state = sock?.[OUTGOING_TRACKER_KEY] as OutgoingState | undefined
  if (!state || !(state.ids instanceof Map)) return false
  const id = String(raw?.key?.id || '').trim()
  if (!id) return false
  pruneState(state)
  if (state.ids.has(id)) return true

  const deadline = Date.now() + Math.max(0, timeoutMs)
  while (!state.ids.has(id) && state.pending > 0 && Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 20))
    pruneState(state)
  }
  return state.ids.has(id)
}
