import assert from 'node:assert/strict'
import {randomBytes} from 'node:crypto'
import test from 'node:test'
import {mediaFixture,videos,videoId} from './support/media.mjs'
import {sha256} from '../shared/contracts/office-identity-v1.mjs'

const base={projectId:'project',businessLine:'line',accountId:'account',destinationId:'duanzong_b',
  topicTitle:'工作台流程测试',businessDate:'2026-12-22',assignedShooterId:'shoot',assignedEditorId:'edit',
  assignedReviewerId:'other'}
const submitted={...base,manuscriptRequired:true,contentMarkdown:'标题：隔离测试\n口播：不进入审计与列表的内容。',
  shootAt:'2026-12-23T10:00'}
const link={rawVersion:0,shareText:'https://example.invalid/test?pwd=K8h5'}
const schedule={scheduledDate:'2026-12-23',editWindowStartMin:720,editWindowEndMin:780,due:'2026-12-23T13:00'}
const detail=id=>'/workbench/videos/'+id+'/detail'
async function fixture(t) {
  const env=await mediaFixture(t,{videoPrefix:'TEST-',credentialKeys:new Map([['v1',randomBytes(32)]]),credentialKeyVersion:'v1'})
  env.db.exec("UPDATE media_role_grants SET role='acting_reviewer' WHERE person_id='other'")
  return env
}

test('普通稿建卡与首稿原子写入，退稿重交，按新版审稿后才能排期、单交和批交',async t=>{
  const {request,db,tokens,call,config}=await fixture(t)
  const create=(data,status,key)=>request('/videos',data,status,'review',key)
  const created=await create(submitted,200,'new')
  assert.deepEqual(await create(submitted,200,'new'),created)
  await create({...submitted,contentMarkdown:'changed'},409,'new')
  await create({...submitted,contentMarkdown:'密码 abc'},400)
  await create({...submitted,manuscriptRequired:1},400)
  await create({...submitted,shootAt:'2026-02-29T13:00'},400)
  await create({...submitted,manuscriptRequired:false},400)
  assert.equal(db.prepare('SELECT count(*) n FROM manuscript_revisions').get().n,1)
  const {videoId:id,version}=created,path='/videos/'+id
  const first=await request(detail(id),undefined,200,'other')
  assert.equal(first.manuscriptRequired,true)
  assert.equal(first.shootAt,submitted.shootAt)
  assert.equal(first.latestManuscript.reviewStatus,'submitted')
  assert.ok(first.allowedActions.includes('manuscript.review'))
  assert.ok(!(await request(detail(id),undefined,200,'shoot')).allowedActions.includes('handoff.submit'))
  await request(path+'/handoffs',link,403,'shoot')
  const batch=await request('/handoffs/batch',{items:[{...link,videoId:id}]},200,'shoot')
  assert.equal(batch.results[0].ok,false)
  const plan=async (patch,status)=>{
    const authorization=tokens.review
    const res=await call(path+'/schedule',{method:'PATCH',headers:{authorization,origin:config.officeOrigin,
      'x-csrf-token':sha256(authorization),'idempotency-key':'patch-'+patch.version+'-'+status,
      'content-type':'application/json'},body:JSON.stringify(patch)})
    assert.equal(res.status,status)
    return res.json()
  }
  await plan({...schedule,version},403)
  const review=path+'/manuscripts/1/review',reject={version,decision:'returned',reason:'开头补充事实依据'}
  await request(review,reject,403,'edit')
  await request(review,{...reject,reason:'https://example.invalid/test'},400,'other')
  await request(review,{...reject,reason:''},400,'other')
  const returned=await request(review,reject,200,'other','rejected')
  assert.deepEqual(await request(review,reject,200,'other','rejected'),returned)
  await request(review,{version,decision:'approved'},409,'review')
  const list=(await request('/workbench/videos')).videos.find(v=>v.videoId===id)
  assert.equal(list.latestManuscript.reviewStatus,'returned')
  assert.equal(list.latestManuscript.returnReason,reject.reason)
  assert.doesNotMatch(JSON.stringify(list),/不进入审计|contentMarkdown|contentSha256/)
  const next=await request(path+'/manuscripts',{version:returned.version,contentMarkdown:'改稿重提'},200,'review')
  await request(review,{version:next.version,decision:'approved'},409,'review')
  const approved=await request(path+'/manuscripts/2/review',{version:next.version,decision:'approved'},200,'other')
  const result=await request(detail(id),undefined,200,'shoot')
  assert.ok(result.allowedActions.includes('handoff.submit'))
  assert.equal(result.latestManuscript.reviewStatus,'approved')
  assert.equal(result.manuscripts[1].returnReason,reject.reason)
  await plan({...schedule,version:approved.version,shootAt:'2026-12-23T12:30'},400)
  const planned=await plan({...schedule,version:approved.version},200)
  assert.equal((await request(detail(id))).shootAt,submitted.shootAt)
  await plan({...schedule,version:planned.version,shootAt:null},200)
  assert.equal((await request(detail(id))).shootAt,null)
  await request(path+'/handoffs',link,200,'shoot')
  assert.ok(!(await request(detail(id),undefined,200,'review')).allowedActions.includes('manuscript.write'))
  assert.doesNotMatch(JSON.stringify(db.prepare('SELECT status FROM media_audit_events').all()),/不进入审计|K8h5/)
})

test('旧版与现场即拍沿用原路径，普通空卡须先补稿，旧版不增加增强字段',async t=>{
  const {request}=await fixture(t)
  for (const fields of [{},{manuscriptRequired:false},{manuscriptRequired:true}]) {
    const {videoId:id}=await request('/videos',{...base,...fields},200,'review')
    const current=await request(detail(id),undefined,200,'shoot')
    assert.equal(current.latestManuscript,null)
    assert.equal(current.manuscriptRequired,!!fields.manuscriptRequired)
    assert.equal(current.allowedActions.includes('handoff.submit'),!fields.manuscriptRequired)
    const legacy=await request('/videos/'+id+'/detail')
    for(const key of ['latestManuscript','manuscriptRequired','shootAt']) assert.ok(!Object.hasOwn(legacy,key))
  }
})

test('指定剪辑退回失效链接即废止凭据，重新交片必须接收新版本，拒绝越权与重放冲突',async t=>{
  const {request,db}=await fixture(t)
  const {videoId:id}=await request('/videos',base,200,'review')
  const path='/videos/'+id+'/handoffs'
  const {handoffId}=await request(path,link,200,'shoot')
  const url=path+'/'+handoffId
  await request(url+'/accept',{rawVersion:1})
  const body={rawVersion:1,reason:'网盘授权失效，请重新分享'}
  const reject=(data,status,who,key)=>request(url+'/reject',data,status,who,key)
  assert.ok((await request(detail(id))).allowedActions.includes('handoff.reject'))
  for (const who of ['other','review','shoot']) await reject(body,403,who)
  await reject({...body,rawVersion:2},409)
  for (const reason of ['','密码是 K8h5','K8h5 不正确','13800138000','预算 999 元','https://example.invalid/test','长'.repeat(301)])
    await reject({...body,reason},400)
  const ack=await reject(body,200,'edit','decline')
  assert.deepEqual(await reject(body,200,'edit','decline'),ack)
  await reject({...body,reason:'其他原因'},409,'edit','decline')
  assert.ok(db.prepare('SELECT revoked_at FROM media_credentials WHERE object_id=?').get(handoffId).revoked_at)
  const current=await request(detail(id),undefined,200,'shoot')
  assert.equal(current.handoff.status,'rejected')
  assert.equal(current.handoff.returnReason,body.reason)
  assert.ok(current.allowedActions.includes('handoff.repair'))
  assert.doesNotMatch(JSON.stringify(current),/shareUrl|passcode|K8h5|example.invalid|credential/i)
  await request(url+'/access',{rawVersion:1},403)
  const next=await request(path,{...link,rawVersion:1},200,'shoot')
  await reject(body,409)
  const again=await request(detail(id))
  assert.equal(again.handoff.returnReason,null)
  assert.ok(!again.allowedActions.includes('handoff.access'))
  await request(path+'/'+next.handoffId+'/accept',{rawVersion:2})
  assert.ok((await request(detail(id))).allowedActions.includes('handoff.access'))
})

async function bind({db,request,cut}) {
  const {cutVersionId}=cut
  const insert=db.prepare("INSERT INTO media_assets(tenant_id,asset_id,video_id,cut_version_id,asset_kind,"+
    "bucket,region,object_key,object_version_id,sha256,size_bytes,lifecycle_status,retention_locked,verified_at,"+
    "created_at,derived_from_asset_id,derivation_recipe_version) VALUES('test-a',?,?,?,?,'test','test',?,'test-v1',?,1024,'verified',0,1,1,?,?)")
  for (const [id,kind,parent] of [['TEST-source','source_video',null],['TEST-proxy','proxy_720p','TEST-source']])
    insert.run(id,videoId,cutVersionId,kind,id,sha256(id),parent,parent && 'test-v1')
  return request(videos+'/cuts',{cutVersionId,stage:'fine_cut',version:1,
    sourceAssetId:'TEST-source',proxyAssetId:'TEST-proxy',designatedReviewerId:'review'})
}

test('精剪可带未解决的必改退回，核验委派、双资产和版本，旧版只读，留存原因与原批注',async t=>{
  const env=await fixture(t)
  const {request,db,cut,control}=env
  const path=videos+'/cuts/'+cut.cutVersionId
  const {version}=await bind(env)
  const body={version,reason:'开场重剪，删去重复镜头'}
  const decline=(data,status,who='review',key)=>request(path+'/request-changes',data,status,who,key)
  await request(path+'/review-notes',{severity:'must_fix',timecodeMs:100,body:'需删除开场的重复画面'},200,'review')
  const summary=await request(detail(videoId),undefined,200,'review')
  assert.ok(summary.latestCut.allowedActions.includes('review.return'))
  assert.ok(!summary.latestCut.allowedActions.includes('review.approve'))
  assert.ok(!(await request(detail(videoId))).allowedActions.includes('handoff.reject'))
  for(const who of ['other','edit','shoot']) await decline(body,403,who)
  await decline({...body,reason:'密码 K8h5'},400)
  await decline({...body,version:version+1},409)
  control.status='UNAVAILABLE'
  await decline(body,503)
  control.status='VALID'
  const delegated=await request(path+'/delegations',{actingReviewerId:'other',expiresAt:Date.now()+60000},200,'review')
  db.exec("UPDATE media_assets SET lifecycle_status='pending_delete' WHERE asset_kind='proxy_720p'")
  await decline(body,409,'other')
  db.exec("UPDATE media_assets SET lifecycle_status='verified' WHERE asset_kind='proxy_720p'")
  const ack=await decline(body,200,'other','request-changes')
  assert.deepEqual(await decline(body,200,'other','request-changes'),ack)
  assert.equal(db.prepare('SELECT acting_delegation_id FROM approvals').get().acting_delegation_id,delegated.delegationId)
  await request(path+'/approve',{version},409,'review')
  const current=await request(detail(videoId))
  assert.equal(current.latestCut.status,'changes_requested')
  assert.equal(current.latestCut.returnReason,body.reason)
  assert.equal(current.latestCut.approval.decision,'rejected')
  assert.equal(current.latestCut.openMustFixCount,1)
  assert.ok(!current.latestCut.allowedActions.includes('transcript.upload'))
  const fresh=await env.reserve()
  const after=await request(detail(videoId))
  assert.equal(after.latestCut.cutVersionId,fresh.cutVersionId)
  assert.equal(after.latestCut.returnReason,null)
  assert.equal(after.cuts[1].returnReason,body.reason)
  assert.equal(after.cuts[1].notes[0].status,'open')
})

test('换链后即使重新接收，旧精剪仍不可批注、代审、退回或通过',async t=>{
  const env=await fixture(t)
  const {request,cut}=env
  const {version}=await bind(env)
  const path=videos+'/cuts/'+cut.cutVersionId
  const next=await request(videos+'/handoffs',{...link,rawVersion:1},200,'shoot')
  for(const accepted of [false,true]) {
    if (accepted) await request(videos+'/handoffs/'+next.handoffId+'/accept',{rawVersion:2})
    const data=await request(detail(videoId),undefined,200,'review')
    assert.equal(data.latestCut.rawBindingStatus,'stale')
    assert.deepEqual(data.latestCut.allowedActions.filter(key=>/^(review|delegation)\./.test(key)),[])
    await request(path+'/review-notes',{severity:'must_fix',timecodeMs:10,body:'请核对开头'},403,'review')
    await request(path+'/delegations',{actingReviewerId:'other',expiresAt:Date.now()+60000},403,'review')
    await request(path+'/request-changes',{version,reason:'调整开场'},403,'review')
    await request(path+'/approve',{version},403,'review')
  }
})

test('审计失败不残留空卡、审核结果或凭据变更，已通过尚未交接时改稿重新锁定',async t=>{
  const {request,db}=await fixture(t)
  const fail=()=>db.exec("CREATE TEMP TRIGGER deny_receipt BEFORE INSERT ON media_audit_events BEGIN SELECT RAISE(ABORT,'test'); END")
  const restore=()=>db.exec('DROP TRIGGER deny_receipt')
  fail()
  await request('/videos',submitted,503,'review')
  restore()
  assert.equal(db.prepare('SELECT count(*) n FROM manuscript_revisions').get().n,0)
  assert.equal(db.prepare('SELECT count(*) n FROM video_cards').get().n,1)
  const {videoId:id,version}=await request('/videos',submitted,200,'review')
  assert.equal(id,'TEST-DZ-261222-01')
  const path='/videos/'+id,body={version,decision:'approved'}
  fail()
  await request(path+'/manuscripts/1/review',body,503,'review')
  restore()
  assert.equal((await request(detail(id))).latestManuscript.reviewStatus,'submitted')
  const approved=await request(path+'/manuscripts/1/review',body,200,'review')
  const next=await request(path+'/manuscripts',{version:approved.version,contentMarkdown:'重送一版'},200,'review')
  await request(path+'/handoffs',link,403,'shoot')
  await request(path+'/manuscripts/2/review',{version:next.version,decision:'approved'},200,'review')
  const {handoffId}=await request(path+'/handoffs',link,200,'shoot')
  fail()
  await request(path+'/handoffs/'+handoffId+'/reject',{rawVersion:1,reason:'请重新检查授权'},503)
  restore()
  assert.equal((await request(detail(id))).handoff.status,'submitted')
  assert.equal(db.prepare('SELECT revoked_at FROM media_credentials WHERE object_id=?').get(handoffId).revoked_at,null)
})
test('普通待审稿不接受手工、旧格式或历史方式的投流入账',async t=>{
  const {db,request}=await fixture(t)
  db.exec("UPDATE media_account_grants SET can_view_funds=1 WHERE person_id='review'")
  const card=await request('/videos',submitted,200,'review')
  const day=new Date(Date.now()+28800000).toISOString().slice(0,10)
  const start=Date.parse(day+'T00:00:00+08:00')
  for(const intake of [undefined,{mode:'published'},{mode:'historical',sourceRef:'TEST-HISTORY'}]){
    const response=await request('/imports/ad-candidates',{sourceKind:'manual_verified',intake,rows:[{
      platform:'douyin',accountId:'account',planId:'TEST-DRAFT',businessDate:day,
      videoId:card.videoId,attributionLevel:'exact_video',windowKind:'daily',windowStart:start,windowEnd:start+86400000,totalPlays:90
    }]},409,'review')
    assert.equal(response.error,'UNREVIEWED_SCRIPT')
  }
  assert.equal(db.prepare('SELECT count(*) n FROM performance_snapshots').get().n,0)
})
