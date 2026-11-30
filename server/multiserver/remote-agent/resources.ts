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
  const cores = Math.max(1, cpus.length)
  const load = os.loadavg()
  const memTotal = os.totalmem()
  const memFree = os.freemem()
  const memUsed = Math.max(0, memTotal - memFree)
  const disk = await diskInfo('/')
  const diskUsed = Math.max(0, disk.total - disk.free)
  const now = Date.now()
  const cgroupUsage = await cgroupCpuUsage()
  let cpuLoadPerCore = load[0] / cores

  if (cgroupUsage !== null) {
    if (lastCpuSample && now > lastCpuSample.at) {
      const elapsedMs = now - lastCpuSample.at
      const delta = Math.max(0, cgroupUsage - lastCpuSample.usage)
      cpuLoadPerCore = delta / (elapsedMs * 1_000 * cores)
    } else {
      cpuLoadPerCore = 0
    }
    lastCpuSample = { usage: cgroupUsage, at: now }
  } else {
    lastCpuSample = null
  }

  return {
    cpuCores: cores,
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
