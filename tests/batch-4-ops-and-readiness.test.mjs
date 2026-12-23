import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { readFileSync, writeFileSync, mkdirSync, unlinkSync, readdirSync, existsSync } from 'node:fs'
import { parseEnv } from 'node:util'
import { setup, listen } from './support/office.mjs'
import { workspace,mediaFixture,videos } from './support/media.mjs'
import { loadConfig } from '../server/config.mjs'
import { createMediaWorker } from '../worker/index.mjs'
import { openDatabase } from '../server/db/connection.mjs'
import { migrateDatabase } from '../server/db/migrate.mjs'
import { audit } from '../server/auth/session-service.mjs'
import { sha256 } from '../shared/contracts/office-identity-v1.mjs'
import { actor,approve,noon,seed,syncIncrement } from '../scripts/cohost-fixture.mjs'
import { createBackup } from '../scripts/backup.mjs'
import { restoreDrill } from '../scripts/restore-drill.mjs'
import { preflight,validateEnvironment,verifyReady } from '../scripts/preflight.mjs'
import { runHarness } from '../scripts/cohost-load-harness.mjs'
import { createLocalStorageAdapter } from '../server/storage/storage-contract.mjs'
import { hashes, json, sumFile } from '../scripts/snapshot.mjs'

const production = { MEDIA_ENV:'production', MEDIA_PORT:'0' }
function credentials(root) {
  const apiAuthorityFile = join(root,'api.auth')
  writeFileSync(apiAuthorityFile,randomBytes(32).toString('hex'),{ mode:0o600 })
  return { apiAuthorityFile, authorityUrl:'https://example.invalid/verify', stateDir:root }
}
test('production config is explicit and rejects malformed ops switches', () => {
  for (const bad of [{MEDIA_ENV:'prod'},{MEDIA_REQUIRED_CAPABILITIES:'ai,all'},{MEDIA_RECOVERY_HOLD:'1'}])
    assert.throws(() => loadConfig(bad))
  assert.equal(loadConfig({ MEDIA_ENV:'test' }).production,false)
  assert.deepEqual(loadConfig({ MEDIA_REQUIRED_CAPABILITIES:'ai, storage' }).requiredCapabilities,['ai','storage'])
  assert.equal(loadConfig({ MEDIA_RECOVERY_HOLD:'true' }).recoveryHold,true)
})
test('strict readiness fails closed without leaking configuration or data', async t => {
  const { db,config } = setup(t)
  const root = await workspace(t)
  const options = { ...loadConfig(production),...config,...credentials(root) }
  const probe = async (overrides,connection=db) => {
    const call = await listen(t,{ ...options,...overrides },{ db:connection })
    const { status,body } = await call('/readyz')
    assert.doesNotMatch(JSON.stringify(body),/example|auth\.file|\.auth|test-|secret|token|\/|\\/i)
    return { status,...body.checks }
  }
  assert.equal((await probe({},null)).status,503)
  for (const change of [{trustedExchangeKeys:{}},{trustedEventKeys:config.trustedExchangeKeys},
    {apiAuthorityFile:join(root,'missing')},{stateDir:undefined},{authorityUrl:null},
    {requiredCapabilities:['storage']},{capabilities:{storage:true}},{recoveryHold:true}])
    assert.equal((await probe(change)).status,503)
  assert.deepEqual(await probe({}),{ status:200,credentials:false,database:true,stateDir:true,verifier:true,authority:true,
    requiredCapabilities:true,webAssets:true,recoveryHold:false,queue:{ pendingOutboxJobs:0,pendingWorkerJobs:0,
      deadLetterJobs:0,unknownExternalOps:0,reconciliationAiJobs:0 } })
  writeFileSync(options.apiAuthorityFile,'invalid')
  assert.equal((await probe({})).authority,false)
  db.exec('DROP TABLE media_revocation_receipts')
  assert.equal((await probe({})).database,false)
})
test('hold marker is checked again at runtime and worker needs its own authority', async t => {
  const { db,config } = setup(t)
  const root = await workspace(t)
  const workRoot = join(root,'work')
  mkdirSync(workRoot)
  const options = { ...loadConfig(production),...config,...credentials(root),workRoot }
  const call = await listen(t,options,{ db })
  for (const dir of [root,workRoot]) {
    const marker = join(dir,'recovery-hold.json')
    writeFileSync(marker,'{}')
    assert.equal((await call('/readyz')).body.recoveryHold,true)
    for (const path of ['videos/TEST-1/dossier/sync','videos/TEST-1/cuts/test/ai-jobs','uploads/sessions'])
      assert.equal((await call('/media/api/v1/'+path,{method:'POST'})).status,503)
    const worker = createMediaWorker(options,{ db,consumerEnabled:true,handlers:{ test:async () => assert.fail() } })
    assert.equal(worker.start().recoveryHold,true)
    assert.equal(worker.status().consumers,0)
    await worker.stop()
    unlinkSync(marker)
    assert.equal((await call('/readyz')).status,200)
  }
  for (const deps of [{},{db}]) {
    const worker = createMediaWorker(options,{ ...deps,consumerEnabled:true })
    assert.equal(worker.start().consumers,0)
    assert.equal(worker.status().blocked,true)
    await worker.stop()
  }
})

test('production worker rechecks a live marker and rejects missing credentials before polling',async t => {
  const {db} = setup(t)
  const workRoot = await workspace(t)
  const workerAuthorityFile = join(workRoot,'worker.auth')
  writeFileSync(workerAuthorityFile,randomBytes(32).toString('base64url'),{mode:0o400})
  const config = {...loadConfig({...production,MEDIA_WORK_ROOT:workRoot,MEDIA_WORKER_AUTHORITY_FILE:workerAuthorityFile,
    MEDIA_AUTHORITY_URL:'https://example.invalid/verify'})}
  const deps = {db,consumerEnabled:true,handlers:{'dossier.sync':async () => assert.fail()}}
  const held = createMediaWorker({...config,recoveryHold:true},deps)
  assert.equal(held.start().consumers,0)
  assert.equal(held.status().recoveryHold,true)
  await held.stop()
  const worker = createMediaWorker(config,deps)
  try {
    assert.equal(worker.start().consumers,1)
    const marker = join(workRoot,'recovery-hold.json')
    writeFileSync(marker,'{}')
    assert.equal(worker.status().consumers,0)
    assert.equal(worker.status().blocked,true)
    unlinkSync(marker)
    assert.equal(worker.status().consumers,1)
    unlinkSync(workerAuthorityFile)
    assert.equal(worker.status().consumers,0)
    assert.equal(worker.status().recoveryHold,false)
  } finally { await worker.stop() }
})

function sample(db,workRoot) {
  seed(db)
  db.exec(`INSERT INTO cut_versions VALUES('test-load','test-cut','TEST-LOAD-1',1,'fine_cut','test-editor',
    NULL,NULL,'test-ops','uploaded',1,1,1)`)
  for (const kind of ['source_video','proxy_720p']) {
    db.prepare(`INSERT INTO media_assets(tenant_id,asset_id,video_id,cut_version_id,asset_kind,bucket,region,
      object_key,object_version_id,sha256,size_bytes,lifecycle_status,retention_locked,verified_at,created_at)
      VALUES('test-load',?,'TEST-LOAD-1','test-cut',?,'offline-1000000000','ap-guangzhou',?,'test-version',?,5,'verified',1,1,1)`)
      .run(kind,kind,'test/'+kind,sha256(kind))
  }
  db.exec(`UPDATE cut_versions SET status='approved',source_asset_id='source_video',proxy_asset_id='proxy_720p'`)
  db.prepare(`INSERT INTO approvals VALUES('test-load','test-approval','TEST-LOAD-1','test-cut',
    'source_video',?,'proxy_720p',?,'test-ops',NULL,1,1,'approved','test-key',1)`).run(sha256('source_video'),sha256('proxy_720p'))
  db.prepare(`INSERT INTO media_credentials VALUES('test-load','test-credential','shoot_handoff','test-handoff',
    'test-v','test-iv','test-ciphertext','test-tag',?,'test-ops',NULL,1)`).run(sha256('test-aad'))
  const id = 'test-settled',task = 'policy_risk_review'
  const ledger = approve(db,id,task)
  ledger.reserve(id)
  const requestId = ledger.intent(id).provider_job_id
  ledger.submitted(id)
  ledger.query(id)
  const model = 'deepseek-flash'
  const bytes = JSON.stringify({model,output:{risks:[],advice:[]}})
  const path = join(workRoot,sha256(JSON.stringify([actor.tenantId,id]))+'.result')
  writeFileSync(path,bytes,{flag:'wx'})
  ledger.settle(id,{confirmed:true,requestId,outcome:'SUCCEEDED',settledFen:5},() =>
    audit(db,actor,'ai.result',id,JSON.stringify({model,task,digest:sha256(bytes)}),noon))
  for (const unknown of ['test-unknown','test-reconcile']) {
    approve(db,unknown)
    ledger.reserve(unknown)
    ledger.intent(unknown)
    ledger.uncertain(unknown,unknown==='test-unknown')
  }
  syncIncrement(db,1)
  db.exec("UPDATE external_operations SET status='CREATE_UNKNOWN'; UPDATE dossier_bindings_v2 SET status='partial'")
  return path
}

test('online WAL snapshot, closed inventory, immutable results, restore and real hold proof',async t => {
  let db
  t.after(() => db?.close())
  const base = await workspace(t)
  const state = join(base,'state'),workRoot = join(base,'work'),root = join(base,'snapshots')
  mkdirSync(state)
  mkdirSync(workRoot)
  const source = join(state,'media.sqlite')
  db = openDatabase(source)
  migrateDatabase(db)
  const path = sample(db,workRoot)
  db.exec("INSERT INTO crew_display_labels VALUES('test-load','test-ops',1,'测试标签')")
  for (const name of ['worker.env','junk.result','test.mp4']) writeFileSync(join(workRoot,name),'test-excluded')
  const options = {source,root,workRoot,now:noon}
  for (const time of ['03:10','04:29','21:40','22:39']) {
    const now = Date.parse('2026-12-21T'+time+':00+08:00')
    await assert.rejects(createBackup({...options,now}),/PROTECTION_WINDOW/)
  }
  await assert.rejects(createBackup({...options,keepDays:0}))
  await assert.rejects(createBackup({...options,root:join(base,'dsh-sales')}))
  const { directory:snapshot } = await createBackup(options)
  await assert.rejects(createBackup(options),/SNAPSHOT_EXISTS/)
  const read = file => readFileSync(join(snapshot,file),'utf8')
  const cos = JSON.parse(read('cos-asset-manifest.json'))
  assert.equal(cos.summary.total,2)
  assert.equal(cos.assets.length,2)
  assert.doesNotMatch(JSON.stringify(cos),/credential|ciphertext|test-iv|test-tag|secret|token/i)
  assert.doesNotMatch(read('backup-manifest.json'),/test-ciphertext|test-excluded|test-tag/)
  assert.equal(readdirSync(join(snapshot,'work')).length,1)
  const target = join(base,'restored')
  const drill = () => restoreDrill({snapshot,target})
  const sums = read('SHA256SUMS')
  for (const file of sums.trim().split('\n').map(line => line.slice(66)).concat('SHA256SUMS')) {
    const full = join(snapshot,file)
    const original = readFileSync(full)
    writeFileSync(full,'test-corrupt')
    await assert.rejects(drill)
    writeFileSync(full,original)
  }
  const extra = join(snapshot,'unlisted')
  writeFileSync(extra,'test')
  await assert.rejects(drill)
  unlinkSync(extra)
  assert.equal(existsSync(target),false)
  await assert.rejects(restoreDrill({ snapshot,target:state }))
  await assert.rejects(restoreDrill({ snapshot,target:join(base,'dsh-sales') }))
  const report = await drill()
  assert.equal(report.schemaVersion,6)
  assert.equal(report.counts.crew_display_labels,1)
  assert.equal(JSON.parse(read('backup-manifest.json')).schemaVersion,6)
  assert.equal(report.readyz,503)
  assert.equal(report.worker.consumers,0)
  assert.equal(report.worker.recoveryHold,true)
  assert.deepEqual(report.capabilities,loadConfig({}).capabilities)
  assert.equal(report.counts.approvals,1)
  assert.equal(report.resultCount,1)
  const hold = JSON.parse(readFileSync(join(target,'recovery-hold.json')))
  assert.equal(hold.reason,'restored_pending_reconciliation')
  assert.deepEqual(hold.pending.map(i => i.status).sort(),['CREATE_UNKNOWN','RECONCILIATION_REQUIRED','SUBMIT_UNKNOWN','partial'])
  await assert.rejects(drill,/TARGET_NOT_EMPTY/)
  assert.equal((await createBackup({...options,now:noon+15*86400000})).removed,1)
  assert.equal(existsSync(snapshot),false)
  writeFileSync(path,'changed')
  await assert.rejects(createBackup({...options,now:noon+16*86400000}),/RESULT_MISMATCH/)
})

test('queue counters reflect real rows and production rejects missing protection records',async t => {
  const { db,config } = setup(t)
  const root = await workspace(t)
  sample(db,root)
  const storage = await createLocalStorageAdapter({root:join(root,'store')})
  const call = await listen(t,{...config,...credentials(root),production:true,requiredCapabilities:['storage'],
    capabilities:{storage:true}},{db,storage})
  db.prepare(`INSERT INTO outbox_jobs VALUES('test-load','test-ops',1,1,1,'test-out','TEST-LOAD-1',1,
    'dossier.sync','test-out',?,'pending',1)`).run(sha256('test'))
  for (const status of ['retry','pending','dead_letter'])
    db.prepare(`INSERT INTO worker_jobs(tenant_id,worker_job_id,video_id,person_id,employment_epoch,grant_version,
      authz_version,video_version,idempotency_key,action,project_id,business_line,account_id,input_snapshot_json,
      input_sha256,status,disk_reserved_bytes,attempt_count,max_attempts,dead_lettered_at,created_at,updated_at)
      VALUES('test-load',?,'TEST-LOAD-1','test-ops',1,1,1,1,?,'dossier.sync','test-project','test-line',
      'test-account','{}',?,?,0,0,3,?,1,1)`).run(status,status,sha256('{}'),status,status==='dead_letter'?1:null)
  const {status,body} = await call('/readyz')
  assert.equal(status,200)
  assert.deepEqual(body.checks.queue,{pendingOutboxJobs:1,pendingWorkerJobs:2,deadLetterJobs:1,
    unknownExternalOps:1,reconciliationAiJobs:2})
  assert.doesNotMatch(JSON.stringify(body),/test-|offline-|test-ciphertext/i)
  db.exec("DELETE FROM protected_feishu_resources WHERE resource_id='DZ-261211-01'")
  assert.equal((await call('/readyz')).status,503)
})

test('restore checks the database even with a rehashed manifest and leaves failed copies frozen',async t => {
  const base = await workspace(t)
  const workRoot = join(base,'work'),source = join(base,'online.sqlite')
  mkdirSync(workRoot)
  const db = openDatabase(source)
  let snapshot
  try {
    migrateDatabase(db)
    sample(db,workRoot)
    const window = Date.parse('2026-12-21T21:50:00+08:00')
    snapshot = (await createBackup({source,workRoot,root:join(base,'backups'),now:window,forceWindow:true})).directory
  } finally { db.close() }
  const target = join(base,'restore')
  const result = join(snapshot,'work',readdirSync(join(snapshot,'work'))[0])
  const bytes = readFileSync(result)
  unlinkSync(result)
  await assert.rejects(restoreDrill({snapshot,target}))
  assert.equal(existsSync(target),false)
  writeFileSync(result,bytes)
  const file = join(snapshot,'cos-asset-manifest.json')
  const cos = JSON.parse(readFileSync(file))
  cos.assets[0].sha256 = sha256('test-drift')
  writeFileSync(file,json(cos))
  const manifestPath = join(snapshot,'backup-manifest.json')
  const manifest = JSON.parse(readFileSync(manifestPath))
  const names = Object.keys(manifest.sha256)
  manifest.sha256 = await hashes(snapshot,names)
  writeFileSync(manifestPath,json(manifest))
  writeFileSync(join(snapshot,'SHA256SUMS'),sumFile(await hashes(snapshot,[...names,'backup-manifest.json'])))
  await assert.rejects(restoreDrill({snapshot,target}),/ASSET_MISMATCH/)
  assert.equal(JSON.parse(readFileSync(join(target,'recovery-hold.json'))).incomplete,true)
})

const linuxFile = file => readFileSync(new URL('../deploy/linux/'+file,import.meta.url),'utf8')
const template = role => parseEnv(linuxFile('config/'+role+'.env.example'))

test('service limits, mandatory split environments, blocked paths and backup clock',() => {
  const slice = linuxFile('dsh-media.slice')
  for (const line of ['CPUQuota=150%','MemoryHigh=2G','MemoryMax=3G','IOWeight=20','TasksMax=256'])
    assert.ok(slice.split(/\r?\n/).includes(line))
  for (const [role,tasks] of [['api',64],['worker',128],['backup',32]]) {
    const unit = linuxFile('dsh-media-'+role+'.service')
    assert.doesNotMatch(unit,/EnvironmentFile=-/)
    for (const line of ['User=dsh-media','Slice=dsh-media.slice','TasksMax='+tasks,'UMask=0077','Nice=15',
      'EnvironmentFile=/etc/dsh-media/'+role+'.env','ProtectKernelTunables=true','ProtectKernelModules=true',
      'ProtectControlGroups=true','RestrictNamespaces=true','LockPersonality=true',
      'InaccessiblePaths=-/etc/dsh-sales -/var/lib/dsh-sales -/backup/dsh-sales',
      ...role==='backup' ? ['IOSchedulingClass=idle','PrivateNetwork=true',
        'ReadOnlyPaths=/var/cache/dsh-media/work','ReadWritePaths=/var/lib/dsh-media /backup/dsh-media'] :
        ['Environment=TMPDIR=/var/cache/dsh-media/tmp','RuntimeDirectory=dsh-media','RuntimeDirectoryMode=0700',
          'CacheDirectory=dsh-media/tmp','CacheDirectory=dsh-media/work']])
      assert.ok(unit.split(/\r?\n/).includes(line),line)
    const env = template(role)
    if (role!=='backup') {
      assert.equal(env.MEDIA_ENV,'production')
      for (const name of ['AI','ASR','STORAGE','FEISHU']) assert.equal(env['MEDIA_'+name+'_ENABLED'],'false')
      assert.doesNotMatch(Object.keys(env).join(' '),role==='api' ? /WORKER|BACKUP/ : /API_AUTHORITY|BACKUP/)
    } else assert.deepEqual(Object.keys(env).sort(),['SOURCE','WORK_ROOT','ROOT','KEEP_DAYS','REQUIRE_MOUNT'].map(k => 'MEDIA_BACKUP_'+k).sort())
  }
  const timer = linuxFile('dsh-media-backup.timer')
  for (const line of ['Requires=dsh-media.slice','Unit=dsh-media-backup.service','OnCalendar=*-*-* 04:45:00',
    'RandomizedDelaySec=10min','Persistent=true']) assert.ok(timer.split(/\r?\n/).includes(line))
  assert.equal(timer.match(/^OnCalendar=/gm).length,1)
})

test('offline Linux preflight validates role boundaries, unreadable sales directories and permissions',async t => {
  const {gateway,event} = setup(t)
  const trust = k => JSON.stringify({ test:k.publicKey.export({type:'spki',format:'pem'}) })
  const api = { ...template('api'),MEDIA_OFFICE_ORIGIN:'https://example.invalid',
    MEDIA_AUTHORITY_URL:'https://example.invalid/verify',MEDIA_TRUSTED_EXCHANGE_KEYS_JSON:trust(gateway),
    MEDIA_TRUSTED_EVENT_KEYS_JSON:trust(event) }
  const worker = {...template('worker'),MEDIA_AUTHORITY_URL:api.MEDIA_AUTHORITY_URL}
  const backup = template('backup')
  const probes = {account:'dsh-media',command:() => 'Noto Sans CJK',permissions:() => true,
    accessible:() => false,authority:() => true,mount:() => true,request:() => assert.fail('unexpected network')}
  for (const [role,env] of [['api',api],['worker',worker],['backup',backup],['host',{}]]) {
    const check = override => preflight({role,env,linux:true,probes:{...probes,...override}})
    assert.equal((await check()).ok,true)
    for (const path of ['/etc/dsh-sales','/var/lib/dsh-sales','/backup/dsh-sales'])
      assert.equal((await check({accessible:p => p===path})).ok,false)
    if (role!=='host') assert.equal((await check({permissions:() => false})).ok,false)
  }
  for (const bad of [{ MEDIA_WORKER_AUTHORITY_FILE:'' },{MEDIA_ENV:'test'},{MEDIA_HOST:'0.0.0.0'},
    {MEDIA_STORAGE_ENDPOINT:'https://cos-internal.example.invalid'},{MEDIA_BACKUP_ROOT:'test'},
    {MEDIA_REQUIRED_CAPABILITIES:'ai'}]) assert.throws(() => validateEnvironment('api',{...api,...bad}))
  assert.throws(() => validateEnvironment('worker',{...worker,MEDIA_API_AUTHORITY_FILE:'test'}))
  for (const key of ['MEDIA_AI_API_KEY','TOKEN','MEDIA_BACKUP_SECRET','OTHER_KEY'])
    assert.throws(() => validateEnvironment('backup',{...backup,[key]:'test-only'}))
  assert.equal((await preflight({role:'api',env:api,linux:true,liveCos:true,probes})).ok,false)
})

test('readyz preflight requires a complete production response and never follows public URLs',async t => {
  const {db,config} = setup(t)
  const call = await listen(t,{...config,...credentials(await workspace(t)),production:true},{db})
  const {body} = await call('/readyz')
  const url = 'http://127.0.0.1:3460/readyz'
  const request = changes => async () => Response.json({...body,...changes})
  assert.equal(await verifyReady(url,request({})),true)
  await assert.rejects(verifyReady(url,request({}),true))
  for (const change of [{mode:'skeleton'},{status:'unavailable'},{recoveryHold:true},{checks:{}}])
    await assert.rejects(verifyReady(url,request(change)))
  await assert.rejects(verifyReady('https://example.invalid/readyz',request({})))
})

test('loopback mixed load measures latency, real proxies, online backup and concurrent guards',async t => {
  const report = await runHarness({scratch:await workspace(t),durationMs:700})
  assert.equal(report.environment,'local-loopback-simulation')
  for (const stage of [report.baseline,report.mixed]) {
    assert.ok(stage.reads>0 && stage.writes>0 && stage.rssBytes>0 && stage.p50>0 && stage.p99>=stage.p95)
    assert.equal(stage.errorRate,0)
  }
  assert.ok(report.work.parts>=2 && report.work.asrQueries>0 && report.work.feishuRevisions>1)
  assert.ok(report.work.completedUploads>0)
  assert.equal(report.work.parts,2*report.work.completedUploads)
  assert.equal(report.work.backups,1)
  assert.ok(report.work.proxies.length && report.work.proxies.every(p => p.height===720 && p.codec==='h264' && p.bytes>0))
  assert.ok(report.windows.length===8 && report.windows.every(w => w.pass))
  assert.equal(report.retries.blocked,24)
  assert.equal(report.retries.reservations,1)
  assert.equal(report.retries.settlements,1)
  for (const key of ['errors','duplicateBilling','benchmarkWrites'])
    assert.deepEqual(report.thresholds[key],{value:0,max:0,pass:true})
  for (const [metric,cap] of [['p95',10],['p99',20]]) {
    const value = (report.mixed[metric]/report.baseline[metric]-1)*100
    assert.deepEqual(report.thresholds['sales'+metric.toUpperCase()+'DeltaPct'],{value,max:cap,pass:value<=cap})
  }
  assert.equal(report.ok,Object.values(report.thresholds).every(t => t.pass))
})

test('API 专用密钥加载、历史只读轮换、文件损坏关停与探针脱敏',async t=>{
  const {db,config,gateway,event} = setup(t)
  const root = await workspace(t)
  const {apiAuthorityFile} = credentials(root)
  const current = join(root,'current.bin'),previous = join(root,'previous.bin')
  const key = randomBytes(32),old = randomBytes(32)
  writeFileSync(current,key,{mode:0o600})
  writeFileSync(previous,old,{mode:0o400})
  const trust = k=>JSON.stringify({test:k.publicKey.export({type:'spki',format:'pem'})})
  const env = {...template('api'),MEDIA_PORT:'0',MEDIA_OFFICE_ORIGIN:config.officeOrigin,
    MEDIA_TRUSTED_EXCHANGE_KEYS_JSON:trust(gateway),MEDIA_TRUSTED_EVENT_KEYS_JSON:trust(event),
    MEDIA_STATE_DIR:root,MEDIA_API_AUTHORITY_FILE:apiAuthorityFile,MEDIA_API_CREDENTIALS_ENABLED:'true',
    MEDIA_API_CREDENTIAL_KEY_FILE:current,MEDIA_API_CREDENTIAL_KEY_VERSION:'v2',
    MEDIA_API_CREDENTIAL_HISTORY_JSON:JSON.stringify([{version:'v1',file:previous}])}
  const probes = {command:()=>true,permissions:()=>true}
  const check = env=>preflight({role:'api',env,linux:false,probes})
  const settings = loadConfig(env)
  assert.ok(!JSON.stringify(settings).includes('current.bin'))
  const loaded = settings.readCredentialKeys()
  assert.equal(loaded.credentialKeyVersion,'v2')
  assert.deepEqual(loaded.credentialKeys,new Map([['v2',key],['v1',old]]))
  assert.ok((await check(env)).checks.credentials)
  const call = await listen(t,settings,{db})
  assert.equal((await call('/readyz')).body.checks.credentials,true)
  for (const change of [{MEDIA_API_CREDENTIAL_KEY_FILE:apiAuthorityFile},{MEDIA_API_CREDENTIAL_KEY_VERSION:'v1'},
    {MEDIA_API_CREDENTIAL_KEY_VERSION:''},{MEDIA_API_CREDENTIAL_KEY_FILE:''},{MEDIA_API_CREDENTIAL_HISTORY_JSON:'bad'},
    {MEDIA_API_CREDENTIAL_KEY_FILE:previous}]) assert.equal((await check({...env,...change})).ok,false)
  assert.throws(()=>loadConfig({...env,MEDIA_API_AUTHORITY_FILE:'',MEDIA_WORKER_AUTHORITY_FILE:apiAuthorityFile}))
  writeFileSync(current,randomBytes(31))
  const ready = await call('/readyz')
  assert.equal(ready.status,503)
  assert.equal(ready.body.checks.credentials,false)
  const result = await check(env)
  assert.equal(result.ok,false)
  assert.doesNotMatch(JSON.stringify([result,ready]),/current\.bin|previous\.bin|v2|generated/)
})

test('生产 API 路径使用文件密钥轮换，旧钥只读，生产禁止测试域',async t=>{
  const {db,config,root,authorityClient,tokens} = await mediaFixture(t)
  const options = {...production,MEDIA_API_CREDENTIALS_ENABLED:'true',MEDIA_API_CREDENTIAL_KEY_VERSION:'v1',
    MEDIA_API_CREDENTIAL_KEY_FILE:join(root,'first.bin')}
  const second = join(root,'second.bin')
  for (const key of [options.MEDIA_API_CREDENTIAL_KEY_FILE,second]) writeFileSync(key,randomBytes(32),{mode:0o400})
  async function client(extra) {
    const settings=loadConfig({...options,...extra})
    const call=await listen(t,settings,{db,authorityClient,offline:true,videoPrefix:'TEST-',...config})
    return async (person,suffix,data,status=200)=>{
      const authorization=tokens[person]
      const response = await call('/media/api/v1'+videos+'/handoffs'+suffix,{method:'POST',headers:{
        authorization,origin:config.officeOrigin,'content-type':'application/json','x-csrf-token':sha256(authorization),
        'idempotency-key':randomBytes(16).toString('hex')},body:JSON.stringify(data)})
      assert.equal(response.status,status)
      return response.body
    }
  }
  options.MEDIA_OFFICE_ORIGIN=config.officeOrigin
  const first=await client({})
  await first('shoot','',{rawVersion:1,shareText:'https://example.invalid/test'},400)
  const data={shareText:'https://pan.baidu.com/s/TEST-vault?pwd=Zk32'}
  const handoff=await first('shoot','',{rawVersion:1,...data})
  const path='/'+handoff.handoffId
  await first('edit',path+'/accept',{rawVersion:2})
  const next={MEDIA_API_CREDENTIAL_KEY_VERSION:'v2',MEDIA_API_CREDENTIAL_KEY_FILE:second}
  await (await client(next))('edit',path+'/access',{rawVersion:2},503)
  const rotated=await client({...next,MEDIA_API_CREDENTIAL_HISTORY_JSON:JSON.stringify([{version:'v1',file:options.MEDIA_API_CREDENTIAL_KEY_FILE}])})
  assert.equal((await rotated('edit',path+'/access',{rawVersion:2})).passcode,'Zk32')
  await rotated('shoot','',{rawVersion:2,...data})
  assert.deepEqual(db.prepare('SELECT key_version FROM media_credentials ORDER BY rowid').all().map(r=>r.key_version),['v1','v2'])
  await rotated('edit',path+'/access',{rawVersion:2},409)
})
