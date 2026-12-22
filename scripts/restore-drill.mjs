import { LATEST_SCHEMA_VERSION } from '../server/db/migrate.mjs'
import { generateKeyPairSync,randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { constants,copyFileSync,lstatSync,mkdirSync,readdirSync,renameSync,unlinkSync } from 'node:fs'
import { dirname,join } from 'node:path'
import { parseArgs,isDeepStrictEqual } from 'node:util'
import { sha256 } from '../shared/contracts/office-identity-v1.mjs'
import { createMediaApiServer } from '../server/api.mjs'
import { loadConfig } from '../server/config.mjs'
import { openDatabase } from '../server/db/connection.mjs'
import { createMediaWorker } from '../worker/index.mjs'
import { main,cli,ensure,inside,safePath } from './ops-common.mjs'
import { databaseName,assetsName,inspectDatabase,verifyResults,verifySnapshot,hashes,readJson,save,json } from './snapshot.mjs'

export function reconcile(db) {
  const mismatch = db.prepare(`SELECT 1 FROM approvals a
    LEFT JOIN cut_versions c USING(tenant_id,video_id,cut_version_id)
    LEFT JOIN media_assets s ON s.tenant_id=a.tenant_id AND s.asset_id=a.source_asset_id
    LEFT JOIN media_assets p ON p.tenant_id=a.tenant_id AND p.asset_id=a.proxy_asset_id
    WHERE c.source_asset_id IS NOT a.source_asset_id OR c.proxy_asset_id IS NOT a.proxy_asset_id
      OR s.sha256 IS NOT a.source_sha256 OR p.sha256 IS NOT a.proxy_sha256
      OR s.asset_kind IS NOT 'source_video' OR p.asset_kind IS NOT 'proxy_720p' LIMIT 1`).get()
  ensure(!mismatch,'APPROVAL_MISMATCH')
  ensure(!db.prepare(`SELECT 1 FROM cut_versions c LEFT JOIN video_cards v USING(tenant_id,video_id)
    WHERE v.video_id IS NULL OR c.status='approved' AND NOT EXISTS
      (SELECT 1 FROM approvals a WHERE a.tenant_id=c.tenant_id AND a.cut_version_id=c.cut_version_id
        AND a.video_id=c.video_id AND a.decision='approved') LIMIT 1`).get(),'CUT_MISMATCH')
  return db.prepare(`SELECT 'ai_jobs' AS source,tenant_id,video_id,ai_job_id AS id,status FROM ai_jobs
    WHERE status IN ('SUBMIT_UNKNOWN','RECONCILIATION_REQUIRED','SUBMIT_INTENT_RECORDED','SUBMITTED','QUERYING')
    UNION ALL SELECT 'external_operations',tenant_id,video_id,operation_id,status FROM external_operations
    WHERE status IN ('CREATE_UNKNOWN','MANUAL_REVIEW','CREATE_DISPATCHED','CONTENT_SYNCING')
    UNION ALL SELECT 'dossier_bindings_v2',tenant_id,video_id,binding_id,status FROM dossier_bindings_v2
    WHERE status='partial' ORDER BY 1,2,3,4`).all()
}

// Healthy ephemeral identities ensure it is the marker alone preventing readiness.
// No real service credentials, remote clients or environment inheritance.
async function proveHold(db,stateDir,workRoot) {
  const identity = () => ({ drill:generateKeyPairSync('ed25519').publicKey })
  const config = { ...loadConfig({ MEDIA_ENV:'production',MEDIA_PORT:'0' }),stateDir,workRoot,
    authorityUrl:'https://example.invalid/verify',trustedExchangeKeys:identity(),trustedEventKeys:identity() }
  const apiAuthorityFile = join(stateDir,'drill-api.auth')
  const workerAuthorityFile = join(stateDir,'drill-worker.auth')
  const created = []
  let api,worker,attempted = false
  try {
    for (const file of [apiAuthorityFile,workerAuthorityFile]) {
      save(file,randomBytes(32).toString('hex'))
      created.push(file)
    }
    const reject = async () => { attempted=true; throw new Error('DRILL_EGRESS') }
    const deps = { db,authorityClient:{checkAuthorization:reject} }
    api = createMediaApiServer({ ...config,apiAuthorityFile },deps)
    worker = createMediaWorker({ ...config,workerAuthorityFile },{ ...deps,consumerEnabled:true,
      handlers:{ 'dossier.sync':reject,'media.process':reject } })
    api.start()
    await once(api,'listening')
    const status = worker.start()
    const response = await fetch('http://127.0.0.1:'+api.address().port+'/readyz',
      { redirect:'error',signal:AbortSignal.timeout(5000) })
    const body = await response.json()
    ensure(response.status===503 && body.mode==='database' && body.recoveryHold===true &&
      ['database','stateDir','verifier','authority','requiredCapabilities'].every(k => body.checks[k]===true)
      && status.recoveryHold && status.consumers===0 && !attempted,'HOLD_NOT_EFFECTIVE')
    return { readyz:response.status,recoveryHold:body.recoveryHold,worker:status,capabilities:body.capabilities }
  } finally {
    await worker?.stop()
    if (api?.listening) await new Promise(done => api.close(done))
    for (const file of created) unlinkSync(file)
  }
}

export async function restoreDrill({ snapshot,target }) {
  snapshot = safePath(snapshot)
  target = safePath(target)
  ensure(!inside(snapshot,target) && !inside(target,snapshot) && snapshot!==target &&
    !/^\/?(?:[a-z]:)?\/(?:var\/(?:lib|cache)|opt|etc|backup)\/dsh-media(?:-workbench)?(?:\/|$)/i.test(target.replaceAll('\\','/')),
    'UNSAFE_TARGET')
  if (lstatSync(target,{throwIfNoEntry:false})) ensure(readdirSync(target).length===0,'TARGET_NOT_EMPTY')
  const { manifest,results } = await verifySnapshot(snapshot)
  ensure(manifest.sourceDirectoryId!==sha256(target),'SOURCE_OVERLAP')
  for (let p=target; p!==dirname(p); p=dirname(p)) ensure(manifest.workId!==sha256(p),'SOURCE_OVERLAP')
  mkdirSync(target,{recursive:true,mode:0o700})
  const info = lstatSync(target)
  ensure(info.isDirectory() && (process.platform==='win32' ||
    info.uid===process.getuid() && (info.mode & 0o7777)===0o700),'UNSAFE_TARGET')
  const workRoot = join(target,'work')
  mkdirSync(workRoot,{mode:0o700})
  // A failed or interrupted restore is frozen even before the first byte is copied.
  const marker = join(target,'recovery-hold.json')
  const hold = { reason:'restored_pending_reconciliation',restoredAt:new Date().toISOString() }
  save(marker,json({ ...hold,incomplete:true }))
  for (const name of [databaseName,...results,assetsName])
    copyFileSync(join(snapshot,name),join(target,name),constants.COPYFILE_EXCL)
  ensure(isDeepStrictEqual(await hashes(target,[databaseName,...results,assetsName]),manifest.sha256),'COPY_MISMATCH')
  const db = openDatabase(join(target,databaseName),{create:false})
  try {
    const {counts,cos} = inspectDatabase(db)
    ensure(isDeepStrictEqual(counts,manifest.counts),'ROW_COUNT_MISMATCH')
    ensure(JSON.stringify(cos)===JSON.stringify(readJson(join(target,assetsName))),'ASSET_MISMATCH')
    ensure(isDeepStrictEqual(verifyResults(db,workRoot),results),'RESULT_INVENTORY_MISMATCH')
    const pending = reconcile(db)
    const proof = await proveHold(db,target,workRoot)
    const completed = join(target,'hold-complete.tmp')
    save(completed,json({ ...hold,pending }))
    renameSync(completed,marker)
    return { ok:true,schemaVersion:LATEST_SCHEMA_VERSION,counts,resultCount:results.length,pending,...proof }
  } finally { db.close() }
}

if (main(import.meta.url)) await cli(async () => {
  const {values} = parseArgs({ options:{ snapshot:{type:'string'},target:{type:'string'} } })
  const { pending,counts,...proof } = await restoreDrill(values)
  return { ...proof,assets:counts.media_assets,pendingCount:pending.length }
})
