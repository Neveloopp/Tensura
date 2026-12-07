import fs from 'fs'
import path from 'path'
import { webAccountStore, type WebAccount } from './accounts.ts'
import { subBotStore } from '../subbots/store.ts'

const STATE_FILE = path.resolve(
  process.env.PRE_REGISTRATION_STATE_FILE || path.join('database', 'pre-registration.json')
)

export type PreRegistrationPurgeOptions = {
  dryRun?: boolean
  manager: {
    removeBot: (botId: string, ownerAccountId?: string) => Promise<boolean>
  }
  removeRemoteBot?: (botId: string) => void | Promise<void>
}

export type PreRegistrationPurgeResult = {
  dryRun: boolean
  deadline: string
  accounts: Array<{ id: string; phone: string; oauth: boolean; bots: number }>
  bots: Array<{ botId: string; phone: string; ownerAccountId: string }>
  keptAccounts: number
  protectedAccounts: number
  removedAccounts: number
  removedBots: number
  errors: string[]
}

export function preRegistrationDeadline(): number {
  const value = String(
    process.env.PRE_REGISTRATION_DEADLINE || '2026-12-08T23:59:59-05:00'
  ).trim()
  const parsed = Date.parse(value)
  return Number.isFinite(parsed) ? parsed : Date.parse('2026-12-08T23:59:59-05:00')
}

export function isPreRegistered(account: WebAccount | null | undefined): boolean {
  return Boolean(account?.oauthSub && account?.raylaisKeyEnc && account?.preRegisteredAt)
}

function protectedPhones(): Set<string> {
  const values = [
    process.env.OWNER_NUMBER || '',
    process.env.SUBBOT_WEB_PHONE || '',
    process.env.PROTECTED_ACCOUNT_PHONES || '',
  ]
  return new Set(
    values
      .join(',')
      .split(',')
      .map(value => value.replace(/\D/g, ''))
      .filter(Boolean)
  )
}

function isProtected(account: WebAccount, phones: Set<string>): boolean {
  return account.role === 'owner' || Boolean(account.phone && phones.has(account.phone))
}

export async function purgeUnregistered(
  options: PreRegistrationPurgeOptions
): Promise<PreRegistrationPurgeResult> {
  const dryRun = Boolean(options.dryRun)
  const accounts = await webAccountStore.list()
  const phones = protectedPhones()
  const protectedIds = new Set(
    accounts.filter(account => isProtected(account, phones)).map(account => account.id)
  )
  const kept = new Set(accounts.filter(isPreRegistered).map(account => account.id))
  const safe = new Set([...kept, ...protectedIds])
  const doomedAccounts = accounts.filter(account => !safe.has(account.id))
  const doomedIds = new Set(doomedAccounts.map(account => account.id))
  const bots = await subBotStore.list()
  const doomedBots = bots.filter(
    record => !record.ownerAccountId || doomedIds.has(record.ownerAccountId)
  )

  const errors: string[] = []
  let removedBots = 0
  let removedAccounts = 0

  const perAccount = new Map<string, number>()
  for (const bot of doomedBots) {
    const key = String(bot.ownerAccountId || '')
    perAccount.set(key, (perAccount.get(key) || 0) + 1)
  }

  if (!dryRun) {
    for (const bot of doomedBots) {
      try {
        await options.removeRemoteBot?.(bot.botId)
      } catch (error: any) {
        errors.push(`${bot.botId}: no se pudo borrar en remoto (${error?.message || error})`)
      }
      try {
        await options.manager.removeBot(bot.botId, bot.ownerAccountId || undefined)
        removedBots += 1
      } catch (error: any) {
        errors.push(`${bot.botId}: ${error?.message || error}`)
      }
    }
    for (const account of doomedAccounts) {
      try {
        await webAccountStore.remove(account.id)
        removedAccounts += 1
      } catch (error: any) {
        errors.push(`${account.id}: ${error?.message || error}`)
      }
    }
    const payload = {
      lastPurgeAt: new Date().toISOString(),
      removedAccounts,
      removedBots,
      errors,
    }
    try {
      fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true })
      fs.writeFileSync(STATE_FILE, `${JSON.stringify(payload, null, 2)}\n`, 'utf8')
    } catch {}
  }

  return {
    dryRun,
    deadline: new Date(preRegistrationDeadline()).toISOString(),
    accounts: doomedAccounts.map(account => ({
      id: account.id,
      phone: account.phone,
      oauth: Boolean(account.oauthSub),
      bots: perAccount.get(account.id) || 0,
    })),
    bots: doomedBots.map(bot => ({
      botId: bot.botId,
      phone: bot.phone || '',
      ownerAccountId: String(bot.ownerAccountId || ''),
    })),
    keptAccounts: accounts.filter(account => kept.has(account.id)).length,
    protectedAccounts: protectedIds.size,
    removedAccounts,
    removedBots,
    errors,
  }
}

export function purgeEnforced(): boolean {
  return /^(1|true|yes|on)$/i.test(String(process.env.PRE_REGISTRATION_ENFORCE || '').trim())
}
