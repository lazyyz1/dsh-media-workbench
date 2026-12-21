import { compare } from './cohost-probe.mjs'
import { execFile } from 'node:child_process'
import { parseArgs,promisify } from 'node:util'
import { setTimeout as sleep } from 'node:timers/promises'
import { mkdirSync,mkdtempSync,rmSync } from 'node:fs'
import { join,resolve } from 'node:path'
import { openDatabase } from '../server/db/connection.mjs'
import { migrateDatabase } from '../server/db/migrate.mjs'
import { createLocalStorageAdapter } from '../server/storage/storage-contract.mjs'
import { transcodeProxy720p } from '../worker/ffmpeg-pipeline.mjs'
import { inProtectionWindow } from '../worker/scheduler.mjs'
import { createBackup } from './backup.mjs'
import { approve,noon,seed,syncIncrement,uploadFixture } from './cohost-fixture.mjs'
import { contention } from './cohost-contention.mjs'
import { main,cli,ensure,safePath } from './ops-common.mjs'

async function transcode(dir,index) {
  const input = join(dir,'source-'+index+'.mp4')
  await promisify(execFile)('ffmpeg',['-v','error','-nostdin','-n','-f','lavfi','-i',
    'testsrc2=size=640x360:rate=24','-f','lavfi','-i','sine=frequency=440','-t','1','-threads','2',
    '-c:v','libx264','-pix_fmt','yuv420p','-c:a','aac',input],{timeout:30000,windowsHide:true,
    env:{PATH:process.env.PATH,SystemRoot:process.env.SystemRoot,TMPDIR:dir,TEMP:dir,TMP:dir}})
  const info = await transcodeProxy720p(input,join(dir,'proxy-'+index+'.mp4'),{threads:2,workDir:dir,timeoutMs:30000})
  return { height:info.height,codec:info.videoCodec,bytes:info.sizeBytes }
}

async function guards(options) {
  const windows = []
  for (const [time,expected] of [['03:09',false],['03:10',true],['04:29',true],['04:30',false],
    ['21:39',false],['21:40',true],['22:39',true],['22:40',false]]) {
    const now = Date.parse('2026-12-21T'+time+':00+08:00')
    const heavy = ['media.process','media.transcode','media.keyframes','media.backup']
    const lightAllowed = !inProtectionWindow('asr.query',now)
    let backupRejected = false
    if (expected) {
      try { await createBackup({...options,now}) }
      catch (error) { if (error.message!=='PROTECTION_WINDOW') throw error; backupRejected=true }
    }
    windows.push({time,expected,lightAllowed,backupRejected,pass:lightAllowed && backupRejected===expected &&
      heavy.every(action => inProtectionWindow(action,now,0)===expected)})
  }
  return windows
}

export async function runHarness({ salesProbeUrl,durationMs=1200,concurrency=4,maxHeavy=1,
  scratch=resolve('generated') }={}) {
  const target = salesProbeUrl!==undefined
  if (target) {
    // Only an explicitly provisioned loopback probe may accept synthetic writes.
    ensure(/^http:\/\/127\.0\.0\.1:\d{1,5}\/[a-z0-9/_-]+$/i.test(salesProbeUrl))
    ensure(!inProtectionWindow('media.transcode',Date.now(),durationMs*2+120000),'PROTECTION_WINDOW')
  }
  ensure(Number.isInteger(maxHeavy) && maxHeavy>=1 && maxHeavy<=2 && Number.isInteger(concurrency)
    && concurrency>=2 && concurrency<=32 && Number.isInteger(durationMs) && durationMs>=250 && durationMs<=300000)
  scratch = safePath(scratch)
  mkdirSync(scratch,{recursive:true,mode:0o700})
  const dir = mkdtempSync(join(scratch,'cohost-'))
  const source = join(dir,'test.sqlite'),workRoot = join(dir,'work')
  const options = {source,workRoot,root:join(dir,'snapshots')}
  let db,media
  try {
    mkdirSync(workRoot)
    db = openDatabase(source)
    migrateDatabase(db)
    seed(db)
    const asr = approve(db,'test-asr')
    asr.reserve('test-asr')
    const requestId = asr.intent('test-asr').provider_job_id
    asr.uncertain('test-asr',true)
    approve(db,'test-contention')
    const store = await createLocalStorageAdapter({root:join(dir,'objects')})
    media = await uploadFixture(db,store)
    const work = { asrQueries:0,feishuRevisions:0,backups:0,proxies:[] }
    async function load() {
      const until = performance.now()+durationMs
      async function light() {
        do {
          ensure(asr.query('test-asr').provider_job_id===requestId)
          work.asrQueries++
          work.feishuRevisions = syncIncrement(db,work.feishuRevisions+1)
          await sleep(80)
        } while (performance.now()<until)
      }
      async function uploads() {
        do {
          await media.upload()
          await sleep(Math.min(Math.max(250,durationMs/30),Math.max(0,until-performance.now())))
        } while (performance.now()<until)
      }
      async function proxies(index) {
        do {
          work.proxies.push(await transcode(workRoot,index))
          index+=maxHeavy
        } while (performance.now()<until)
      }
      const jobs = [uploads(),light(),...Array.from({length:maxHeavy},(_,i) => proxies(i)),
        createBackup({...options,now:target ? Date.now() : noon}).then(() => work.backups++)]
      const results = await Promise.allSettled(jobs)
      for (const result of results) if (result.status==='rejected') throw result.reason
    }
    const {baseline,mixed} = await compare(salesProbeUrl,concurrency,durationMs,load)
    Object.assign(work,db.prepare(`SELECT count(*) completedUploads,
      sum(json_array_length(uploaded_parts_json)) parts FROM upload_sessions WHERE status='completed'`).get())
    ensure(work.completedUploads>0 && work.parts===work.completedUploads*2)
    const windows = await guards(options)
    const retries = await contention(db,source)
    const delta = key => baseline[key]>0 && mixed[key]>0 ? (mixed[key]/baseline[key]-1)*100 : null
    const limit = (value,max) => ({ value,max,pass:Number.isFinite(value) && value<=max })
    const thresholds = { salesP95DeltaPct:limit(delta('p95'),10),salesP99DeltaPct:limit(delta('p99'),20),
      errors:limit(baseline.errors+mixed.errors,0),duplicateBilling:limit(retries.duplicateBilling,0),
      benchmarkWrites:limit(retries.benchmarkWrites,0) }
    const ok = Object.values(thresholds).every(v => v.pass) && windows.every(v => v.pass)
      && retries.blocked===retries.expectedBlocks && [mixed,baseline].every(p => p.reads && p.writes)
    return { ok,environment:target?'cohost-target':'local-loopback-simulation',
      rssSource:target?'probe-response':'shared-process',latencyUnit:'ms',maxHeavy,concurrency,
      baseline,mixed,work,windows,retries,thresholds }
  } finally {
    await media?.close()
    db?.close()
    rmSync(dir,{recursive:true,force:true,maxRetries:3})
  }
}

if (main(import.meta.url)) await cli(() => {
  const {values:v} = parseArgs({options:{'sales-probe-url':{type:'string'},'duration-ms':{type:'string',default:'1200'},
    'max-heavy':{type:'string',default:'1'},concurrency:{type:'string',default:'4'},scratch:{type:'string'}}})
  return runHarness({ salesProbeUrl:v['sales-probe-url'],durationMs:Number(v['duration-ms']),
    maxHeavy:Number(v['max-heavy']),concurrency:Number(v.concurrency),scratch:v.scratch })
})
