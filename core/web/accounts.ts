import fs from 'fs'
import path from 'path'
import crypto from 'crypto'

export type WebAccountRole = 'owner' | 'user'

export type WebAccount = {
  id: string
  phone: string
  passwordHash: string
  role: WebAccountRole
  createdAt: string
  oauthSub?: string
  oauthName?: string
  oauthUsername?: string
  oauthEmail?: string
  oauthPicture?: string
  raylaisKeyEnc?: string
  raylaisKeyMasked?: string
  raylaisKeyUpdatedAt?: string
  preRegisteredAt?: string
}

type AccountData = {
  version: number
  accounts: WebAccount[]
}

const DATA_FILE = path.resolve(
  process.env.SUBBOT_WEB_ACCOUNTS_FILE || path.join('database', 'web-accounts.json')
)
const PHONE = /^\d{7,15}$/
const OAUTH_SUB = /^[A-Za-z0-9._:@-]{1,200}$/
const MIN_PASSWORD = 6
const MAX_PASSWORD = 128

const now = () => new Date().toISOString()

export function normalizeAccountPhone(value: any): string {
  const phone = String(value || '').replace(/\D/g, '')
  if (!PHONE.test(phone)) {
    throw new Error('Indica un teléfono con código de país, solo dígitos (7 a 15).')
  }
  return phone
}

function normalizePassword(value: any): string {
  const password = String(value ?? '')
  if (password.length < MIN_PASSWORD) {
    throw new Error(`La contraseña debe tener al menos ${MIN_PASSWORD} caracteres.`)
  }
  if (password.length > MAX_PASSWORD) {
    throw new Error(`La contraseña no puede superar ${MAX_PASSWORD} caracteres.`)
  }
  return password
}

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16)
  const hash = crypto.scryptSync(password, salt, 64)
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`
}

function verifyPassword(password: string, stored: string): boolean {
  try {
    const [algorithm, saltHex, hashHex] = String(stored || '').split('$')
    if (algorithm !== 'scrypt' || !saltHex || !hashHex) return false
    const salt = Buffer.from(saltHex, 'hex')
    const expected = Buffer.from(hashHex, 'hex')
    const actual = crypto.scryptSync(password, salt, expected.length)
    return expected.length === actual.length && crypto.timingSafeEqual(expected, actual)
  } catch {
    return false
  }
}

function text(value: any, max = 200): string {
  return String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
}

function normalizeAccount(input: any): WebAccount | null {
  try {
    const role: WebAccountRole = input?.role === 'owner' ? 'owner' : 'user'
    const phone = String(input?.phone || '').replace(/\D/g, '')
    if (phone && !PHONE.test(phone)) return null
    const passwordHash = String(input?.passwordHash || '')
    const hasPassword = /^scrypt\$[a-f0-9]+\$[a-f0-9]+$/i.test(passwordHash)
    const oauthSub = text(input?.oauthSub, 200)
    if (oauthSub && !OAUTH_SUB.test(oauthSub)) return null
    if (!hasPassword && !oauthSub) return null

    const storedId = String(input?.id || '').trim()
    const raylaisKeyEnc = String(input?.raylaisKeyEnc || '')
    const preRegisteredAt =
      oauthSub && /^v1\./.test(raylaisKeyEnc)
        ? new Date(input?.preRegisteredAt || now()).toISOString()
        : undefined

    return {
      id: /^acc-[a-f0-9]{16}$/.test(storedId)
        ? storedId
        : `acc-${crypto.randomBytes(8).toString('hex')}`,
      phone,
      passwordHash: hasPassword ? passwordHash : '',
      role,
      createdAt: new Date(input?.createdAt || now()).toISOString(),
      ...(oauthSub ? { oauthSub } : {}),
      ...(text(input?.oauthName) ? { oauthName: text(input?.oauthName) } : {}),
      ...(text(input?.oauthUsername) ? { oauthUsername: text(input?.oauthUsername) } : {}),
      ...(text(input?.oauthEmail) ? { oauthEmail: text(input?.oauthEmail) } : {}),
      ...(text(input?.oauthPicture, 500) ? { oauthPicture: text(input?.oauthPicture, 500) } : {}),
      ...(/^v1\./.test(raylaisKeyEnc) ? { raylaisKeyEnc } : {}),
      ...(text(input?.raylaisKeyMasked, 80)
        ? { raylaisKeyMasked: text(input?.raylaisKeyMasked, 80) }
        : {}),
      ...(input?.raylaisKeyUpdatedAt
        ? { raylaisKeyUpdatedAt: new Date(input.raylaisKeyUpdatedAt).toISOString() }
        : {}),
      ...(preRegisteredAt ? { preRegisteredAt } : {}),
    }
  } catch {
    return null
  }
}

function clone(account: WebAccount): WebAccount {
  return { ...account }
}

class WebAccountStore {
  private data: AccountData = { version: 1, accounts: [] }
  private ready: Promise<void> | null = null
  private queue: Promise<unknown> = Promise.resolve()

  async init(): Promise<void> {
    if (!this.ready) this.ready = this.load()
    return this.ready
  }

  private async load(): Promise<void> {
    fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true })
    let parsed: any = null
    try {
      parsed = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'))
    } catch {}
    const seenIds = new Set<string>()
    const seenPhones = new Set<string>()
    const seenOauth = new Set<string>()
    const accounts = (Array.isArray(parsed?.accounts) ? parsed.accounts : [])
      .map(normalizeAccount)
      .filter((account): account is WebAccount => {
        if (!account || !account.id) return false
        if (seenIds.has(account.id)) return false
        if (account.phone && seenPhones.has(account.phone)) return false
        if (account.oauthSub && seenOauth.has(account.oauthSub)) return false
        seenIds.add(account.id)
        if (account.phone) seenPhones.add(account.phone)
        if (account.oauthSub) seenOauth.add(account.oauthSub)
        return true
      })
    this.data = { version: 1, accounts }
    await this.write()
  }

  private async write(): Promise<void> {
    fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true })
    const temporary = `${DATA_FILE}.${process.pid}.${Date.now()}.tmp`
    await fs.promises.writeFile(temporary, `${JSON.stringify(this.data, null, 2)}\n`, 'utf8')
    await fs.promises.rename(temporary, DATA_FILE)
  }

  private async mutate<T>(handler: (data: AccountData) => T): Promise<T> {
    await this.init()
    const operation = this.queue.then(async () => {
      const result = handler(this.data)
      await this.write()
      return result
    })
    this.queue = operation.catch(() => undefined)
    return operation
  }

  async findByPhone(phone: string): Promise<WebAccount | null> {
    await this.init()
    const value = String(phone || '').replace(/\D/g, '')
    const account = this.data.accounts.find(item => item.phone === value)
    return account ? clone(account) : null
  }

  async getById(id: string): Promise<WebAccount | null> {
    await this.init()
    const account = this.data.accounts.find(item => item.id === id)
    return account ? clone(account) : null
  }

  async findByOauthSub(sub: string): Promise<WebAccount | null> {
    await this.init()
    const account = this.data.accounts.find(item => item.oauthSub === sub)
    return account ? clone(account) : null
  }

  async list(): Promise<WebAccount[]> {
    await this.init()
    return this.data.accounts.map(clone)
  }

  async register(input: { phone: any; password: any }): Promise<WebAccount> {
    const phone = normalizeAccountPhone(input?.phone)
    const password = normalizePassword(input?.password)
    const passwordHash = hashPassword(password)
    return this.mutate(data => {
      if (data.accounts.some(item => item.phone === phone)) {
        const error: any = new Error('Ya existe una cuenta con ese teléfono.')
        error.statusCode = 409
        throw error
      }
      const account: WebAccount = {
        id: `acc-${crypto.randomBytes(8).toString('hex')}`,
        phone,
        passwordHash,
        role: 'user',
        createdAt: now(),
      }
      data.accounts.push(account)
      return clone(account)
    })
  }

  async upsertOauth(
    input: {
      sub: any
      name?: any
      username?: any
      email?: any
      picture?: any
    },
    options: { claimOwner?: boolean } = {}
  ): Promise<WebAccount> {
    const sub = text(input?.sub, 200)
    if (!sub || !OAUTH_SUB.test(sub)) throw new Error('Raylais no devolvió una identidad válida.')
    return this.mutate(data => {
      const existing = data.accounts.find(item => item.oauthSub === sub)
      if (existing) {
        if (text(input.name)) existing.oauthName = text(input.name)
        if (text(input.username)) existing.oauthUsername = text(input.username)
        if (text(input.email)) existing.oauthEmail = text(input.email)
        if (text(input.picture, 500)) existing.oauthPicture = text(input.picture, 500)
        return clone(existing)
      }
      const hasOauthOwner = data.accounts.some(item => item.role === 'owner' && item.oauthSub)
      const account: WebAccount = {
        id: `acc-${crypto.randomBytes(8).toString('hex')}`,
        phone: '',
        passwordHash: '',
        role: options.claimOwner && !hasOauthOwner ? 'owner' : 'user',
        createdAt: now(),
        oauthSub: sub,
        ...(text(input.name) ? { oauthName: text(input.name) } : {}),
        ...(text(input.username) ? { oauthUsername: text(input.username) } : {}),
        ...(text(input.email) ? { oauthEmail: text(input.email) } : {}),
        ...(text(input.picture, 500) ? { oauthPicture: text(input.picture, 500) } : {}),
      }
      data.accounts.push(account)
      return clone(account)
    })
  }

  async setRaylaisKey(id: string, encrypted: string, masked: string): Promise<WebAccount> {
    return this.mutate(data => {
      const account = data.accounts.find(item => item.id === id)
      if (!account) {
        const error: any = new Error('Cuenta no encontrada.')
        error.statusCode = 404
        throw error
      }
      account.raylaisKeyEnc = encrypted
      account.raylaisKeyMasked = masked
      account.raylaisKeyUpdatedAt = now()
      account.preRegisteredAt = account.preRegisteredAt || now()
      return clone(account)
    })
  }

  async remove(id: string): Promise<boolean> {
    return this.mutate(data => {
      const before = data.accounts.length
      data.accounts = data.accounts.filter(item => item.id !== id)
      return data.accounts.length !== before
    })
  }

  async verify(phone: any, password: any): Promise<WebAccount | null> {
    const value = String(phone || '').replace(/\D/g, '')
    if (!PHONE.test(value)) return null
    const account = await this.findByPhone(value)
    if (!account || !account.passwordHash) return null
    if (!verifyPassword(String(password ?? ''), account.passwordHash)) return null
    return clone(account)
  }

  async ensureOwner(phone: any, password: any): Promise<WebAccount> {
    const value = normalizeAccountPhone(phone)
    const passwordValue = normalizePassword(password)
    if (['cambia-esta-clave', 'una-clave-segura'].includes(passwordValue.toLowerCase())) {
      throw new Error('Cambia la contraseña de administrador por una diferente.')
    }
    const passwordHash = hashPassword(passwordValue)
    return this.mutate(data => {
      const existing = data.accounts.find(item => item.phone === value)
      if (existing) {
        existing.passwordHash = passwordHash
        existing.role = 'owner'
        return clone(existing)
      }
      const account: WebAccount = {
        id: `acc-${crypto.randomBytes(8).toString('hex')}`,
        phone: value,
        passwordHash,
        role: 'owner',
        createdAt: now(),
      }
      data.accounts.push(account)
      return clone(account)
    })
  }
}

export const webAccountStore = new WebAccountStore()
