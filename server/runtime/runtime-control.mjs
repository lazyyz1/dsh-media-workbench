import { readFileSync, statSync } from 'node:fs'

export const CONTROL_FLAGS = Object.freeze([
  'MEDIA_MASTER_ENABLED',
  'MEDIA_ENTRY_ENABLED',
  'MEDIA_UPLOAD_ENABLED',
  'MEDIA_PROCESS_ENABLED',
  'MEDIA_AI_ENABLED',
  'MEDIA_ASR_ENABLED',
  'MEDIA_FEISHU_WRITE_ENABLED',
  'MEDIA_HAITUN_ENABLED',
])

const CACHE_TTL_MS = 800
const cache = new Map()

// Reads optional host-managed dynamic kill-switch JSON file (<= 1s refresh).
// When the control file is configured and present, malformed/unreadable JSON fails closed (all false).
// When MEDIA_CONTROL_FILE is not configured, defaults to all true so startup env gates remain authoritative.
export function readRuntimeControl(controlFile = process.env.MEDIA_CONTROL_FILE, now = Date.now()) {
  if (!controlFile) {
    return Object.fromEntries(CONTROL_FLAGS.map(k => [k, true]))
  }
  const hit = cache.get(controlFile)
  if (hit && now - hit.at < CACHE_TTL_MS) return hit.state
  let state
  try {
    const info = statSync(controlFile, { throwIfNoEntry: false })
    if (!info) {
      state = Object.fromEntries(CONTROL_FLAGS.map(k => [k, true]))
    } else if (!info.isFile() || info.size > 16384) {
      state = Object.fromEntries(CONTROL_FLAGS.map(k => [k, false]))
    } else {
      const parsed = JSON.parse(readFileSync(controlFile, 'utf8'))
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        state = Object.fromEntries(CONTROL_FLAGS.map(k => [k, false]))
      } else {
        const master = parsed.MEDIA_MASTER_ENABLED === true
        state = Object.fromEntries(CONTROL_FLAGS.map(k => [k, k === 'MEDIA_MASTER_ENABLED' ? master : master && parsed[k] === true]))
      }
    }
  } catch {
    state = Object.fromEntries(CONTROL_FLAGS.map(k => [k, false]))
  }
  cache.set(controlFile, { at: now, state })
  return state
}

export function clearRuntimeControlCache() {
  cache.clear()
}
