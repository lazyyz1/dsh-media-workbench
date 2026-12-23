import { createHash } from 'node:crypto'
import { createReadStream,lstatSync,readFileSync,readdirSync,writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { checkSchema,LATEST_SCHEMA_VERSION } from '../server/db/migrate.mjs'
import { checkKey,objectVersion } from '../server/storage/storage-contract.mjs'
import { validateAiDossierOutput } from '../shared/contracts/dossier-v2.mjs'
import { validateCampaignReviewOutput } from '../shared/contracts/review-evidence-v1.mjs'
import { safeInput } from '../server/ai/tasks.mjs'
import { protectionIntact } from '../server/readiness.mjs'
import { sha256 } from '../shared/contracts/office-identity-v1.mjs'
import { ensure,safePath } from './ops-common.mjs'

export const databaseName = 'media.sqlite'
export const manifestName = 'backup-manifest.json'
export const assetsName = 'cos-asset-manifest.json'
export const stampOf = time => new Date(time).toISOString().replaceAll(':','-')
export const save = (path,data) => writeFileSync(path,data,{flag:'wx',mode:0o600})
export const readJson = path => JSON.parse(readFileSync(path,'utf8'))
export const json = value => JSON.stringify(value,null,2)+'\n'

export function inspectDatabase(db) {
  // checkSchema also verifies all DDL and the contiguous 001..LATEST migration history.
  ensure(checkSchema(db) && LATEST_SCHEMA_VERSION>=6 && protectionIntact(db),'DATABASE_MISMATCH')
  const tables = db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all()
  const counts = {}
  for (const {name} of tables) {
    ensure(/^[a-z][a-z0-9_]*$/.test(name))
    counts[name] = db.prepare('SELECT count(*) n FROM "'+name+'"').get().n
  }
  const assets = db.prepare(`SELECT asset_id,tenant_id,video_id,cut_version_id,asset_kind,bucket,object_key,
    object_version_id,sha256,size_bytes,lifecycle_status,derived_from_asset_id FROM media_assets
    ORDER BY tenant_id,asset_id`).all()
  const summary = { total:assets.length,verified:0,pending_delete:0,deleted:0 }
  for (const asset of assets) {
    checkKey(asset.object_key)
    objectVersion(asset.object_version_id)
    ensure(!/[?#\\/]/.test(asset.bucket),'INVALID_BUCKET')
    summary[asset.lifecycle_status]++
  }
  return { counts,cos:{ summary,assets } }
}

// Only successful non-financial AI outputs have sidecars. ASR transcripts and
// ad candidates are in SQLite. Never enumerate the cache or copy unbound files.
export function verifyResults(db,workRoot,destination) {
  const jobs = db.prepare("SELECT * FROM ai_jobs WHERE status='SETTLED' AND job_kind='ai' ORDER BY tenant_id,ai_job_id")
  const events = db.prepare('SELECT status FROM media_audit_events WHERE tenant_id=? AND object_id=? AND action=?')
  const files = []
  for (const job of jobs.iterate()) {
    function event(action) {
      const rows = events.all(job.tenant_id,job.ai_job_id,action)
      ensure(rows.length<=1,'DUPLICATE_AI_EVIDENCE')
      return rows[0]?.status
    }
    const outcome = event('ai.settled')
    if (['CANCELLED','FAILED'].includes(outcome)) {
      ensure(!event('ai.result') && !db.prepare("SELECT 1 FROM ai_cost_ledger WHERE tenant_id=? AND ai_job_id=? AND entry_kind='settle'")
        .get(job.tenant_id,job.ai_job_id))
      continue
    }
    ensure(outcome==='SUCCEEDED' && db.prepare("SELECT 1 FROM ai_cost_ledger WHERE tenant_id=? AND ai_job_id=? AND entry_kind='settle'")
      .get(job.tenant_id,job.ai_job_id),'AI_SETTLEMENT_MISMATCH')
    const record = JSON.parse(event('ai.result'))
    const approved = event('ai.approved')
    ensure(approved && JSON.parse(approved).task===record.task,'AI_TASK_MISMATCH')
    if (record.task==='ad_snapshot_extract') {
      ensure(record.candidate && approved,'MISSING_AD_EVIDENCE')
      continue
    }
    ensure(['video_story_analysis','policy_risk_review','campaign_review_v1'].includes(record.task),'INVALID_RESULT_TASK')
    const name = sha256(JSON.stringify([job.tenant_id,job.ai_job_id]))+'.result'
    const path = safePath(join(workRoot,name))
    const info = lstatSync(path)
    ensure(info.isFile() && info.size<=4*1024*1024,'INVALID_RESULT_FILE')
    const bytes = readFileSync(path)
    ensure(sha256(bytes)===record.digest,'RESULT_MISMATCH')
    const result = JSON.parse(bytes)
    ensure(result.model===job.model_version && result.model===record.model &&
      result.output && typeof result.output==='object' && Object.keys(result).length===2,'INVALID_RESULT')
    if (record.task==='video_story_analysis') validateAiDossierOutput(result.output,record.evidenceIds)
    else if (record.task==='campaign_review_v1') validateCampaignReviewOutput(result.output,record.evidenceIds)
    else {
      // Historic policy snapshots may have expired. Verify the stored shape and
      // text without evaluating against today's rules.
      const { risks,advice } = result.output
      ensure(Object.keys(result.output).length===2 && Array.isArray(risks) && Array.isArray(advice))
      for (const item of risks) {
        ensure(Object.keys(item).length===5 && ['transcript','manuscript'].includes(item.evidenceLocation)
          && ['high','medium','low'].includes(item.severity))
        safeInput(item.matchedText)
      }
      for (const item of advice) ensure(Object.keys(item).length===2)
      for (const item of [...risks,...advice]) {
        ensure(typeof item.ruleId==='string')
        safeInput(item.suggestion)
      }
    }
    if (destination) save(join(destination,name),bytes)
    files.push('work/'+name)
  }
  return files.sort()
}

export async function hashes(dir,names) {
  const sums = {}
  for (const name of [...names].sort()) {
    const hash = createHash('sha256')
    for await (const chunk of createReadStream(safePath(join(dir,name)))) hash.update(chunk)
    sums[name] = hash.digest('hex')
  }
  return sums
}
export const sumFile = sums => Object.keys(sums).sort().map(name => sums[name]+'  '+name+'\n').join('')

export async function verifySnapshot(dir) {
  const root = safePath(dir)
  const fixed = [databaseName,manifestName,assetsName]
  ensure(isDeepStrictEqual(readdirSync(root).sort(),[...fixed,'SHA256SUMS','work'].sort()),'INVENTORY_MISMATCH')
  const work = safePath(join(root,'work'))
  const results = readdirSync(work).map(name => {
    ensure(/^[a-f0-9]{64}\.result$/.test(name),'INVALID_FILE')
    return 'work/'+name
  }).sort()
  const sums = await hashes(root,[...fixed,...results])
  ensure(readFileSync(safePath(join(root,'SHA256SUMS')),'utf8')===sumFile(sums),'CHECKSUM_MISMATCH')
  const manifest = readJson(join(root,manifestName))
  delete sums[manifestName]
  ensure(manifest.format==='dsh-media-v1' && manifest.schemaVersion===LATEST_SCHEMA_VERSION && isDeepStrictEqual(sums,manifest.sha256)
    && manifest.resultCount===results.length,'MANIFEST_MISMATCH')
  return { manifest,results }
}
