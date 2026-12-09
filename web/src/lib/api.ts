export type Account = {
  id: string
  phone: string
  role: 'owner' | 'user'
  oauth: boolean
  oauthName: string
  oauthUsername: string
  oauthEmail: string
  oauthPicture: string
  raylaisKeyMasked: string
  raylaisKeyConfigured: boolean
}

export type Session = {
  authenticated: boolean
  accountId?: string
  phone?: string
  role?: 'owner' | 'user'
  csrf?: string
  expiresAt?: number
  account?: Account
}

export type SubBot = {
  botId: string
  name: string
  phone: string
  enabled: boolean
  status: string
  connected: boolean
  createdAt: string
  lastStartedAt: string | null
  lastStoppedAt: string | null
  lastError: string | null
}

export type Overview = {
  main: { connected: boolean; botId: string; name: string }
  stats: { total: number; online: number; enabled: number; pairing: number }
  bots: SubBot[]
}

export type BotSettings = {
  id: string
  namebot: string
  namebot2: string
  owner: string
  link: string
  banner: string
  menuGif: string
  menuType: 'auto' | 'video' | 'image'
  menuStyle: 'clasico' | 'minimal' | 'tarjetas'
  menuCustom: string
  idcanal: string
  namecanal: string
  prefijo: string[] | string
  type: string
  antiprivado: boolean
  commandsejecut: number
  createdAt: string
}

export type Group = {
  id: string
  title: string
  antiLinks: boolean
  warnLimit: number
  welcomeEnabled: boolean
  welcomeMessage: string
  farewellEnabled: boolean
  farewellMessage: string
  rules: string
  schedule: {
    enabled: boolean
    closeTime: string
    openTime: string
    timezone: string
    state: string
  }
}

export type StickerRequest = {
  id: string
  accountId: string
  accountLabel: string
  kind: 'normal' | 'audio'
  mime: string
  filename: string
  note: string
  status: string
  createdAt: string
  reviewedAt?: string
  reason?: string
  error?: string
}

export class ApiError extends Error {
  status: number
  body: any
  constructor(message: string, status: number, body: any) {
    super(message)
    this.status = status
    this.body = body
  }
}

let csrfToken = ''

async function request<T = any>(path: string, options: RequestInit = {}): Promise<T> {
  const method = String(options.method || 'GET').toUpperCase()
  const headers = new Headers(options.headers || {})
  if (options.body && !headers.has('content-type')) headers.set('content-type', 'application/json')
  if (method !== 'GET' && method !== 'HEAD' && csrfToken) {
    headers.set('x-csrf-token', csrfToken)
  }
  const response = await fetch(path, { ...options, headers, credentials: 'same-origin' })
  let data: any = null
  try {
    data = await response.json()
  } catch {
    data = null
  }
  if (data?.csrf) csrfToken = data.csrf
  if (response.status === 401) {
    csrfToken = ''
    window.dispatchEvent(new Event('tensura:unauth'))
  }
  if (!response.ok || data?.ok === false) {
    throw new ApiError(String(data?.error || `Error HTTP ${response.status}`), response.status, data)
  }
  return data as T
}

export const api = {
  async session(): Promise<Session> {
    const data = await request<Session>('/api/session')
    if (data?.csrf) csrfToken = data.csrf
    return data
  },
  overview: () => request<{ ok: true; data: Overview }>('/api/overview').then(r => r.data),
  account: () => request<{ ok: true; account: Account }>('/api/account').then(r => r.account),
  logout: () => request('/api/logout', { method: 'POST' }),
  botSettings: (botId: string) =>
    request<{ ok: true; data: { botId: string; main: boolean; name: string; phone: string; settings: BotSettings } }>(
      `/api/bots/${encodeURIComponent(botId)}/settings`
    ).then(r => r.data),
  saveBotSettings: (botId: string, patch: Record<string, any>) =>
    request<{ ok: true; data: { botId: string; main: boolean; settings: BotSettings; remoteApplied?: boolean | null } }>(
      `/api/bots/${encodeURIComponent(botId)}/settings`,
      { method: 'PATCH', body: JSON.stringify(patch) }
    ).then(r => r.data),
  pair: (input: { method: 'qr' | 'code'; phone?: string }) =>
    request<{ ok: true; data: { sessionId: string; method: string; status: string; botId: string; qr: string; code: string; error: string } }>(
      '/api/pairings',
      { method: 'POST', body: JSON.stringify(input) }
    ).then(r => r.data),
  pairing: (sessionId: string) =>
    request<{ ok: true; data: { sessionId: string; method: string; status: string; botId: string; qr: string; code: string; error: string } }>(
      `/api/pairings/${encodeURIComponent(sessionId)}`
    ).then(r => r.data),
  cancelPairing: (sessionId: string) =>
    request(`/api/pairings/${encodeURIComponent(sessionId)}`, { method: 'DELETE' }),
  botAction: (botId: string, action: 'start' | 'stop') =>
    request<{ ok: true; data: Overview }>(`/api/bots/${encodeURIComponent(botId)}/${action}`, { method: 'POST' }).then(r => r.data),
  deleteBot: (botId: string) =>
    request<{ ok: true; data: Overview }>(`/api/bots/${encodeURIComponent(botId)}`, { method: 'DELETE' }).then(r => r.data),
  groups: () => request<{ ok: true; data: { groups: Group[] } }>('/api/groups').then(r => r.data.groups),
  saveGroup: (jid: string, patch: Record<string, any>) =>
    request(`/api/groups/${encodeURIComponent(jid)}`, { method: 'PATCH', body: JSON.stringify(patch) }),
  stickerRequests: () =>
    request<{ ok: true; requests: StickerRequest[] }>('/api/stickers/requests').then(r => r.requests),
  adminStickerRequests: () =>
    request<{ ok: true; requests: StickerRequest[] }>('/api/stickers/admin/requests').then(r => r.requests),
  createStickerRequest: (input: { kind: 'normal' | 'audio'; mime: string; filename: string; note: string; data: string }) =>
    request<{ ok: true; request: StickerRequest }>('/api/stickers/requests', {
      method: 'POST',
      body: JSON.stringify(input),
    }).then(r => r.request),
  reviewSticker: (id: string, action: 'approve' | 'reject', reason = '') =>
    request(`/api/stickers/requests/${encodeURIComponent(id)}/${action}`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }),
  saveRaylaisKey: (key: string) =>
    request<{ ok: true; account: Account }>('/api/raylais/key', {
      method: 'POST',
      body: JSON.stringify({ key }),
    }).then(r => r.account),
  purge: (dryRun: boolean) =>
    request<{ ok: true; result: any }>('/api/admin/purge', {
      method: 'POST',
      body: JSON.stringify({ confirm: 'BORRAR', dryRun }),
    }).then(r => r.result),
}
