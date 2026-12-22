import assert from 'node:assert/strict'
import test from 'node:test'
import {randomBytes,randomUUID} from 'node:crypto'
import {mediaFixture,videoId,videos} from './support/media.mjs'
import {sha256} from '../shared/contracts/office-identity-v1.mjs'
import {installLessonStore} from '../server/services/original-lessons.mjs'

const path='/workbench/original'
const base={projectId:'project',businessLine:'line',accountId:'account',businessDate:'2026-12-22',topicTitle:'校园开放日',
  assignedShooterId:'shoot',assignedEditorId:'edit',assignedReviewerId:'review',destinationId:'duanzong_c'}
async function fixture(t) {
  const env=await mediaFixture(t,{credentialKeys:new Map([['v1',randomBytes(32)]]),credentialKeyVersion:'v1',videoPrefix:'TEST-'})
  const {db,request,call,tokens,config}=env
  db.exec("INSERT INTO crew_display_labels VALUES ('test-a','shoot',1,'测试摄影'),('test-a','edit',1,'测试剪辑'),"+
    "('test-a','review',1,'测试运营'),('test-a','other',1,'候选剪辑');"+
    "INSERT INTO media_platform_accounts VALUES('test-a','wechat_channels','another');"+
    "INSERT INTO media_account_grants SELECT tenant_id,person_id,employment_epoch,grant_version,authz_version,"+
    "project_id,business_line,'another',0,NULL,NULL FROM media_account_grants WHERE person_id='review'")
  const create=async (extra={})=>(await request('/videos',{...base,...extra},200,'review')).videoId
  const project=(who='review',id)=>request(path+(id?'/'+id:''),undefined,200,who)
  const card=async (id,who)=>(await project(who,id)).db.cards[0]
  async function patch(id,body,status=200,who='review',key=randomUUID(),route='crew'){
    const authorization=tokens[who]
    const result=await call('/videos/'+id+'/'+route,{method:'PATCH',headers:{authorization,origin:config.officeOrigin,
      'x-csrf-token':sha256(authorization),'idempotency-key':key,'content-type':'application/json'},body:JSON.stringify(body)})
    const payload=await result.json()
    assert.equal(result.status,status,JSON.stringify(payload))
    return payload
  }
  return {...env,create,project,card,patch}
}

test('原版列表和详情使用真实身份及投影，列表不含正文、凭据或未绑定剪辑',async t=>{
  const {project,card,create,request,call,control}=await fixture(t)
  assert.equal((await call(path)).status,401)
  const id=await create({manuscriptRequired:true,contentMarkdown:'标题：校园开放日\n口播：原稿只有详情可见。\n封面：自然科学',
    shootAt:'2026-12-22T08:30'})
  const list=await project()
  assert.equal(list.viewer.id,'review')
  assert.equal(list.viewer.name,'测试运营')
  assert.equal(list.viewer.boss,false)
  assert.ok(list.viewer.rights.includes('管理'))
  assert.ok(list.scopes[0].crew.editors.some(m=>m.personId==='other'))
  assert.ok(list.db.accounts.some(a=>a.channel==='视频号'&&a.id==='another'))
  assert.equal(list.db.defaults.editor,'')
  assert.doesNotMatch(JSON.stringify(list),/原稿只有详情可见|contentMarkdown|shareUrl|passcode|objectKey|playbackHandle/)
  const script=await card(id)
  assert.equal(script.approved,false)
  assert.equal(script.slot,'2026-12-22T08:30')
  assert.equal(script.body,'原稿只有详情可见。')
  assert.equal(script.revision,1)
  assert.ok(script.workbench.allowedActions.includes('manuscript.review'))
  const film=await card(videoId,'edit')
  assert.equal(film.acceptedBy,'edit')
  assert.equal(film.clips.length,0)
  assert.ok(film.workbench.latestCut.allowedActions.includes('upload.initiate'))
  await request(videos+'/handoffs',{rawVersion:1,shareText:'https://example.invalid/TEST-RAW 提取码：5a9k'},200,'shoot')
  const shoot=await project('shoot')
  assert.equal(shoot.viewer.capabilities.length,0)
  assert.deepEqual(shoot.viewer.rights,['拍摄'])
  assert.ok(shoot.db.members.some(m=>m.name==='测试剪辑'))
  assert.doesNotMatch(JSON.stringify(shoot),/候选剪辑|another|TEST-RAW|5a9k|shareUrl|passcode|financial|performance|cashSpendFen/)
  assert.doesNotMatch(JSON.stringify(await card(videoId,'edit')),/TEST-RAW|5a9k|shareUrl|passcode|https:\/\/example.invalid/)
  await request(path+'?personId=other',undefined,400)
  control.status='UNAVAILABLE'
  await request(path,undefined,503)
  await request(path+'/'+id,undefined,503)
})

async function bind(env) {
  const {db,request,cut:{cutVersionId}}=env
  const insert=db.prepare("INSERT INTO media_assets(tenant_id,asset_id,video_id,cut_version_id,asset_kind,"+
    "bucket,region,object_key,object_version_id,sha256,size_bytes,lifecycle_status,retention_locked,verified_at,"+
    "created_at,derived_from_asset_id,derivation_recipe_version) VALUES('test-a',?,?,?,?,'test','test',?,'test-v1',?,1024,'verified',0,1,1,?,?)")
  for(const [id,kind,parent] of [['TEST-source','source_video',null],['TEST-proxy','proxy_720p','TEST-source']])
    insert.run(id,videoId,cutVersionId,kind,id,sha256(id),parent,parent && 'test-v1')
  return request(videos+'/cuts',{cutVersionId,version:1,stage:'fine_cut',sourceAssetId:'TEST-source',proxyAssetId:'TEST-proxy',designatedReviewerId:'review'})
}

test('版本、播放资格、批注、双平台仅编号回执与跨账号隔离，改链不沿用旧终审',async t=>{
  const env=await fixture(t)
  const {request,project,card}=env
  const cut=await bind(env),url=videos+'/cuts/'+cut.cutVersionId
  await request(url+'/review-notes',{severity:'suggestion',timecodeMs:1250,body:'核验字幕'},200,'review')
  const detail=await card(videoId)
  assert.equal(detail.clips[0].playbackAllowed,true)
  assert.equal(detail.clips[0].link,'')
  assert.equal(detail.clips[0].by,'edit')
  assert.equal(detail.clips[0].notes[0].text,'核验字幕')
  assert.equal(detail.clips[0].notes[0].at,1.25)
  assert.equal((await card(videoId,'shoot')).clips[0].playbackAllowed,false)
  assert.doesNotMatch(JSON.stringify(await project()),/核验字幕|playbackHandle|objectKey/)
  const {approvalId}=await request(url+'/approve',{version:cut.version},200,'review')
  for(const [platform,accountId] of [['douyin','account'],['wechat_channels','another']]){
    const {taskId}=await request(videos+'/publish-tasks',{approvalId,platform,accountId},200,'review')
    const route='/publish-tasks/'+taskId
    const {version}=await request(route+'/claim',{version:1},200,'review')
    await request(route+'/receipt',{version,actualPublisherId:'review',publishedAt:Date.now()-1000,
      platformPostId:'TEST-post-'+accountId,reason:'纯测试回执'},200,'review')
  }
  for(const current of [(await project()).db.cards[0],await card(videoId)]) {
    assert.equal(current.clips[0].decision,'通过')
    assert.equal(current.targets.length,2)
    assert.equal(current.receipts.length,2)
    for(const entry of current.receipts) {
      assert.equal(entry.url,'')
      assert.equal(entry.workbenchReceipt,true)
      assert.equal(entry.clipId,cut.cutVersionId)
      assert.ok(current.publishTasks.some(task=>task.id===entry.taskId && task.receiptId===entry.id))
    }
  }
  assert.doesNotMatch(JSON.stringify(await card(videoId,'shoot')),/another|TEST-post-another/)
  env.db.exec("UPDATE media_role_grants SET role='media_buyer' WHERE person_id='other';"+
    "UPDATE media_account_grants SET can_view_funds=1 WHERE person_id='other'")
  const buyer=await project('other')
  assert.deepEqual(buyer.viewer.rights,[])
  assert.ok(buyer.viewer.capabilities.includes('资金查看') && buyer.viewer.capabilities.includes('投放操作'))
  assert.deepEqual(buyer.db.cards[0].targets,['account'])
  assert.equal(buyer.db.cards[0].clips[0].decision,'通过')
  assert.ok(buyer.db.cards[0].receipts[0].workbenchReceipt)
  assert.equal(buyer.db.cards[0].receipts[0].taskId,buyer.db.cards[0].publishTasks[0].id)
  assert.equal((await card(videoId,'other')).clips[0].playbackAllowed,false)
  assert.doesNotMatch(JSON.stringify(buyer),/another|TEST-post-another/)
  await request(videos+'/handoffs',{rawVersion:1,shareText:'https://example.invalid/TEST-repair'},200,'shoot')
  const repaired=await card(videoId)
  assert.equal(repaired.clips.length,0)
  assert.equal(repaired.targets.length,0)
  assert.equal(repaired.workbench.latestCut.rawBindingStatus,'stale')
})

test('改派按任职、岗位及版本并发核验，拒绝同人冲突、旧版和已交接任务',async t=>{
  const {request,create,card,patch,db}=await fixture(t)
  const a=await create(),b=await create({assignedEditorId:'other'})
  const crew={version:1,assignedShooterId:'shoot',assignedEditorId:'other',assignedReviewerId:'review'}
  assert.ok((await card(a)).workbench.allowedActions.includes('crew.write'))
  await patch(a,crew,403,'shoot')
  await patch(a,{...crew,assignedEditorId:'shoot'},400)
  await patch(a,{...crew,assignedEditorId:'admin'},403)
  const slot={version:1,scheduledDate:'2026-12-22',editWindowStartMin:600,editWindowEndMin:720,due:null}
  for(const id of [a,b])await patch(id,slot,200,'review',undefined,'schedule')
  await patch(a,crew,409)
  await patch(a,{...crew,version:2},409)
  assert.equal((await card(a)).editor,'edit')
  await patch(b,{...slot,version:2,scheduledDate:null,editWindowStartMin:null,editWindowEndMin:null},200,'review',undefined,'schedule')
  const result=await patch(a,{...crew,version:2},200,'review','one')
  assert.deepEqual(await patch(a,{...crew,version:2},200,'review','one'),result)
  assert.equal((await card(a)).editor,'other')
  assert.equal((await card(a)).rowVersion,3)
  assert.equal(db.prepare("SELECT count(*) n FROM media_audit_events WHERE action='crew.write'").get().n,1)
  await request('/videos/'+a+'/handoffs',{rawVersion:0,shareText:'https://example.invalid/test'},200,'shoot')
  assert.ok(!(await card(a)).workbench.allowedActions.includes('crew.write'))
  await patch(a,{...crew,version:3,assignedEditorId:'edit'},403)
  assert.equal((await card(a)).editor,'other')
})

test('复盘服务显式安装，读取只限本片运营岗位，幂等重放、审计、历史版本与冲突相互独立',async t=>{
  const {request,db,project,create}=await fixture(t)
  const id=await create()
  const doc='/videos/'+id+'/lessons'
  const data={version:1,revision:0,goal:'natural',fact:'第三个镜头展示了实验步骤。',action:'下一条保留实验步骤，先提出问题。'}
  const api=(body,status=200,key=randomUUID(),who='review')=>request(doc,body,status,who,key)
  assert.equal((await project()).lessonsEnabled,true)
  assert.equal(db.prepare("SELECT count(*) n FROM sqlite_schema WHERE name='original_lessons'").get().n,1)
  assert.equal(installLessonStore(db),false)
  const written=await api(data,200,'TEST-lesson')
  assert.equal(written.revision,1)
  assert.deepEqual(await api(data,200,'TEST-lesson'),written)
  await api({...data,goal:'paid'},409,'TEST-lesson')
  await api(data,409)
  const prior=await project('review',id)
  assert.ok(prior.lessonsEnabled)
  assert.ok(prior.db.cards[0].workbench.allowedActions.includes('lesson.write'))
  assert.equal(prior.lessons[0].action,data.action)
  assert.equal(prior.lessons[0].source,id)
  assert.equal((await project('review',videoId)).lessons.length,0)
  await api({...data,version:2,revision:1},409)
  for (const fact of ['预算 400 元','https://example.invalid/ref','客户原话：不要公开','手机号码 13800138000'])
    await api({...data,revision:1,fact},400)
  for(const who of ['shoot','edit','admin']){
    const scoped=await project(who)
    assert.equal(scoped.lessonsEnabled,false)
    assert.deepEqual(scoped.lessons,[])
    await request(doc,undefined,403,who)
    await api({...data,revision:1},403,randomUUID(),who)
    assert.doesNotMatch(JSON.stringify(scoped),/第三个镜头|先提出问题/)
  }
  db.exec("UPDATE media_role_grants SET role='media_buyer' WHERE person_id='other';"+
    "UPDATE media_account_grants SET can_view_funds=1 WHERE person_id='other'")
  const next=await api({...data,revision:1,action:'用近景呈现步骤'},200,randomUUID(),'other')
  assert.equal(next.key,written.key)
  const latest=await request('/workbench/lessons',undefined,200,'other')
  assert.equal(latest.lessons.length,1)
  assert.equal(latest.lessons[0].revision,2)
  assert.equal(latest.lessons[0].action,'用近景呈现步骤')
  assert.equal(db.prepare('SELECT count(*) n FROM original_lessons').get().n,2)
  assert.doesNotMatch(JSON.stringify(db.prepare("SELECT status FROM media_audit_events WHERE action='lesson.write'").all()),/近景|实验步骤/)
  db.prepare("UPDATE media_role_grants SET video_id=? WHERE person_id='other'").run(videoId)
  assert.equal((await request('/workbench/lessons',undefined,200,'other')).lessons.length,0)
  await request(doc,undefined,403,'other')
  db.exec("UPDATE video_cards SET archive_status='archived'")
  await api({...data,revision:2},403)
})
