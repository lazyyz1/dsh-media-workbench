import test from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { randomUUID } from 'node:crypto'
import { listen } from './support/office.mjs'
import { mediaFixture,noon,videos } from './support/media.mjs'
import { mockClient,isolation,rasterizer } from './support/feishu.mjs'
import { sha256 } from '../shared/contracts/office-identity-v1.mjs'
import { createMediaWorker } from '../worker/index.mjs'
import { tables } from '../server/feishu/kb-targets.mjs'
import { refreshRules } from '../server/feishu/kb-rules-reader.mjs'
import { budgetMonth } from '../server/ai/cost-ledger.mjs'

const path = videos+'/dossier/sync'
const api = '/media/api/v1'
const enableFunds = db => db.exec("UPDATE media_account_grants SET can_view_funds=1 WHERE person_id='review'")

test('档案执行默认关闭，原 202 回执不授权模型或写档，缺配置时禁用',async t=>{
  const {db,config,authorityClient,request,cut} = await mediaFixture(t)
  enableFunds(db)
  assert.equal((await request('/me',undefined,200,'review')).dossierSyncEnabled,false)
  assert.equal(Object.hasOwn(await request('/me'),'dossierSyncEnabled'),false)
  const body = {version:cut.videoVersion}
  const receipt = await request(path,body,202,'review','test-sync')
  assert.equal(receipt.status,'pending')
  assert.deepEqual(await request(path,body,202,'review','test-sync'),receipt)
  for (const table of ['ai_jobs','worker_jobs','ai_cost_ledger'])
    assert.equal(db.prepare('SELECT count(*) n FROM '+table).get().n,0)
  assert.equal(db.prepare("SELECT count(*) n FROM media_audit_events WHERE action='dossier.dispatch'").get().n,0)
  assert.throws(()=>createMediaWorker(config,{db,authorityClient,consumerEnabled:true,dossier:{}}),
    /DOSSIER_CONFIGURATION_REQUIRED/)
})

function adapters(env) {
  const schemas = {}
  for (const [id,types] of Object.entries({'03':[1,5,1,1,1,1,1,2,1,15,15,15,1,1,1],
    '06':[1,5,1,1,1,1,1,2,2,2,2,2,2,2,15,1]}))
    schemas[id] = tables[id].fields.map((field_name,i)=>({field_name,type:types[i]}))
  const rows = []
  const client = Object.assign(mockClient(),{
    async listFields(t) { return structuredClone(schemas[t.targetId]) },
    async listRecords() { return structuredClone(rows) },
    async createRecord(t,fields) {
      assert.equal(t.targetId,'03')
      const row = {record_id:'test-row-03',fields}
      rows.push(row)
      return row
    },
    async updateRecord(t,id,fields) {
      const row = rows.find(r=>r.record_id===id)
      Object.assign(row.fields,fields)
      return row
    },
  })
  const control = {calls:0,allow:true,checks:0}
  const ai = {enabled:true,model:'deepseek-flash',async complete({data,images}) {
    control.calls++
    const evidence_id = data.evidence_id
    return {model:this.model,output:images.length ? {schema:'xsj.video-analysis.v2',
      verdict:{text:'开场可能吸引注意',evidence_id},
      hypotheses:[{text:'近景可能更清晰',evidence_id}],
      recommendations:[{role:'editor',action:'剪短开场',evidence_id}]} : {risks:[],advice:[]}}
  }}
  const dossier = {storage:env.storage,workRoot:env.root,ai,client,schemas,isolation,rasterizer,
    approvedOrigins:['https://example.invalid'],
    assertAcl:()=>{ control.checks++; return control.allow },
    readCharge:({requestId})=>({confirmed:true,outcome:'SUCCEEDED',settledFen:4,requestId})}
  return {dossier,control,rows,client}
}

async function until(db,condition) {
  const end = Date.now()+30000
  while (!condition()) {
    if (Date.now()>=end) assert.fail(JSON.stringify(db.prepare(`SELECT action,status FROM media_audit_events
      WHERE action LIKE 'pipeline.%' OR action='worker.state' ORDER BY rowid DESC LIMIT 10`).all()))
    await wait(20)
  }
}

async function prepare(env) {
  const {db,request,root,cut:{cutVersionId}} = env
  const file = join(root,'demo.mp4')
  await promisify(execFile)('ffmpeg',['-nostdin','-v','error','-n','-f','lavfi','-i','testsrc2=size=180x320:rate=24:duration=2',
    '-f','lavfi','-i','sine=frequency=440:sample_rate=44100:duration=2','-threads','2','-c:v','libx264','-c:a','aac',file],
  {windowsHide:true,timeout:30000})
  const session = await env.uploaded(await readFile(file))
  await env.finish(session)
  await until(db,()=>db.prepare("SELECT 1 FROM worker_jobs WHERE action='media.process' AND status='succeeded'").get())
  assert.equal(db.prepare("SELECT count(*) n FROM media_assets WHERE asset_kind='keyframe'").get().n,4)
  const {sourceAssetId,proxyAssetId} = await request('/uploads/sessions/'+session)
  const cut = await request(videos+'/cuts',{stage:'fine_cut',cutVersionId,version:1,
    sourceAssetId,proxyAssetId,designatedReviewerId:'review'})
  const target = videos+'/cuts/'+cutVersionId
  const submitted = await request(target+'/transcript',{format:'.srt',version:cut.version,
    content:'1\n00:00:00,000 --> 00:00:01,900\n先演示关键动作'})
  const month = budgetMonth()
  await request('/projects/project/ai-budget',{budgetMonth:month,budgetFen:100,version:0,
    businessLine:'line',accountId:'account'},200,'review')
  const schema = tables.banned_words.fields.map(field_name=>({field_name,type:1}))
  const fields = Object.fromEntries(tables.banned_words.fields.map(name=>[name,'人工核对']))
  fields['生效状态'] = '启用'
  const active = await refreshRules({db,tenantId:'test-a',ruleKind:'banned_words',schema,
    ttlMs:600000,review:()=>true,assertAuthorized:()=>true,
    client:{listFields:()=>schema,listRecords:()=>[{record_id:'test-risk',fields}]}})
  assert.equal(active.status,'ACTIVE')
  return {version:submitted.videoVersion,approve:()=>request(target+'/ai-jobs',{
    videoVersion:submitted.videoVersion,cutVersion:submitted.version,budgetMonth:month,
    tasks:['policy_risk_review','video_story_analysis'].map(task=>({task,estimatedFen:5,approvedLimitFen:8})),
  },200,'review')}
}

test('独立审批与档案派发缺一不可，审计关联、四帧写档与已结算复用均在离线替身验证',async t=>{
  const env = await mediaFixture(t)
  const {db,config,authorityClient,tokens} = env
  enableFunds(db)
  const {dossier,control,rows,client} = adapters(env)
  let media = true
  const worker = createMediaWorker({...config,capabilities:{ai:true,feishu:true}},
    {...env.worker,dossier,clock:()=>media ? noon : Date.now(),consumerEnabled:true,pollMs:20})
  const call = await listen(t,config,{db,authorityClient,dossierAvailable:worker.dossierAvailable})
  const authorization = tokens.review
  const enabled = async ()=>(await call(api+'/me',{headers:{authorization}})).body.dossierSyncEnabled
  const post = async (version,key=randomUUID(),code=202)=>{
    const response = await call(api+path,{method:'POST',body:JSON.stringify({version}),
      headers:{authorization,origin:config.officeOrigin,'x-csrf-token':sha256(authorization),'idempotency-key':key}})
    assert.equal(response.status,code,JSON.stringify(response.body))
    return response.body
  }
  const state = id=>db.prepare('SELECT status FROM outbox_jobs WHERE job_id=?').get(id).status
  const count = ()=>db.prepare("SELECT count(*) n FROM worker_jobs WHERE action='dossier.sync'").get().n
  assert.equal(await enabled(),false)
  worker.start()
  try {
    assert.equal(await enabled(),true)
    const {version,approve} = await prepare(env)
    media = false
    assert.equal((await post(version)).status,'approval_required')
    assert.equal(count(),0)
    await approve()
    await wait(100)
    assert.equal(control.calls,0)
    assert.equal(db.prepare("SELECT status FROM worker_jobs WHERE action='dossier.sync'").get().status,'pending')
    const key = randomUUID()
    const first = await post(version,key)
    assert.equal(first.status,'pending')
    const alias = await post(version)
    assert.equal(count(),1)
    assert.equal((await post(version+1,key,409)).error,'IDEMPOTENCY_CONFLICT')
    await until(db,()=>state(first.jobId)==='succeeded')
    assert.equal(state(alias.jobId),'succeeded')
    assert.deepEqual(await post(version,key),{jobId:first.jobId,status:'succeeded'})
    assert.equal(control.calls,2)
    assert.equal(rows.length,1)
    assert.equal(client.nodes.length,1)
    assert.ok(control.checks>1)
    const second = await post(version)
    await until(db,()=>state(second.jobId)==='succeeded')
    assert.equal(count(),2)
    assert.equal(control.calls,2)
    assert.equal(db.prepare('SELECT count(*) n FROM ai_jobs').get().n,2)
    assert.equal(db.prepare('SELECT settled_fen FROM project_budgets').get().settled_fen,8)
    assert.equal(client.nodes.length,1)
    const getOptions=who=>call(api+videos+'/archive-options',{headers:{authorization:tokens[who]}})
    const current=await getOptions('review')
    assert.equal(current.status,200)
    assert.equal(current.body.reusable,true,'absence of optional pacing rules does not trigger another charge')
    assert.equal((await getOptions('edit')).status,403)
    const syncDetail=async who=>(await env.request('/workbench'+videos+'/detail',undefined,200,who)).sync
    assert.deepEqual((await syncDetail('review')).coverage,{reports:0,included:0,sales:0,includedSales:0})
    const imported=await env.request('/imports/ad-candidates',{sourceKind:'manual_verified',rows:[{
      platform:'douyin',accountId:'account',planId:'TEST-LATE',businessDate:'2026-12-21',
      videoId:videos.split('/').at(-1),attributionLevel:'exact_video',windowKind:'daily',windowStart:1000,windowEnd:2000,totalPlays:12
    }]},200,'review')
    await env.request('/imports/ad-candidates/'+imported.snapshots[0].snapshotId+'/confirm',{},200,'review')
    assert.deepEqual((await syncDetail('review')).coverage,{reports:1,included:0,sales:0,includedSales:0})
    assert.equal(Object.hasOwn(await syncDetail('edit'),'coverage'),false)
    assert.equal(Object.hasOwn((await env.request(videos+'/detail',undefined,200,'review')).sync,'coverage'),false)
    control.allow = false
    const rejected = await post(version)
    await until(db,()=>state(rejected.jobId)==='cancelled')
    assert.equal(control.calls,2)
  } finally { await worker.stop() }
  assert.equal(await enabled(),false)
})
test('按当前版本审批、撤回和多计划回读，补批不重复付费，不给未授权人查看账单',async t=>{
  const env=await mediaFixture(t)
  const {db,config,authorityClient,tokens,cut,request}=env
  enableFunds(db)
  const {dossier,client,control}=adapters(env)
  const records={'03':[],'06':[]}
  client.listRecords=async t=>structuredClone(records[t.targetId])
  client.createRecord=async(t,fields)=>{
    const items=records[t.targetId]
    items.push({record_id:'TEST-'+t.targetId+'-'+items.length,fields})
    return items.at(-1)
  }
  client.updateRecord=async(t,id,fields)=>{
    const row=records[t.targetId].find(r=>r.record_id===id)
    Object.assign(row.fields,fields)
    return row
  }
  let media=true
  const worker=createMediaWorker({...config,capabilities:{ai:true,feishu:true}},
    {...env.worker,dossier,clock:()=>media?noon:Date.now(),consumerEnabled:true,pollMs:30})
  const call=await listen(t,config,{db,authorityClient,storage:env.storage,dossierAvailable:worker.dossierAvailable,archiveRoot:env.root})
  async function send(endpoint,body,expected=200,person='review'){
    const authorization=tokens[person]
    const response=await call(api+endpoint,{method:body?'POST':'GET',headers:{authorization,origin:config.officeOrigin,
      'content-type':'application/json','x-csrf-token':sha256(authorization),'idempotency-key':randomUUID()},body:body?JSON.stringify(body):undefined})
    assert.equal(response.status,expected,endpoint+' '+response.body.error)
    return response.body
  }
  worker.start()
  try{
    await prepare(env)
    media=false
    const c=videos+'/cuts/'+cut.cutVersionId
    const v=await request(videos+'/detail',undefined,200,'review')
    const approved=await request(c+'/approve',{version:v.latestCut.version},200,'review')
    const opt=videos+'/archive-options',authorize=c+'/archive-approvals'
    const videoVersion=approved.videoVersion
    const payload={videoVersion,cutVersion:approved.version,budgetMonth:budgetMonth(),
      tasks:['video_story_analysis','policy_risk_review'].map(task=>({task,estimatedFen:5,approvedLimitFen:8})),
      snapshotIds:[],organicReportIds:[],salesSummaryIds:[]}
    await send(opt,undefined,403,'shoot')
    await send(authorize,payload,403,'edit')
    await send(authorize,{...payload,snapshotIds:['TEST-MISSING']},400)
    assert.equal(control.calls,0)
    const approval=await send(authorize,payload)
    await send(authorize,payload,409)
    await send(videos+'/archive-cancel',{version:videoVersion,workerJobId:approval.workerJobId})
    assert.equal(db.prepare("SELECT count(*) n FROM ai_jobs WHERE status='CANCELLED'").get().n,2)
    assert.equal(control.calls,0)
    const {snapshots}=await request('/imports/ad-candidates',{sourceKind:'manual_verified',rows:['LEAF-A','LEAF-B'].map((planId,i)=>({
      platform:'douyin',accountId:'account',planId,videoId:videos.split('/')[2],businessDate:'2026-12-21',windowStart:1000,windowEnd:2000,
      windowKind:'daily',attributionLevel:'exact_video',cashSpendFen:200+i,platformAddUsers:5,paidPlays:50,organicPlays:50,totalPlays:100+i
    }))},200,'review')
    for(const r of snapshots)await request('/imports/ad-candidates/'+r.snapshotId+'/confirm',{},200,'review')
    async function execute(ids,reuse){
      await send(authorize,{...payload,snapshotIds:ids,...reuse&&{tasks:[]}})
      const queued=await send(path,{version:videoVersion},202)
      await until(db,()=>db.prepare('SELECT status FROM outbox_jobs WHERE job_id=?').get(queued.jobId).status==='succeeded')
      assert.equal(client.nodes.length,1)
      assert.equal(records['03'].length,1)
      assert.equal(records['06'].length,ids.length)
      assert.equal(control.calls,2)
      assert.equal((await send(opt)).reusable,true)
    }
    await execute([snapshots[0].snapshotId],false)
    await execute(snapshots.map(x=>x.snapshotId),true)
    assert.equal(records['03'][0].fields['总播放量'],201)
    const review=await send(c+'/creative')
    assert.equal(review.frames.length,4)
    assert.equal(review.cues[0].text,'先演示关键动作')
    assert.ok(review.craft.fps>0 && review.craft.peakDb<0 && review.craft.lufs<0)
    assert.equal(review.analysis.suggestions.length,1)
    await send(c+'/creative',undefined,403,'shoot')
    await send(c+'/creative',undefined,403,'other')
    const scoped=await request('/workbench'+videos+'/detail',undefined,200,'review')
    assert.equal(scoped.sync.coverage.included,2)
    assert.equal(scoped.sync.coverage.reports,2)
    assert.equal(db.prepare('SELECT settled_fen n FROM project_budgets').get().n,8)
  }finally{await worker.stop()}
})
