import { accessSync, constants, lstatSync } from 'node:fs'
import { join } from 'node:path'
import { checkSchema, LATEST_SCHEMA_VERSION } from './db/migrate.mjs'
import { authorityReady } from './auth/authorization.mjs'
import { assertStorageAdapter } from './storage/storage-contract.mjs'
import { protectedPages } from './feishu/kb-targets.mjs'

export function recoveryHeld({ recoveryHold,workRoot,stateDir }) {
  if (recoveryHold === true) return true
  for (const root of [workRoot,stateDir]) {
    if (!root) continue
    try {
      if (lstatSync(join(root,'recovery-hold.json'),{ throwIfNoEntry:false })) return true
    } catch { return true }
  }
  return false
}

export function protectionIntact(db) {
  const lookup = db.prepare("SELECT 1 FROM protected_feishu_resources WHERE resource_type=? AND resource_id=? AND reason='historical'")
  return protectedPages.every(page => ['video_code','wiki_node','docx'].every((kind,i) => lookup.get(kind,page[i])))
}

function safe(fn) {
  try { return !!fn() } catch { return false }
}

export function productionChecks({ config,mode,db,verifier,capabilities,storage }) {
  let queue = null
  const database = safe(() => {
    if (mode!=='database' || !checkSchema(db) || LATEST_SCHEMA_VERSION!==3 || !protectionIntact(db)) return false
    queue = db.prepare(`SELECT
      (SELECT count(*) FROM outbox_jobs WHERE status='pending') pendingOutboxJobs,
      (SELECT count(*) FROM worker_jobs WHERE status IN ('pending','retry')) pendingWorkerJobs,
      (SELECT count(*) FROM worker_jobs WHERE status='dead_letter') deadLetterJobs,
      (SELECT count(*) FROM external_operations WHERE status IN ('CREATE_UNKNOWN','MANUAL_REVIEW')) unknownExternalOps,
      (SELECT count(*) FROM ai_jobs WHERE status IN ('SUBMIT_UNKNOWN','RECONCILIATION_REQUIRED')) reconciliationAiJobs`).get()
    return true
  })
  const stateDir = safe(() => {
    accessSync(config.stateDir,constants.R_OK | constants.W_OK | constants.X_OK)
    return lstatSync(config.stateDir).isDirectory()
  })
  const requiredCapabilities = safe(() => (config.requiredCapabilities ?? []).every(k => capabilities[k]===true)
    && (!capabilities.storage || assertStorageAdapter(storage)))
  const authority = authorityReady(config,'media-api')
  const recoveryHold = recoveryHeld(config)
  const checks = { database,stateDir,verifier:!!verifier,authority,requiredCapabilities,recoveryHold,queue }
  const ready = database && stateDir && !!verifier && authority && requiredCapabilities && !recoveryHold
  return { status:ready ? 'ready' : 'unavailable',recoveryHold,checks }
}
