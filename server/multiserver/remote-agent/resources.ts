import fs from 'node:fs'
import os from 'node:os'
import { clamp, type NodeMetrics } from './protocol.ts'

let lastCpuSample: { usage: number; at: number } | null = null

async function cgroupCpuUsage(): Promise<number | null> {
  const files = [
    '/sys/fs/cgroup/cpu.stat',
    '/sys/fs/cgroup/cpuacct/cpuacct.usage',
    '/sys/fs/cgroup/cpu/cpuacct.usage',
  ]
  for (const file of files) {
    try {
      const text = await fs.promises.readFile(file, 'utf8')
      const match = text.match(/^usage_usec\s+(\d+)/m)
      if (match) return Number(match[1])
      const value = Number(text.trim())
      if (Number.isFinite(value) && value >= 0) return value / 1_000
    } catch {
    }
  }
  return null
}

async function cgroupCpuCores(fallback: number): Promise<number> {
  try {
    const text = await fs.promises.readFile('/sys/fs/cgroup/cpu.max', 'utf8')
    const [quotaRaw, periodRaw] = text.trim().split(/\s+/)
    if (quotaRaw !== 'max') {
      const quota = Number(quotaRaw)
      const period = Number(periodRaw || 100_000)
      if (Number.isFinite(quota) && quota > 0 && Number.isFinite(period) && period > 0) {
        return Math.max(0.05, quota / period)
      }
    }
  } catch {
  }
  try {
    const [quotaText, periodText] = await Promise.all([
      fs.promises.readFile('/sys/fs/cgroup/cpu/cpu.cfs_quota_us', 'utf8'),
      fs.promises.readFile('/sys/fs/cgroup/cpu/cpu.cfs_period_us', 'utf8'),
    ])
    const quota = Number(quotaText.trim())
    const period = Number(periodText.trim() || 100_000)
    if (Number.isFinite(quota) && quota > 0 && Number.isFinite(period) && period > 0) {
      return Math.max(0.05, quota / period)
    }
  } catch {
  }
  return fallback
}

async function cgroupMemory(): Promise<{ total: number; free: number } | null> {
  const readPair = async (limitFile: string, usageFile: string) => {
    try {
      const [limitText, usageText] = await Promise.all([
        fs.promises.readFile(limitFile, 'utf8'),
        fs.promises.readFile(usageFile, 'utf8'),
      ])
      const trimmed = limitText.trim()
      if (!trimmed || trimmed === 'max') return null
      const total = Number(trimmed)
      const usage = Number(usageText.trim())
      if (
        Number.isFinite(total) &&
        total > 0 &&
        total < 1e15 &&
        Number.isFinite(usage) &&
        usage >= 0
      ) {
        return { total, free: Math.max(0, total - usage) }
      }
    } catch {
    }
    return null
  }
  return (
    (await readPair('/sys/fs/cgroup/memory.max', '/sys/fs/cgroup/memory.current')) ||
    (await readPair('/sys/fs/cgroup/memory/memory.limit_in_bytes', '/sys/fs/cgroup/memory/memory.usage_in_bytes'))
  )
}

async function diskInfo(root: string) {
  try {
    const stats = await fs.promises.statfs(root)
    const blockSize = Number(stats.bsize || 0)
    const total = Number(stats.blocks || 0) * blockSize
    const free = Number(stats.bavail || stats.bfree || 0) * blockSize
    return { total, free }
  } catch {
    return { total: 0, free: 0 }
  }
}

export async function collectMetrics(): Promise<NodeMetrics> {
  const cpus = os.cpus()
  const hostCores = Math.max(1, cpus.length)
  const load = os.loadavg()
  const memory = await cgroupMemory()
  const memTotal = memory?.total || os.totalmem()
  const memFree = memory?.free ?? os.freemem()
  const memUsed = Math.max(0, memTotal - memFree)
  const disk = await diskInfo('/')
  const diskUsed = Math.max(0, disk.total - disk.free)
  const now = Date.now()
  const cgroupUsage = await cgroupCpuUsage()
  const effectiveCores = await cgroupCpuCores(hostCores)
  let cpuLoadPerCore = load[0] / effectiveCores

  if (cgroupUsage !== null) {
    if (lastCpuSample && now > lastCpuSample.at) {
      const elapsedMs = now - lastCpuSample.at
      const delta = Math.max(0, cgroupUsage - lastCpuSample.usage)
      const cgroupCores = await cgroupCpuCores(hostCores)
      cpuLoadPerCore = delta / (elapsedMs * 1_000 * cgroupCores)
      if (!Number.isFinite(cpuLoadPerCore) || cpuLoadPerCore > cgroupCores * 1.5) {
        cpuLoadPerCore = load[0] / effectiveCores
      }
    } else {
      cpuLoadPerCore = 0
    }
    lastCpuSample = { usage: cgroupUsage, at: now }
  } else {
    lastCpuSample = null
  }

  return {
    cpuCores: hostCores,
    load1: Number(load[0].toFixed(3)),
    load5: Number(load[1].toFixed(3)),
    load15: Number(load[2].toFixed(3)),
    cpuPercent: Number(clamp(cpuLoadPerCore * 100, 0, 100).toFixed(2)),
    cpuLoadPerCore: Number(cpuLoadPerCore.toFixed(4)),
    memTotal,
    memFree,
    memUsed,
    memPercent: memTotal ? Number(((memUsed / memTotal) * 100).toFixed(2)) : 0,
    diskTotal: disk.total,
    diskFree: disk.free,
    diskPercent: disk.total ? Number(((diskUsed / disk.total) * 100).toFixed(2)) : 0,
    uptimeSec: Math.round(os.uptime()),
    sampledAt: new Date().toISOString(),
  }
}
