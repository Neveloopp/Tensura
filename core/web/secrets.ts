import crypto from 'crypto'
import fs from 'fs'
import path from 'path'

const SECRET_FILE = path.resolve(
  process.env.SUBBOT_SECRET_FILE || path.join('database', '.web-secret')
)

let cachedKey: Buffer | null = null

function secretKey(): Buffer {
  if (cachedKey) return cachedKey
  const configured = String(process.env.SUBBOT_SECRET_KEY || '').trim()
  if (configured) {
    cachedKey = crypto.createHash('sha256').update(configured).digest()
    return cachedKey
  }
  try {
    const stored = fs.readFileSync(SECRET_FILE, 'utf8').trim()
    if (/^[a-f0-9]{64}$/i.test(stored)) {
      cachedKey = Buffer.from(stored, 'hex')
      return cachedKey
    }
  } catch {}
  cachedKey = crypto.randomBytes(32)
  try {
    fs.mkdirSync(path.dirname(SECRET_FILE), { recursive: true })
    fs.writeFileSync(SECRET_FILE, `${cachedKey.toString('hex')}\n`, { mode: 0o600 })
  } catch {}
  return cachedKey
}

export function encryptSecret(value: string): string {
  const plain = String(value ?? '')
  const iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv('aes-256-gcm', secretKey(), iv)
  const encrypted = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return ['v1', iv.toString('base64url'), tag.toString('base64url'), encrypted.toString('base64url')].join('.')
}

export function decryptSecret(value: string | null | undefined): string {
  const raw = String(value || '')
  if (!raw.startsWith('v1.')) return ''
  try {
    const [, ivPart, tagPart, dataPart] = raw.split('.')
    if (!ivPart || !tagPart || !dataPart) return ''
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      secretKey(),
      Buffer.from(ivPart, 'base64url')
    )
    decipher.setAuthTag(Buffer.from(tagPart, 'base64url'))
    return Buffer.concat([
      decipher.update(Buffer.from(dataPart, 'base64url')),
      decipher.final(),
    ]).toString('utf8')
  } catch {
    return ''
  }
}

export function maskSecret(value: string): string {
  const text = String(value || '')
  if (!text) return ''
  if (text.length <= 10) return `${text.slice(0, 2)}…${text.slice(-2)}`
  return `${text.slice(0, 6)}…${text.slice(-4)}`
}
