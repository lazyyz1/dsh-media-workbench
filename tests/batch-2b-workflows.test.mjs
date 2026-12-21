import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { setup, listen } from './support/office.mjs'
import { exchangeSession } from '../server/auth/session-service.mjs'
import { sha256 } from '../shared/contracts/office-identity-v1.mjs'

const day = '2026-12-21'
const base = { projectId:'project',businessLine:'line',accountId:'account',destinationId:'duanzong_b',
  topicTitle:'test-topic',businessDate:day,assignedShooterId:'shoot',assignedEditorId:'edit',
  assignedReviewerId:'review',publishPolicyMode:'mixed' }
const roles = { boss:'boss',ops:'ops',shoot:'shooter',edit:'editor',shoot2:'shooter',edit2:'editor',
  review:'acting_reviewer',deputy:'acting_reviewer',buyer:'media_buyer',admin:'admin' }
const share = { rawVersion:0,shareText:'https://example.invalid/test?pwd=K8h5' }
const manuscript = { contentMarkdown:'标题：隔离测试\r\n口播：内部逐字内容，预算 120 元。' }
const primary = { platform:'douyin',accountId:'account' }
const secondary = { platform:'wechat_channels',accountId:'second' }

async function fixture(t,{ keys=true }={}) {
  const env = setup(t)
  const { db,signed,config } = env
  const tokens = {}
  const control = { status:'VALID',calls:[],call,tokens,config }
  db.exec("INSERT INTO media_platform_accounts VALUES('test-a','douyin','account'),('test-a','wechat_channels','second')")
  for (const [person,role] of Object.entries(roles)) {
    tokens[person] = 'Bearer '+exchangeSession(signed(undefined,{ personId:person }),env).token
    db.prepare("INSERT INTO media_role_grants VALUES('test-a',?,1,1,1,'project','line',?,NULL,NULL,NULL)").run(person,role)
    db.prepare("INSERT INTO media_account_grants VALUES('test-a',?,1,1,1,'project','line','account',1,NULL,NULL)").run(person)
  }
  db.exec(`INSERT INTO media_account_grants SELECT tenant_id,person_id,1,1,1,'project','line','second',0,NULL,NULL
    FROM media_principals WHERE person_id IN ('ops','edit')`)
  async function call(...args) { return http(...args) }
  const http = await listen(t,config,{ db,videoPrefix:'TEST-',credentialKeys:keys ? new Map([['v1',randomBytes(32)]]) : undefined,
    credentialKeyVersion:'v1', authorityClient:{ async checkAuthorization(query) {
      control.calls.push({ ...query,locked:db.isTransaction })
      control.beforeReturn?.()
      return { status:control.status }
    } } })
  async function request(person,path,data,method='POST',status=200,key=randomUUID(),override={}) {
    const authorization = tokens[person]
    const headers = { authorization,origin:config.officeOrigin,'x-csrf-token':sha256(authorization),
      'idempotency-key':key,'content-type':'application/json',...override }
    const response = await call('/media/api/v1'+path,{ method,headers,
      body:method==='GET' ? undefined : typeof data==='string' ? data : JSON.stringify(data) })
    assert.equal(response.status,status,`${method} ${path} ${response.status} ${response.body.error ?? ''}`)
    return response.body
  }
  const card = async fields => '/videos/'+(await request('ops','/videos',{ ...base,...fields })).videoId
  const accepted = async () => {
    const path = await card()
    const { handoffId } = await request('shoot',path+'/handoffs',share)
    await request('edit',path+'/handoffs/'+handoffId+'/accept',{ rawVersion:1 })
    return path
  }
  async function cut(path,stage='fine_cut') {
    const { cutVersionId,version } = await request('edit',path+'/cut-reservations',{ rawVersion:1,stage })
    const sourceAssetId = randomUUID(),proxyAssetId = randomUUID()
    const asset = db.prepare(`INSERT INTO media_assets(tenant_id,asset_id,video_id,cut_version_id,asset_kind,
      bucket,region,object_key,object_version_id,sha256,size_bytes,lifecycle_status,retention_locked,verified_at,
      created_at,derived_from_asset_id,derivation_recipe_version)
      VALUES('test-a',?,?,?,?,'test','test',?,'test-v1',?,1024,'verified',0,1,1,?,?)`)
    for (const [id,kind,parent] of [[sourceAssetId,'source_video',null],[proxyAssetId,'proxy_720p',sourceAssetId]])
      asset.run(id,path.split('/').at(-1),cutVersionId,kind,id,sha256(id),parent,parent && 'test-v1')
    const payload = { cutVersionId,version,stage,sourceAssetId,proxyAssetId,
      ...(stage==='fine_cut' && { designatedReviewerId:'review' }) }
    const result = await request('edit',path+'/cuts',payload)
    return { ...result,payload,url:path+'/cuts/'+cutVersionId }
  }
  return { db,request,card,control,accepted,cut }
}

test('领号并发、跨日、隔离前缀、幂等和项目人员池', async t => {
  const { request,db } = await fixture(t)
  const post = (fields,status,key) => request('ops','/videos',{ ...base,...fields },'POST',status,key)
  const pair = await Promise.all([post({},200,'same'),post({},200,'same')])
  assert.deepEqual(pair[0],pair[1])
  assert.equal(pair[0].videoId,'TEST-DZ-261221-01')
  await post({ topicTitle:'changed' },409,'same')
  await post({ assignedShooterId:'edit' },400)
  await post({ assignedEditorId:null },400)
  await post({ assignedEditorId:'buyer' },403)
  await post({ businessDate:'2026-02-30' },400)
  await post({ projectId:'other' },403)
  const ids = await Promise.all([post({ assignedEditorId:'edit2' }),post({ assignedShooterId:'shoot2' })])
  assert.deepEqual(ids.map(v => v.videoId).sort(),['TEST-DZ-261221-02','TEST-DZ-261221-03'])
  assert.equal((await post({ businessDate:'2026-12-22' })).videoId,'TEST-DZ-261222-01')
  assert.equal((await post({ destinationId:'duanzong_c' })).videoId,'TEST-TG-261221-01')
  assert.equal((await post({ destinationId:'shanshi_b' })).videoId,'TEST-SS-261221-01')
  assert.equal(db.prepare("SELECT count(*) n FROM media_audit_events WHERE action='video.create'").get().n,6)
})

test('会话、来源、CSRF、幂等键、JSON 结构与字节上限严格校验', async t => {
  const { request } = await fixture(t)
  for (const [override,status] of [[{ authorization:'Bearer invalid' },401],[{ origin:'https://other.invalid' },403],
    [{ 'x-csrf-token':'x' },403],[{ 'x-role':'boss' },401],[{ 'idempotency-key':'' },400]])
    await request('ops','/videos',base,'POST',status,undefined,override)
  for (const data of [{ ...base,role:'boss' },{ ...base,status:'approved' },[],null,'{', '{"version":1,"version":2}'])
    await request('ops','/videos',data,'POST',400)
  await request('ops','/videos',{ ...base,topicTitle:'a'.repeat(65537) },'POST',413)
})

test('排期仅负责人、左闭右开、版本冲突和空排期', async t => {
  const { request,card } = await fixture(t)
  const a = await card()+'/schedule', b = await card()+'/schedule'
  const slot = { version:1,scheduledDate:day,editWindowStartMin:600,editWindowEndMin:660,due:'2026-12-21T12:00' }
  await request('edit',a,slot,'PATCH',403)
  await request('ops',a,{ ...slot,due:day+'T10:59' },'PATCH',400)
  assert.equal((await request('boss',a,slot,'PATCH')).version,2)
  await request('ops',a,slot,'PATCH',409)
  await request('ops',b,{ ...slot,editWindowStartMin:659 },'PATCH',409)
  await request('ops',b,{ ...slot,editWindowStartMin:660,editWindowEndMin:720 },'PATCH')
  assert.equal((await request('ops',a,null,'GET')).due,slot.due)
  const empty = await request('boss',a,{ version:2,scheduledDate:null,editWindowStartMin:null,editWindowEndMin:null,due:null },'PATCH')
  assert.equal(empty.scheduledDate,null)
  assert.equal(empty.due,null)
})

test('全版本稿件规范化、密文标签拒绝、旧版被替代', async t => {
  const { request,card } = await fixture(t)
  const url = await card()+'/manuscripts'
  for (const bad of ['提取码 abc','密码：abc','pwd=abc','https://example.invalid/s?code=abc','   '])
    await request('ops',url,{ version:1,contentMarkdown:bad },'POST',400)
  const first = await request('ops',url,{ version:1,...manuscript })
  await request('ops',url,{ version:1,...manuscript },'POST',409)
  await request('ops',url,{ version:first.version,contentMarkdown:'新内容' })
  const { revisions } = await request('edit',url,null,'GET')
  assert.deepEqual(revisions.map(row => row.revisionNo),[1,2])
  assert.equal(revisions[0].reviewStatus,'superseded')
  assert.equal(revisions[0].contentSha256,sha256(manuscript.contentMarkdown.replace('\r','')))
})

test('交接只许原拍摄人及指定剪辑，补链废止旧版，提取码不进入任何普通记录', async t => {
  const { request,db,card } = await fixture(t)
  const url = await card()+'/handoffs'
  await request('shoot2',url,share,'POST',403)
  const first = await request('shoot',url,share)
  const accept = url+'/'+first.handoffId+'/accept'
  for (const person of ['boss','edit2']) await request(person,accept,{ rawVersion:1 },'POST',403)
  await request('edit',accept,{ rawVersion:2 },'POST',409)
  await request('edit',accept,{ rawVersion:1 })
  const repair = { rawVersion:1,shareText:'https://example.invalid/second 提取码：A7Zk' }
  await request('shoot2',url,repair,'POST',403)
  const second = await request('shoot',url,repair)
  assert.equal(second.rawVersion,2)
  await request('edit',accept,{ rawVersion:1 },'POST',409)
  await request('edit',url+'/'+second.handoffId+'/accept',{ rawVersion:1 },'POST',409)
  assert.equal(db.prepare("SELECT status FROM shoot_handoffs WHERE raw_version=1").get().status,'superseded')
  const credentials = db.prepare('SELECT * FROM media_credentials ORDER BY rowid').all()
  assert.ok(credentials[0].revoked_at && credentials[1].ciphertext_b64 && !credentials[1].revoked_at)
  const rows = ['shoot_handoffs','media_audit_events','credential_access_audit'].map(table => db.prepare('SELECT * FROM '+table).all())
  assert.doesNotMatch(JSON.stringify([rows,first,second]),/K8h5|A7Zk|pwd=/)
})

test('无密钥及审计失败整笔回滚', async t => {
  const { request,card,db } = await fixture(t,{ keys:false })
  const path = await card()
  await request('shoot',path+'/handoffs',share,'POST',503)
  assert.equal(db.prepare('SELECT count(*) n FROM shoot_handoffs').get().n,0)
  db.exec("CREATE TEMP TRIGGER audit_failure BEFORE INSERT ON media_audit_events BEGIN SELECT RAISE(ABORT,'test'); END")
  await request('shoot',path+'/handoffs',{ rawVersion:0,shareText:'https://example.invalid/ok' },'POST',503)
  assert.equal(db.prepare('SELECT count(*) n FROM shoot_handoffs').get().n,0)
})

test('批量交接逐片提交、部分失败可重试，重复片号整批拒绝', async t => {
  const { request,card,db } = await fixture(t)
  const paths = [await card(),await card({ assignedShooterId:'shoot2' }),await card()]
  const items = paths.map(p => ({ videoId:p.split('/')[2],...share }))
  items[2].shareText = 'invalid'
  await request('shoot','/handoffs/batch',{ items:[items[0],items[0]] },'POST',400)
  const batch = () => request('shoot','/handoffs/batch',{ items },'POST',200,'retry')
  const { results } = await batch()
  assert.deepEqual(results.map(r => r.ok),[true,false,false])
  assert.deepEqual((await batch()).results,results)
  assert.equal(db.prepare('SELECT count(*) n FROM shoot_handoffs').get().n,1)
})

test('未接收、他人上传、跨版资产与客户端替换指纹全部拒绝', async t => {
  const { card,request,accepted,cut,db } = await fixture(t)
  const reserve = { stage:'fine_cut',rawVersion:1 }
  await request('edit',await card()+'/cut-reservations',reserve,'POST',403)
  const path = await accepted()
  await request('edit2',path+'/cut-reservations',reserve,'POST',403)
  const first = await cut(path)
  const second = await request('edit',path+'/cut-reservations',reserve)
  await request('edit',path+'/cuts',{ ...first.payload,cutVersionId:second.cutVersionId },'POST',409)
  await request('edit',path+'/cuts',{ ...first.payload,sourceSha256:sha256('other') },'POST',400)
  assert.equal(db.prepare('SELECT count(*) n FROM cut_versions').get().n,2)
})

test('编辑随卡上传文字稿，两版活跃态切换并跳过 ASR，终审后锁定', async t => {
  const { request,accepted,cut,db } = await fixture(t)
  const path = await accepted(), fine = await cut(path)
  const url = fine.url+'/transcript'
  const text = { format:'txt',content:'第一段',version:fine.version }
  await request('edit2',url,text,'POST',403)
  await request('edit',url,{ ...text,format:'srt' },'POST',400)
  const first = await request('edit',url,text)
  const last = await request('edit',url,{ format:'vtt',content:'WEBVTT\n\n00:01.000 --> 00:03.000\n第二段',version:first.version })
  const current = await request('review',url,null,'GET')
  assert.equal(current.transcriptId,last.transcriptId)
  assert.equal(current.asrSkipped,true)
  assert.equal(current.source,'editor_upload')
  assert.equal(current.durationMs,3000)
  assert.equal(current.contentSha256,sha256('第二段'))
  assert.deepEqual(db.prepare('SELECT is_active FROM transcript_assets ORDER BY rowid').all().map(r => r.is_active),[0,1])
  await request('boss',fine.url+'/approve',{ version:fine.version },'POST',409)
  const approved = await request('review',fine.url+'/approve',{ version:last.version })
  await request('edit',url,{ ...text,version:approved.version },'POST',403)
  await request('edit',path+'/cuts',{ ...fine.payload,version:approved.version },'POST',409)
})

test('初剪不能终审，必改项逐项处理或写明豁免，过期、撤销、跨版代审失效', async t => {
  const { request,accepted,cut,db } = await fixture(t)
  const path = await accepted(), rough = await cut(path,'rough_cut')
  await request('boss',rough.url+'/approve',{ version:rough.version },'POST',409)
  const fine = await cut(path)
  const notes = fine.url+'/review-notes',delegations = fine.url+'/delegations'
  const note = { timecodeMs:500,severity:'must_fix',body:'检查画面' }
  const { noteId } = await request('review',notes,note)
  const other = await request('boss',notes,{ ...note,timecodeMs:1200 })
  await request('ops',fine.url+'/approve',{ version:fine.version },'POST',409)
  await request('review',notes+'/'+noteId,{ status:'waived' },'PATCH',400)
  await request('review',notes+'/'+noteId,{ status:'waived',waiverReason:'已核实' },'PATCH')
  await request('edit',notes+'/'+other.noteId,{ status:'resolved' },'PATCH',403)
  await request('review',notes+'/'+other.noteId,{ status:'resolved' },'PATCH')
  const act = { actingReviewerId:'deputy',expiresAt:Date.now()+60000 }
  await request('review',delegations,{ ...act,expiresAt:1 },'POST',400)
  const first = await request('review',delegations,act)
  await request('deputy',notes,{ ...note,severity:'note' })
  await request('deputy',delegations,{ ...act,actingReviewerId:'review' },'POST',403)
  await request('ops',delegations+'/'+first.delegationId,{},'DELETE')
  await request('deputy',notes,note,'POST',403)
  await request('review',delegations,act)
  db.exec("UPDATE acting_reviewer_delegations SET expires_at=1")
  await request('deputy',fine.url+'/approve',{ version:fine.version },'POST',403)
  await request('review',delegations,act)
  const next = await cut(path)
  await request('deputy',next.url+'/approve',{ version:next.version },'POST',403)
  const delegation = await request('boss',next.url+'/delegations',act)
  await request('deputy',next.url+'/approve',{ version:next.version })
  const row = db.prepare('SELECT * FROM approvals').get()
  assert.equal(row.acting_delegation_id,delegation.delegationId)
  assert.equal(row.review_authz_version,1)
})

test('终审实时复核、两人并发只有一个胜者，锁定源片与代理指纹', async t => {
  const { request,accepted,cut,db,control } = await fixture(t)
  const fine = await cut(await accepted())
  const url = fine.url+'/approve',payload = { version:fine.version }
  control.status = 'UNAVAILABLE'
  await request('boss',url,payload,'POST',503)
  control.status = 'VALID'
  const action = person => {
    const authorization = control.tokens[person]
    return control.call('/media/api/v1'+url,{ method:'POST',body:JSON.stringify(payload),headers:{
      authorization,origin:control.config.officeOrigin,'x-csrf-token':sha256(authorization),
      'content-type':'application/json','idempotency-key':person } })
  }
  const results = await Promise.all([action('boss'),action('review')])
  assert.deepEqual(results.map(r => r.status).sort(),[200,409])
  assert.equal(results.find(r => r.status===409).body.error,'VERSION_CONFLICT')
  const winner = results.findIndex(r => r.status===200)
  assert.deepEqual(await action(['boss','review'][winner]),results[winner])
  assert.ok(control.calls.every(c => !c.locked))
  const approvals = db.prepare('SELECT * FROM approvals').all()
  assert.equal(approvals.length,1)
  assert.equal(approvals[0].source_sha256,sha256(fine.payload.sourceAssetId))
  assert.equal(approvals[0].proxy_sha256,sha256(fine.payload.proxyAssetId))
  assert.equal(approvals[0].cut_version_id,fine.cutVersionId)
  assert.equal(db.prepare('SELECT version FROM cut_versions').get().version,fine.version+1)
})

test('复核期间代理被撤下或授权失效，终审不落库', async t => {
  const { request,accepted,cut,db,control } = await fixture(t)
  const fine = await cut(await accepted())
  control.beforeReturn = () => db.exec("UPDATE media_assets SET lifecycle_status='pending_delete' WHERE asset_kind='proxy_720p'")
  await request('boss',fine.url+'/approve',{ version:fine.version },'POST',409)
  control.beforeReturn = () => db.exec("UPDATE media_role_grants SET revoked_at=1 WHERE person_id='review'")
  await request('review',fine.url+'/approve',{ version:fine.version },'POST',403)
  assert.equal(db.prepare('SELECT count(*) n FROM approvals').get().n,0)
})

async function approved(t) {
  const f = await fixture(t)
  const path = await f.accepted(),fine = await f.cut(path)
  const decision = await f.request('review',fine.url+'/approve',{ version:fine.version })
  const task = (account,person='ops',status=200) =>
    f.request(person,path+'/publish-tasks',{ ...account,approvalId:decision.approvalId },'POST',status)
  return { ...f,path,fine,task,decision }
}
const taskPath = task => '/publish-tasks/'+task.taskId
const post = { actualPublisherId:'edit',platformPostId:'test-post',publishedAt:100,reason:'首次登记',version:2 }

test('不同账号同时建任务，老板无账号权不能领发，策略快照仅影响新任务', async t => {
  const { request,path,task,decision } = await approved(t)
  await task(secondary,'boss',403)
  const [first,second] = await Promise.all([task(primary),task(secondary)])
  assert.notEqual(first.taskId,second.taskId)
  await request('boss',taskPath(second)+'/claim',{ version:1 },'POST',403)
  await request('boss',path+'/publish-policy',{ version:decision.videoVersion,publishPolicyMode:'ops_publish' },'PATCH')
  await request('edit',taskPath(second)+'/claim',{ version:1 })
  await request('ops',taskPath(first)+'/claim',{ version:1 })
  await task(primary,'ops',409)
})

test('代填、只改经办人拒绝、回执更正只增不改，撤权保留已发并冻结待发', async t => {
  const { request,db,fine,decision,task,path,control } = await approved(t)
  const first = taskPath(await task(primary))
  await request('boss',path+'/publish-policy',{ version:decision.videoVersion,publishPolicyMode:'ops_publish' },'PATCH')
  const next = await task(secondary)
  assert.equal(next.publishPolicyMode,'ops_publish')
  await request('edit',taskPath(next)+'/claim',{ version:1 },'POST',403)
  await request('edit',first+'/claim',{ version:1 })
  const url = first+'/receipt'
  await request('boss',url,post,'POST',403)
  await request('ops',url,{ ...post,actualPublisherId:'boss' },'POST',403)
  await request('ops',url,{ ...post,recordedByPersonId:'edit' },'POST',400)
  control.status = 'UNAVAILABLE'
  await request('ops',url,post,'POST',503)
  control.status = 'VALID'
  await request('ops',url,post)
  await request('edit',url,{ ...post,version:3,reason:'变更经办' },'POST',409)
  await request('edit',url,{ ...post,version:3,platformPostId:'test-corrected',reason:'纠正编号' })
  const read = () => request('ops',first+'/revisions',null,'GET')
  const { revisions } = await read()
  assert.deepEqual(revisions.map(r => [r.revisionNo,r.actualPublisherId,r.recordedByPersonId,r.platformPostId]),
    [[1,'edit','ops','test-post'],[2,'edit','edit','test-corrected']])
  await request('ops',fine.url+'/revoke-approval',{ version:decision.version })
  assert.equal(db.prepare('SELECT status FROM cut_versions').get().status,'revoked_frozen')
  assert.equal(db.prepare('SELECT archive_status FROM video_cards').get().archive_status,'frozen_revoked')
  assert.deepEqual(db.prepare('SELECT status FROM publish_tasks ORDER BY rowid').all().map(r => r.status),['published','frozen_revoked'])
  assert.deepEqual(db.prepare('SELECT decision FROM approvals ORDER BY approval_version').all().map(r => r.decision),['approved','revoked'])
  await request('ops',taskPath(next)+'/claim',{ version:2 },'POST',403)
  await task(primary,'ops',403)
  assert.deepEqual((await read()).revisions,revisions)
})

test('新版本未重审不准领发旧任务，旧终审不能创建新任务', async t => {
  const { request,path,task,cut } = await approved(t)
  const first = await task(primary)
  const second = await cut(path)
  assert.equal(second.cutNo,2)
  await request('edit',taskPath(first)+'/claim',{ version:1 },'POST',403)
  await task(secondary,'ops',409)
})

const imports = '/imports/ad-candidates'
const start = Date.parse(day+'T00:00:00+08:00')
function candidate(path,fields={}) {
  return { ...primary,videoId:path.split('/')[2],attributionLevel:'exact_video',planId:'test-plan',creativeId:'creative',
    businessDate:day,windowStart:start,windowEnd:start+1000,windowKind:'cumulative',totalPlays:100,
    platformAddUsers:4,platformAddTimes:8,clickTimes:10,clickUsers:7,paidPlays:40,organicPlays:0,
    cashSpendFen:500,wechatBeansFen:30,wechatBeansQty:5,...fields }
}
const importBody = (...rows) => ({ sourceKind:'haitun_excel',rows })
async function stage(request,row) {
  const response = await request('buyer',imports,importBody(row))
  assert.equal(response.snapshots[0].stagingStatus,'candidate')
  return imports+'/'+response.snapshots[0].snapshotId
}
test('候选区拒绝破损 ID、昵称、公式、财务错列、净客资和隐私字段，坏行整批回滚', async t => {
  const { request,card,db } = await fixture(t)
  const path = await card()
  for (const fields of [{ planId:'1.23E+17' },{ creativeId:'1e+12' },{ planId:123 },{ accountId:'nickname' },
    { '投放号昵称':'account' },{ netNewLeads:2 },{ '净客资':1 },{ wechatBeansQty:'500分' },
    { wechatBeansFen:'100豆' },{ wechatBeansFen:2.5 },{ cashSpendFen:-1 },{ cashSpendFen:2**53 },
    { costPerAddedFen:0 },{ '微信豆消耗':'123' },{ '客户原话':'private' },
    ...['=CMD|','+1','-1','@SUM','\tbad','\rbad','  =BAD','＋1'].map(planId => ({ planId }))])
    await request('buyer',imports,importBody(candidate(path),candidate(path,fields)),'POST',400)
  assert.equal(db.prepare('SELECT count(*) n FROM performance_snapshots').get().n,0)
})

test('海豚 CSV 按元解析，截图候选拒绝即同步拒绝资金，未确认不出现在表现', async t => {
  const { request,card,db } = await fixture(t)
  const path = await card(),videoId = path.split('/')[2]
  const header = 'platform,accountId,计划ID,videoId,attributionLevel,businessDate,windowKind,windowStart,windowEnd,预算金额,消耗现金金额,微信豆金额,微信豆数量,平台添加'
  const line = `douyin,account,test-001,${videoId},exact_video,${day},daily,${start},${start+1000},"1,000.10",5.50,0.50,4,0`
  const send = (csv,status) => request('buyer',imports,{ sourceKind:'haitun_csv',csv },'POST',status)
  await send(header+'\n'+line.replace('test-001','"=CMD|"'),400)
  await send(header+'\n'+line.replace('test-001','"1e+12"'),400)
  await send('\ufeff'+header+'\r\n'+line+'\r\n')
  const metric = db.prepare('SELECT * FROM financial_metrics').get()
  assert.deepEqual([metric.budget_fen,metric.cash_spend_fen,metric.wechat_beans_fen,metric.wechat_beans_qty],
    [100010,550,50,4])
  assert.equal(metric.staging_status,'candidate')
  assert.equal(db.prepare('SELECT platform_add_users n FROM performance_snapshots').get().n,0)
  const result = await request('ops',imports,{ sourceKind:'vlm_screenshot',rows:[candidate(path)] })
  assert.deepEqual((await request('ops',path+'/performance',null,'GET')).snapshots,[])
  await request('buyer',imports+'/'+result.snapshots[0].snapshotId+'/reject',{})
  for (const table of ['performance_snapshots','financial_metrics'])
    assert.equal(db.prepare(`SELECT count(*) n FROM ${table} WHERE staging_status='rejected'`).get().n,1)
})

test('累计无基线、重复、整数差值、倒退、重叠同事务停账', async t => {
  const { request,db,card,control } = await fixture(t)
  const path = await card()
  const first = candidate(path)
  const url = await stage(request,first)
  control.status = 'UNAVAILABLE'
  await request('buyer',url+'/confirm',{},'POST',503)
  control.status = 'VALID'
  assert.equal((await request('buyer',url+'/confirm',{})).delta,null)
  await request('buyer',imports,importBody(first),'POST',409)
  await request('buyer',url+'/confirm',{},'POST',409)
  const last = { ...first,windowStart:start+1000,windowEnd:start+2000,cashSpendFen:501,platformAddUsers:5 }
  const next = await stage(request,last)
  const { delta } = await request('buyer',next+'/confirm',{})
  assert.equal(delta.cashSpendFen,1)
  assert.equal(delta.platformAddUsers,1)
  assert.equal(delta.wechatBeansQty,0)
  assert.equal(delta.play3sCount,null)
  for (const fields of [{ wechatBeansQty:0 },{ cashSpendFen:100 },{ organicPlays:1,clickUsers:0 },
    { windowStart:start+1200 },{ windowKind:'daily',windowStart:start+1900 }]) {
    const bad = await stage(request,{ ...last,windowStart:start+2000,windowEnd:start+3000,...fields })
    assert.equal((await request('buyer',bad+'/confirm',{},'POST',409)).error,'SNAPSHOT_CONFLICT')
  }
  for (const table of ['performance_snapshots','financial_metrics']) {
    assert.equal(db.prepare(`SELECT count(*) n FROM ${table} WHERE staging_status='conflict_halted'`).get().n,5)
    assert.equal(db.prepare(`SELECT count(*) n FROM ${table} WHERE staging_status='confirmed'`).get().n,2)
  }
})
test('混投禁止分摊，计划层级冲突整批拒绝，项目范围独立绑定', async t => {
  const { request,db,card } = await fixture(t)
  const path = await card()
  const mixed = candidate(path,{ attributionLevel:'mixed_unattributed',projectId:'project',businessLine:'line',creativeId:null })
  await request('buyer',imports,importBody(mixed),'POST',400)
  mixed.videoId = null
  await request('buyer',imports,importBody(mixed,candidate(path)),'POST',400)
  await request('buyer',imports,importBody({ ...mixed,projectId:'other' }),'POST',403)
  const url = await stage(request,mixed)
  await request('edit',url+'/confirm',{},'POST',403)
  await request('ops',url+'/confirm',{})
  assert.equal(db.prepare('SELECT video_id FROM financial_metrics').get().video_id,null)
  assert.deepEqual((await request('ops',path+'/performance',null,'GET')).snapshots,[])
})

test('拍剪与无权 admin 不查资金表，拒绝确认，资金权岗位可见账务', async t => {
  const { request,db,card } = await fixture(t)
  const path = await card(),url = await stage(request,candidate(path))
  for (const person of ['shoot','edit','admin']) {
    await request(person,url+'/confirm',{},'POST',403)
    await request(person,imports,importBody(candidate(path)),'POST',403)
  }
  await request('ops',url+'/confirm',{})
  const all = await request('buyer',path+'/performance',null,'GET')
  assert.equal(all.snapshots[0].cashSpendFen,500)
  const queries = [],prepare = db.prepare.bind(db)
  t.mock.method(db,'prepare',sql => { queries.push(sql); return prepare(sql) })
  for (const person of ['shoot','edit','admin']) {
    const safe = await request(person,path+'/performance',null,'GET')
    assert.equal(safe.snapshots[0].organicPlays,0)
    assert.doesNotMatch(JSON.stringify(safe),/fen|bean|cost|cpm|spend|budget|revenue|direction/i)
  }
  assert.equal(queries.filter(sql => /financial_metrics/i.test(sql)).length,0)
})

test('短链可追溯匿名汇总，严格拒绝客户原话、手机号和平台添加混列', async t => {
  const { request,card,db } = await fixture(t)
  const path = await card()
  const { shortLinkId } = await request('ops',path+'/short-links',{ ...primary,trackingCode:'test-track' })
  const data = { shortLinkId,businessDate:day,platformAdds:5,netNewLeads:3,validConsults:2,closedDeals:0,sourceRefHash:sha256('test') }
  for (const fields of [{ phone:'test' },{ customerName:'test' },{ customerQuote:'test' },{ sourceRefHash:'13800000000' },
    { platformAddUsers:2 },{ netNewLeads:'13800000000' }])
    await request('buyer','/sales-quality',{ ...data,...fields },'POST',400)
  await request('buyer','/sales-quality',data)
  await request('buyer','/sales-quality',data,'POST',409)
  const row = db.prepare('SELECT * FROM sales_quality_summaries').get()
  assert.deepEqual([row.platform_adds,row.net_new_leads,row.valid_consults,row.closed_deals],[5,3,2,0])
})

test('单变量二创需先审批，只能派生一次，子片和初始稿追溯母片', async t => {
  const { request,db,card } = await fixture(t)
  const path = await card(),url = path+'/remakes'
  const body = { version:1,changedVariable:'hook',hypothesis:'缩短开头可能提高完播率' }
  for (const changedVariable of ['','开头、结尾','标题和封面','hook, music','a + b','a and b',['x','y']])
    await request('ops',url,{ ...body,changedVariable },'POST',400)
  await request('ops',url,{ ...body,hypothesis:'  ' },'POST',400)
  const { remakeId } = await request('ops',url,body)
  const remake = '/remakes/'+remakeId
  const spawn = { version:1,...manuscript,topicTitle:'test-child',businessDate:day,assignedShooterId:'shoot2',assignedEditorId:'edit2' }
  await request('ops',remake+'/spawn',spawn,'POST',409)
  await request('ops',remake+'/approve',{ version:1 },'POST',403)
  await request('boss',remake+'/approve',{ version:1 })
  const { videoId } = await request('ops',remake+'/spawn',spawn)
  await request('ops',remake+'/spawn',spawn,'POST',409)
  const row = db.prepare('SELECT * FROM video_cards WHERE video_id=?').get(videoId)
  assert.equal(row.parent_video_id,path.split('/')[2])
  assert.equal(row.remake_variable,'hook')
  const { revisions } = await request('edit2','/videos/'+videoId+'/manuscripts',null,'GET')
  assert.equal(revisions[0].sourceRemakeId,remakeId)
  assert.equal(revisions[0].reviewStatus,'submitted')
})

async function preview(t) {
  const f = await fixture(t)
  const path = await f.card()
  await f.request('shoot',path+'/handoffs',share)
  const { version } = await f.request('ops',path+'/manuscripts',{ version:1,...manuscript })
  const url = path+'/external-briefs/preview'
  const data = { version,skeleton:['question','example','next_step'] }
  const result = await f.request('ops',url,data)
  const route = '/external-briefs/'+result.exportId
  return { ...f,path,url,data,result,route,hash:{ contentSha256:result.contentSha256 } }
}

test('外部参考预览、批准和导出仅放行受控骨架，摘要强绑定且不可重复导出', async t => {
  const { request,path,url,data,result,route,hash,control,db } = await preview(t)
  for (const value of ['13800000000','提取码 K8h5','预算 120 元','客户原话','https://example.invalid/private','constructor'])
    await request('ops',url,{ ...data,skeleton:[value] },'POST',400)
  assert.equal(result.payload.referenceId,path.split('/')[2])
  assert.deepEqual(Object.keys(result.payload),['referenceId','skeleton','reminders'])
  assert.equal(result.contentSha256,sha256(JSON.stringify(result.payload)))
  await request('ops',route+'/export',hash,'POST',409)
  await request('ops',route+'/approve',hash,'POST',403)
  await request('boss',route+'/approve',{ contentSha256:sha256('other') },'POST',409)
  control.status = 'UNAVAILABLE'
  await request('boss',route+'/approve',hash,'POST',503)
  control.status = 'VALID'
  await request('boss',route+'/approve',hash)
  control.status = 'UNAVAILABLE'
  await request('ops',route+'/export',hash,'POST',503)
  control.status = 'VALID'
  const exported = await request('ops',route+'/export',hash)
  assert.deepEqual(exported.payload,result.payload)
  assert.doesNotMatch(JSON.stringify(exported.payload),/内部逐字|120|K8h5|提取码|客户|https|138|金额/)
  assert.equal(db.prepare('SELECT status FROM external_brief_exports').get().status,'exported')
  await request('ops',route+'/export',hash,'POST',409)
})

for (const change of ['manuscript','video','payload','digest']) {
  test('外部批准后变更 '+change+' 导出返回 BRIEF_STALE 并持久化失效', async t => {
    const { request,path,route,data,hash,db } = await preview(t)
    await request('boss',route+'/approve',hash)
    if (change==='manuscript') await request('ops',path+'/manuscripts',{ version:data.version,contentMarkdown:'新内容' })
    if (change==='video') await request('ops',path+'/publish-policy',{ version:data.version,publishPolicyMode:'editor_publish' },'PATCH')
    if (change==='payload') {
      const payload = JSON.stringify({ referenceId:'TEST-DEMO-001',customer:'test' })
      db.prepare('UPDATE external_brief_exports SET payload_json=?,content_sha256=?').run(payload,sha256(payload))
    }
    if (change==='digest') db.prepare('UPDATE manuscript_revisions SET content_markdown=?').run('modified')
    const result = await request('ops',route+'/export',hash,'POST',409)
    assert.deepEqual(result,{ error:'BRIEF_STALE' })
    assert.equal(db.prepare('SELECT status FROM external_brief_exports').get().status,'invalidated')
  })
}
