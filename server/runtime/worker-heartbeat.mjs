import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { LATEST_SCHEMA_VERSION } from '../db/migrate.mjs'

export const HEARTBEAT_FILE = 'worker-heartbeat.json'
export const HEARTBEAT_TTL_MS = 20000

export function writeWorkerHeartbeat(stateDir, payload) {
  if (!stateDir) return null
  const record = {
    updatedAt: payload.updatedAt ?? Date.now(),
    registeredHandlers: [...(payload.registeredHandlers ?? [])].sort(),
    workerVersion: String(payload.workerVersion ?? '0.2.0'),
    schemaVersion: Number(payload.schemaVersion ?? LATEST_SCHEMA_VERSION),
    adapters: {
      cos: payload.adapters?.cos === true,
      ai: payload.adapters?.ai === true,
      feishu: payload.adapters?.feishu === true,
      asr: payload.adapters?.asr === true,
    },
    billingReady: payload.billingReady === true,
    recoveryHold: payload.recoveryHold === true,
  }
  const dest = join(stateDir, HEARTBEAT_FILE)
  const tmp = dest + '.tmp.' + process.pid
  writeFileSync(tmp, JSON.stringify(record) + '\n', { mode: 0o600 })
  renameSync(tmp, dest)
  return record
}

export function readWorkerHeartbeat(stateDir, { now = Date.now(), expectedVersion = '0.2.0' } = {}) {
  if (!stateDir) return { alive: false, reason: 'NO_STATE_DIR', record: null }
  try {
    const raw = readFileSync(join(stateDir, HEARTBEAT_FILE), 'utf8')
    const rec = JSON.parse(raw)
    if (!rec || typeof rec !== 'object' || !Number.isSafeInteger(rec.updatedAt)) {
      return { alive: false, reason: 'MALFORMED', record: null }
    }
    const ageMs = now - rec.updatedAt
    if (ageMs < -5000 || ageMs > HEARTBEAT_TTL_MS) {
      return { alive: false, reason: 'STALE', record: rec }
    }
    if (rec.schemaVersion !== LATEST_SCHEMA_VERSION || rec.workerVersion !== expectedVersion) {
      return { alive: false, reason: 'VERSION_MISMATCH', record: rec }
    }
    if (rec.recoveryHold === true) {
      return { alive: false, reason: 'RECOVERY_HOLD', record: rec }
    }
    const dossierReady = Array.isArray(rec.registeredHandlers)
      && rec.registeredHandlers.includes('dossier.sync')
      && rec.adapters?.ai === true
      && rec.adapters?.feishu === true
      && rec.billingReady === true
    return { alive: true, dossierReady, reason: null, record: rec }
  } catch {
    return { alive: false, reason: 'MISSING', record: null }
  }
}
