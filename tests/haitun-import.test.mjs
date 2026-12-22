import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {mediaFixture,videoId,videos} from './support/media.mjs'
import {sha256} from '../shared/contracts/office-identity-v1.mjs'
import {installObservationStore} from '../server/services/haitun-observations.mjs'

const root='/imports/haitun'
const scope={projectId:'project',businessLine:'line',accountId:'TEST-wx'}
const day='2026-12-17'
const source='ieh5:short-video:contacts:v1'
const plan='199987654321098765'
function report() {
  return {source,basis:'同步时间',day,capturedAt:'2026-12-17T15:10:00+08:00',scope:'全部投放号',report:'视频计划',
    summary:'累计消耗金额 ￥12.50 消耗现金金额 ￥10.00 消耗微信豆金额 ￥2.50 浏览数 300 组件点击次数 11 组件点击人数 10 成功添加通讯录人数 2 成功添加通讯录成本 ￥6.25',
    headers:['被投号ID','计划ID','平台作品ID','素材ID','消耗金额','消耗现金金额','消耗微信豆金额','微信豆数量','浏览数','组件点击次数','组件点击人数','成功添加通讯录人数','成功添加通讯录次数'],
    rows:[[scope.accountId,plan,'TEST-POST-1','TEST-CREATIVE-1','12.50','10.00','2.50','25','300','11','10','2','3']],totalRows:1}
}
function omit(page,...columns) {
  for(const key of columns) {
    const i=page.headers.indexOf(key)
    assert.ok(i>=0)
    page.headers.splice(i,1)
    for(const row of page.rows)row.splice(i,1)
  }
  return page
}
async function fixture(t) {
  const env=await mediaFixture(t,{videoPrefix:'TEST-'})
  const {db,cut:{cutVersionId},request}=env
  db.exec("INSERT INTO media_platform_accounts VALUES('test-a','wechat_channels','TEST-wx');"+
    "UPDATE media_account_grants SET can_view_funds=1;"+
    "INSERT INTO media_account_grants SELECT tenant_id,person_id,employment_epoch,grant_version,authz_version,project_id,business_line,'TEST-wx',1,NULL,NULL FROM media_account_grants WHERE account_id='account'")
  const insert=db.prepare("INSERT INTO media_assets(tenant_id,asset_id,video_id,cut_version_id,asset_kind,"+
    "bucket,region,object_key,object_version_id,sha256,size_bytes,lifecycle_status,retention_locked,verified_at,"+
    "created_at,derived_from_asset_id,derivation_recipe_version) VALUES('test-a',?,?,?,?,'test','test',?,'test-v1',?,1024,'verified',0,1,1,?,?)")
  for(const [id,kind,parent] of [['TEST-source','source_video',null],['TEST-proxy','proxy_720p','TEST-source']])
    insert.run(id,videoId,cutVersionId,kind,id,sha256(id),parent,parent && 'test-v1')
  const {version}=await request(videos+'/cuts',{cutVersionId,version:1,stage:'fine_cut',sourceAssetId:'TEST-source',proxyAssetId:'TEST-proxy',designatedReviewerId:'review'})
  const {approvalId}=await request(videos+'/cuts/'+cutVersionId+'/approve',{version},200,'review')
  const {taskId}=await request(videos+'/publish-tasks',{approvalId,platform:'wechat_channels',accountId:scope.accountId},200,'review')
  const claim=await request('/publish-tasks/'+taskId+'/claim',{version:1},200,'review')
  const publication={actualPublisherId:'review',publishedAt:Date.parse('2026-12-16T12:00:00+08:00'),reason:'独立测试回执',platformPostId:'TEST-POST-1'}
  const {version:receiptVersion}=await request('/publish-tasks/'+taskId+'/receipt',{...publication,version:claim.version},200,'review')
  const preview=(page=report(),status=200,person='review',extra={})=>request(root+'/preview',{...scope,report:page,...extra},status,person)
  const submit=(body,status=200,key=randomUUID(),person='review')=>request(root+'/confirm',body,status,person,key)
  const prepare=async (page=report())=>{
    const result=await preview(page)
    const {previewId,fingerprint}=result
    return {result,body:{...scope,report:page,previewId,fingerprint,selections:[{index:0,videoId}]}}
  }
  const count=()=>db.prepare('SELECT count(*) n FROM performance_snapshots').get().n
  return {...env,preview,prepare,submit,count,publication,taskId,receiptVersion}
}

test('海豚明细按真实发布回执预览，核对后只写候选，单独入账，跨次取数不重复',async t=>{
  const {request,db,prepare,submit,count,preview}=await fixture(t)
  const {result,body}=await prepare()
  assert.equal(count(),0)
  const [row]=result.rows
  assert.equal(row.status,'matched')
  assert.equal(row.videoId,videoId)
  assert.equal(row.planId,plan)
  assert.equal(row.cashSpendFen,1000)
  assert.equal(row.wechatBeansFen,250)
  assert.equal(row.wechatBeansQty,25)
  assert.equal(row.clickUsers,10)
  assert.equal(row.clickTimes,11)
  assert.equal(row.platformAddUsers,2)
  assert.equal(row.platformAddTimes,3)
  assert.equal(row.paidPlays,null)
  assert.doesNotMatch(JSON.stringify(db.prepare("SELECT status FROM media_audit_events WHERE action='haitun.preview'").all()),/累计消耗|现金消耗|cashSpendFen|10\.00|TEST-POST-1/)
  const saved=await submit(body,200,'TEST-confirm')
  assert.deepEqual(await submit(body,200,'TEST-confirm'),saved)
  assert.equal(count(),1)
  const [snapshot]=saved.snapshots
  assert.equal(snapshot.stagingStatus,'candidate')
  assert.equal((await request(videos+'/performance',undefined,200,'review')).snapshots.length,0)
  const candidate=(await request('/imports/ad-candidates',undefined,200,'review')).snapshots[0]
  assert.equal(candidate.intake.capturedAt,new Date(body.report.capturedAt).toISOString())
  assert.equal(candidate.intake.source,source)
  assert.equal(candidate.intake.publishTaskId!=null,true)
  await request('/imports/ad-candidates/'+snapshot.snapshotId+'/confirm',{},200,'review')
  assert.equal((await request(videos+'/performance',undefined,200,'review')).snapshots[0].cashSpendFen,1000)
  const again=report()
  again.capturedAt='2026-12-17T16:10:00+08:00'
  assert.equal((await preview(again)).rows[0].status,'duplicate')
  await submit(body,409)
  assert.equal(count(),1)
})

test('拒绝无效账号、拍摄/剪辑/管理员、夹带凭据或 URL，预览与确认均再次核验资金权',async t=>{
  const {preview,submit,prepare,db,count}=await fixture(t)
  for(const person of ['admin','shoot','edit'])await preview(report(),403,person)
  await preview(report(),403,'review',{projectId:'not-permitted'})
  await preview(report(),403,'review',{accountId:'TEST-unknown'})
  for(const part of [{cookie:'abc'},{href:'https://example.invalid/'},{authorization:'test'}])await preview({...report(),...part},400)
  const other=report()
  other.rows[0][0]='TEST-another'
  await preview(other,403)
  const {body}=await prepare()
  await submit(body,403,'TEST-actor','edit')
  db.exec("UPDATE media_account_grants SET can_view_funds=0 WHERE account_id='TEST-wx'")
  await submit(body,403)
  assert.equal(count(),0)
})

test('修改报表、伪造预览、过期及回执变更均不落账',async t=>{
  const {prepare,submit,count,db,request,publication,taskId,receiptVersion}=await fixture(t)
  const {body}=await prepare()
  const changed=structuredClone(body)
  changed.report.rows[0][3]='TEST-CHANGED'
  await submit(changed,409)
  await submit({...body,fingerprint:'0'.repeat(64)},409)
  await submit({...body,previewId:randomUUID()},409)
  await submit({...body,selections:[{index:0,videoId:'TEST-other'}]},409)
  await request('/publish-tasks/'+taskId+'/receipt',{...publication,version:receiptVersion,platformPostId:'TEST-CORRECTED',reason:'更正作品编号'},200,'review')
  await submit(body,409)
  const fresh=await prepare(omit(report(),'平台作品ID'))
  db.exec("UPDATE media_audit_events SET created_at=1 WHERE action='haitun.preview'")
  await submit(fresh.body,409)
  assert.equal(count(),0)
})

test('缺少平台作品编号只可手选同账号已发布作品，缺稳定计划 ID 或拆分只观察，不用浏览推算付费播放',async t=>{
  const {prepare,submit,count,request}=await fixture(t)
  const observation=omit(report(),'被投号ID','计划ID','平台作品ID','素材ID')
  observation.headers.push('视频名称','发布时间','作者')
  observation.rows[0].push('测试标题','2026-12-16 12:00','测试作者')
  for(const page of [
    observation,omit(report(),'被投号ID'),
    omit(report(),'消耗现金金额','消耗微信豆金额','微信豆数量')
  ]) {
    const {body,result}=await prepare(page)
    assert.equal(result.rows[0].status,'blocked')
    await submit(body,409)
    assert.equal(count(),0)
  }
  const page=omit(report(),'平台作品ID','素材ID')
  const {body,result}=await prepare(page)
  assert.equal(result.rows[0].status,'manual')
  assert.equal(result.rows[0].videoId,null)
  await submit({...body,selections:[{index:0,videoId:null}]},400)
  await submit({...body,selections:[{index:0,videoId:'TEST-OTHER'}]},403)
  await submit(body)
  assert.equal(count(),1)
  const {snapshots:[candidate]}=await request('/imports/ad-candidates',undefined,200,'review')
  assert.equal(candidate.financial.cashSpendFen,1000)
  assert.equal(candidate.totalPlays,null)
  assert.equal(candidate.paidPlays,null)
})

test('重复勾选、同计划已在待核对或不同来源重叠时拒绝重复写入',async t=>{
  const {prepare,submit,request,count,preview}=await fixture(t)
  const {body}=await prepare()
  await submit({...body,selections:[...body.selections,...body.selections]},400)
  const from=Date.parse(day+'T00:00:00+08:00')
  await request('/imports/ad-candidates',{sourceKind:'manual_verified',rows:[{platform:'wechat_channels',accountId:scope.accountId,
    planId:plan,attributionLevel:'exact_video',videoId,businessDate:day,windowKind:'daily',windowStart:from,
    windowEnd:from+86400000,cashSpendFen:1500,wechatBeansFen:250}]},200,'review')
  assert.equal((await preview()).rows[0].status,'conflict')
  await submit(body,409)
  assert.equal(count(),1)
})

test('混投只能按计划单列，不能强行绑定作品；累计列表与纯汇总保持只读',async t=>{
  const {prepare,submit,request,count}=await fixture(t)
  const mixed=omit(report(),'平台作品ID','素材ID')
  mixed.headers.push('素材数量')
  mixed.rows[0].push('2')
  const {body,result}=await prepare(mixed)
  assert.equal(result.rows[0].status,'mixed')
  await submit(body,400)
  await submit({...body,selections:[{index:0,videoId:null}]})
  const [item]=(await request('/imports/ad-candidates',undefined,200,'review')).snapshots
  assert.equal(item.attributionLevel,'mixed_unattributed')
  assert.equal(item.videoId,null)
  await request('/imports/ad-candidates/'+item.snapshotId+'/confirm',{},200,'review')
  assert.equal((await request(videos+'/performance',undefined,200,'review')).snapshots.length,0)
  const cumulative=await prepare({...report(),report:'计划列表'})
  assert.equal(cumulative.result.rows[0].status,'blocked')
  await submit(cumulative.body,409)
  const summary=report()
  for (const key of ['rows','headers','totalRows']) delete summary[key]
  const only=await prepare({...summary,report:'加企微汇总'})
  assert.deepEqual(only.result.rows,[])
  await submit(only.body,400)
  assert.equal(count(),1)
})

test('按明确被投账号和唯一同源作品号关联，改回执即时解关联，内部编号、标题及计划证据不能代替平台作品号',async t=>{
  const {db,request,count,publication,taskId,receiptVersion}=await fixture(t)
  installObservationStore(db)
  const endpoint='/projects/project/lines/line/accounts/TEST-wx/haitun-observations'
  const put=async input=>{
    await request('/imports/haitun/observations',{...scope,report:input},200,'review')
    return (await request(endpoint,undefined,200,'review')).observations[0].rows[0]
  }
  const at=(minute,header,postId='TEST-POST-1')=>{
    const row=report()
    row.capturedAt='2026-12-17T15:'+minute+':00+08:00'
    row.headers[2]=header
    row.rows[0][2]=postId
    return row
  }
  for(const [i,name] of ['视频ID','海豚视频ID','关联计划ID'].entries()){
    const item=at(10+i,name)
    if(name==='关联计划ID')omit(item,'计划ID')
    if(name==='关联计划ID'){
      item.headers.push('发布时间','作者')
      item.rows[0].push('2026-12-16 12:00','测试作者')
    }
    const row=await put(item)
    assert.equal(row.linkedVideoId,null)
    assert.equal(row.linkStatus,'missing_id')
  }
  const payer=at(15,'平台作品ID')
  payer.headers[0]='投放号ID'
  assert.equal((await put(payer)).linkedVideoId,null)
  const mixed=at(16,'平台作品ID')
  mixed.headers.push('是否混投')
  mixed.rows[0].push('是')
  assert.equal((await put(mixed)).linkStatus,'mixed')
  const matched=await put(at(17,'平台作品ID'))
  assert.equal(matched.linkStatus,'linked')
  assert.equal(matched.linkedVideoId,videoId)
  const url=endpoint+'/'+matched.originKey
  const detail=await request(url,undefined,200,'review')
  assert.equal(detail.linkedVideoId,videoId)
  assert.deepEqual(detail.planIds,[plan])
  assert.equal(detail.history.length,1)
  assert.equal(detail.video.clickTimes,11)
  assert.equal(detail.video.platformAddTimes,3)
  await request('/publish-tasks/'+taskId+'/receipt',{...publication,version:receiptVersion,platformPostId:'TEST-CORRECTED',reason:'更正作品编号'},200,'review')
  const corrected=await request(url,undefined,200,'review')
  assert.equal(corrected.linkedVideoId,null)
  assert.equal(corrected.linkStatus,'unmatched')
  assert.equal(corrected.originKey,matched.originKey)
  assert.equal(count(),0)
})
