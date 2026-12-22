import { statfsSync } from 'node:fs'
import { freemem } from 'node:os'

const MiB = 1024 ** 2
export const workspaceLimits = Object.freeze({
  proxyBytes:512*MiB, audioBytes:32*MiB, frameBytes:8*MiB, frameCount:12,
  tempBytes:128*MiB, walBytes:64*MiB, timeoutMs:20*60000,
})

export function reservationBytes(inputBytes) {
  const { proxyBytes,audioBytes,frameBytes,frameCount,tempBytes,walBytes } = workspaceLimits
  const total = inputBytes + proxyBytes + audioBytes + frameBytes*frameCount + tempBytes + walBytes
  if (!Number.isSafeInteger(inputBytes) || inputBytes<1 || !Number.isSafeInteger(total)) throw new Error('INVALID_SIZE')
  return total
}

const heavy = ['media.process','media.transcode','media.keyframes','media.backup']
const day = 86400000
export function inProtectionWindow(action,now,durationMs=workspaceLimits.timeoutMs) {
  if (!heavy.includes(action)) return false
  if (!Number.isSafeInteger(now) || !Number.isSafeInteger(durationMs) || durationMs<0) return true
  const local = (now+8*3600000)%day
  const overlaps = (start,end) => {
    const delta = (start*60000-local+day)%day
    return local>=start*60000 && local<end*60000 || delta<durationMs
  }
  return overlaps(21*60+40,22*60+40) || overlaps(3*60+10,4*60+30)
}

function freeBytes(root) {
  const { bavail,bsize } = statfsSync(root)
  return bavail*bsize
}
const read = value => typeof value==='function' ? value() : value

export function protectionWindowEnd(now) {
  const local = (now + 8 * 3600000) % day
  const midnightUtc = now - local
  if (local >= (21 * 60 + 20) * 60000 && local < (22 * 60 + 40) * 60000) return midnightUtc + (22 * 60 + 40) * 60000
  if (local >= (2 * 60 + 50) * 60000 && local < (4 * 60 + 30) * 60000) return midnightUtc + (4 * 60 + 30) * 60000
  return now + 60000
}

// Called only under the same BEGIN IMMEDIATE as the conditional lease update.
export function assessSchedule(db,action,input,now,options) {
  if (!db.isTransaction) throw new Error('RESERVATION_REQUIRES_LOCK')
  if (!heavy.includes(action)) return { ok:true,reservedBytes:0,reason:null,nextCheckAt:null }
  const { systemReserveBytes=2048*MiB,salesReserveBytes=2048*MiB,maxHeavy=1,
    minFreeMemoryBytes=512*MiB,maxPressure=0.85,estimatedDurationMs=workspaceLimits.timeoutMs } = options
  if (inProtectionWindow(action,now,estimatedDurationMs))
    return { ok:false,reservedBytes:null,reason:'PROTECTION_WINDOW',nextCheckAt:protectionWindowEnd(now) }
  if (read(options.salesBusy ?? false)!==false)
    return { ok:false,reservedBytes:null,reason:'SALES_BUSY',nextCheckAt:now+30000 }
  const memory = read(options.freeMemoryBytes ?? freemem)
  const pressure = read(options.pressure ?? 0)
  if (!Number.isFinite(memory) || memory<minFreeMemoryBytes)
    return { ok:false,reservedBytes:null,reason:'LOW_MEMORY',nextCheckAt:now+30000 }
  if (!Number.isFinite(pressure) || pressure>=maxPressure)
    return { ok:false,reservedBytes:null,reason:'HIGH_PRESSURE',nextCheckAt:now+30000 }
  const active = db.prepare(`SELECT coalesce(sum(disk_reserved_bytes),0) reserved,
    count(*) FILTER(WHERE action IN ('media.process','media.transcode','media.keyframes','media.backup')) heavy
    FROM worker_jobs WHERE status='running'`).get()
  if (!Number.isSafeInteger(maxHeavy) || active.heavy>=maxHeavy)
    return { ok:false,reservedBytes:null,reason:'MAX_CONCURRENCY',nextCheckAt:now+15000 }
  let actualFreeBytes
  try { actualFreeBytes = read(options.actualFreeBytes ?? (() => freeBytes(options.workRoot))) }
  catch { return { ok:false,reservedBytes:null,reason:'DISK_STAT_FAILED',nextCheckAt:now+60000 } }
  if (![actualFreeBytes,systemReserveBytes,salesReserveBytes].every(v => Number.isSafeInteger(v) && v>=0))
    return { ok:false,reservedBytes:null,reason:'DISK_STAT_FAILED',nextCheckAt:now+60000 }
  const availableWorkspace = actualFreeBytes-systemReserveBytes-salesReserveBytes-active.reserved
  const required = reservationBytes(input.sizeBytes)
  if (availableWorkspace<required)
    return { ok:false,reservedBytes:null,reason:'INSUFFICIENT_DISK',nextCheckAt:now+60000 }
  return { ok:true,reservedBytes:required,reason:null,nextCheckAt:null }
}

export function scheduleReservation(db,action,input,now,options) {
  const result = assessSchedule(db,action,input,now,options)
  return result.ok ? result.reservedBytes : null
}
