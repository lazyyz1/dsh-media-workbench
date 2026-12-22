import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {mediaFixture} from './support/media.mjs'
import {installObservationStore} from '../server/services/haitun-observations.mjs'
import {parseHaitunText} from '../shared/parsers/haitun-visible.mjs'
import {parseHaitunPage} from '../shared/parsers/haitun-page.mjs'

const scope={projectId:'project',businessLine:'line',accountId:'TEST-wx'}
const endpoint='/projects/project/lines/line/accounts/TEST-wx/haitun-observations'
const report=JSON.parse(readFileSync(new URL('../browser-helper/example.json',import.meta.url)))
const save='/imports/haitun/observations',link='/imports/haitun/associate'
async function fixture(t){
  const env=await mediaFixture(t)
  const {db,request}=env
  db.exec("INSERT INTO media_platform_accounts VALUES('test-a','wechat_channels','TEST-wx');"+
    "UPDATE media_account_grants SET can_view_funds=1;"+
    "INSERT INTO media_account_grants SELECT tenant_id,person_id,employment_epoch,grant_version,authz_version,project_id,business_line,'TEST-wx',1,NULL,NULL FROM media_account_grants WHERE account_id='account';"+
    "UPDATE media_role_grants SET role='ops' WHERE person_id='other'")
  const read=(code=200,who='review')=>request(endpoint,undefined,code,who)
  const put=(r=report,code=200,key)=>request(save,{...scope,report:r},code,'review',key)
  return {...env,read,put}
}
test('海豚观察表由 005 正式迁移提供，读取与写入均需实时权限，按人、任期与账号隔离',async t=>{
  const {read,put,request,db,control}=await fixture(t)
  assert.deepEqual(await read(),{enabled:true,sourceOnly:false,observations:[]})
  assert.equal(installObservationStore(db),false)
  for(const who of ['shoot','edit','admin']){
    await read(403,who)
    await request(save,{...scope,report},403,who)
  }
  control.status='UNAVAILABLE'
  await read(503)
  control.status='VALID'
  const first=await put(report,200,'OBS-1')
  assert.deepEqual(await put(report,200,'OBS-1'),first)
  assert.equal((await put()).duplicate,true)
  const result=await read()
  assert.equal(result.observations[0].summary.cashSpendFen,1000)
  assert.equal(result.observations[0].rows[0].planId,null)
  assert.equal((await read(200,'other')).observations.length,0)
  await request(endpoint.replace('TEST-wx','account'),undefined,403,'review')
  await put({...report,accountId:'other'},403)
  db.exec("UPDATE media_account_grants SET can_view_funds=0 WHERE person_id='review'")
  await read(403)
  assert.equal(db.prepare('SELECT count(*) n FROM performance_snapshots').get().n,0)
  assert.doesNotMatch(JSON.stringify(db.prepare("SELECT status FROM media_audit_events WHERE action LIKE 'haitun.%'").all()),
    /演示片|cashSpendFen|累计消耗|10\.00|测试作者/)
})
test('迟到和不完整的结果不覆盖，补证据不改变原观察且不能绕过入账核对',async t=>{
  const {read,put,request,db}=await fixture(t)
  installObservationStore(db)
  const {observationId}=await put()
  const proof={...scope,observationId,index:0,planId:'1797868800_1000001',singleCreative:true,sourceRef:'TEST-APPROVAL'}
  await request(link,{...proof,singleCreative:false},400,'review')
  await request(link,{...proof,sourceRef:'https://example.invalid/test'},400,'review')
  await request(link,proof,404,'other')
  const {report:linked}=await request(link,proof,200,'review')
  const page=parseHaitunPage(linked)
  assert.equal(page.rows[0].planId,proof.planId)
  assert.equal(page.rows[0].accountId,scope.accountId)
  const preview=await request('/imports/haitun/preview',{...scope,report:linked},200,'review')
  assert.equal(preview.rows[0].status,'blocked')
  assert.equal(preview.rows[0].reason,'PUBLISHED_RECEIPT_REQUIRED')
  await request(link,{...proof,planId:'TEST-WRONG'},409,'review')
  const changes=structuredClone(report)
  changes.rows[0][0]='修正标题'
  await put({...changes,capturedAt:'2026-12-17T06:00:00.000Z'},409)
  await put({...report,totalRows:2},400)
  const first=(await read()).observations[0]
  assert.equal(first.rows[0].planId,null)
  assert.equal(first.links[0].planId,proof.planId)
  await put({...changes,capturedAt:'2026-12-17T10:20:00.123Z'})
  assert.equal((await read()).observations[0].rows[0].title,'修正标题')
  assert.equal(db.prepare('SELECT count(*) n FROM performance_snapshots').get().n,0)
  assert.equal(db.prepare('SELECT count(*) n FROM financial_metrics').get().n,0)
})
test('普通剪贴板总表和卡片可独立交给解析器，拒绝缺页、夹带链接和只抄标题消耗',()=>{
  const text=report.summary+'\n视频计划\n共 1 条\n演示片\n2026-12-16 10:00:00\n测试作者\n￥12.50\n更多\n加企微\n'+report.summary
  assert.equal(parseHaitunPage(parseHaitunText(text,{...report,totalRows:1})).rows.length,1)
  assert.equal(parseHaitunText(report.summary,{...report,totalRows:undefined}).report,'加企微汇总')
  for(const raw of [text.replace('共 1 条','共 2 条'),text.replace('￥12.50\n更多','￥0.01\n更多'),
    text.slice(0,text.lastIndexOf('更多')),text+' https://example.invalid/test'])
    assert.throws(()=>parseHaitunText(raw,report))
})

test('加企微混排的流量点、点击数与直播预约不冒充微信豆、组件点击或添加人数',()=>{
  const summary=['累计消耗金额','￥12.50','消耗微信豆金额','￥2.50','消耗现金金额','10.00元',
    '关注成本','￥4.14','浏览数','300','关注数','0','点击数','800','点赞数','9','转发数','0','评论数','3',
    '支付流量点','250 点','退款流量点','0.00','补贴流量点','30点','直播预约人数','32',
    '直播预约成本','￥3.00','组件点击次数','11','组件点击人数','10','成功添加通讯录次数','3',
    '成功添加通讯录人数','2','成功添加通讯录成本','￥6.25'].join('\n')
  const text=summary+'\n视频计划\n共 1 条\n演示片\n2026-12-16 10:00:00\n测试作者\n图标\n消耗\n￥12.50\n订单数\n1\n备注：\n更多\n加企微\n'+summary
  for(const data of [parseHaitunText(text,report),{...report,summary}]){
    const page=parseHaitunPage(data)
    assert.deepEqual([page.summary.spendFen,page.summary.wechatBeansFen,page.summary.wechatBeansQty],[1250,250,null])
    assert.deepEqual([page.summary.clickUsers,page.summary.clickTimes,page.summary.platformAddUsers],[10,11,2])
    assert.ok(!JSON.stringify(page).includes('流量点'))
  }
})

