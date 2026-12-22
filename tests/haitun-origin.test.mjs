import assert from 'node:assert/strict'
import test from 'node:test'
import {readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {installObservationStore,openHaitunArchive} from '../server/services/haitun-observations.mjs'
import {parseHaitunPage,normalizedHaitunReport} from '../shared/parsers/haitun-page.mjs'
import {mediaFixture} from './support/media.mjs'

const sample=JSON.parse(readFileSync(new URL('../browser-helper/example.json',import.meta.url)))
const scope={projectId:'project',businessLine:'line',accountId:'TEST-wx'}
const route='/projects/project/lines/line/accounts/TEST-wx/haitun-observations'
function page(day=17,extra={}){
  return {...sample,day:'2026-12-'+day,capturedAt:'2026-12-'+day+'T12:00:00+08:00',
    headers:[...sample.headers,...Object.keys(extra)],rows:[[...sample.rows[0],...Object.values(extra)]]}
}
async function init(t){
  const env=await mediaFixture(t)
  const {db,request}=env
  db.exec("INSERT INTO media_platform_accounts VALUES('test-a','wechat_channels','TEST-wx');"+
    "UPDATE media_account_grants SET can_view_funds=1;"+
    "INSERT INTO media_account_grants SELECT tenant_id,person_id,employment_epoch,grant_version,authz_version,project_id,business_line,'TEST-wx',1,NULL,NULL FROM media_account_grants WHERE account_id='account';"+
    "UPDATE media_role_grants SET role='ops' WHERE person_id='other'")
  installObservationStore(db)
  const save=(report,status=200)=>request('/imports/haitun/observations',{...scope,report},status,'review')
  const list=(who='review')=>request(route,undefined,200,who)
  const origin=(key,status=200,who='review')=>request(route+'/'+key,undefined,status,who)
  const latest=async()=> (await list()).observations[0].rows[0]
  const link=(observationId,planId,status=200)=>request('/imports/haitun/associate',{...scope,observationId,
    index:0,planId,singleCreative:true,sourceRef:'TEST-PROOF'},status,'review')
  return {...env,save,list,origin,latest,link}
}

test('关联计划和海豚内部视频号仅是来源依据，保留多计划、混投、长 ID 列表，歧义列不能充当作品号',()=>{
  const plans=Array.from({length:28},(_,i)=>'1797868800_'+(1000000+i))
  const data=page(17,{'海豚视频ID':'HT-video-1','关联计划ID':plans.join(','),'视频ID':'unknown','是否混投':'是'})
  const parsed=parseHaitunPage(data)
  assert.deepEqual(parsed.rows[0].planIds,plans)
  assert.equal(parsed.rows[0].platformPostId,null)
  assert.equal(parsed.rows[0].planId,null)
  assert.equal(parsed.rows[0].haitunVideoId,'HT-video-1')
  assert.equal(parsed.rows[0].attributionLevel,'mixed_unattributed')
  assert.equal(parseHaitunPage(normalizedHaitunReport(parsed)).sourceFingerprint,parsed.sourceFingerprint)
  for(const invalid of ['a,a','a,,b','a,https://example.invalid/test','13800138000','a,token-private','=.1']){
    assert.throws(()=>parseHaitunPage(page(17,{'关联计划ID':invalid})))
  }
})

test('每个未识别观察独立保留，标题、时间、作者和计划号都不能跨天并片或自动记账',async t=>{
  const {save,list,latest,origin,link,db}=await init(t)
  const proof='1797868800_1000002'
  const first=await save(page(17,{'关联计划ID':proof}))
  const a=await latest()
  assert.match(a.originKey,/^ho1_[a-z0-9_]+$/)
  assert.equal(a.linkedVideoId,null)
  assert.equal(a.linkStatus,'missing_id')
  assert.deepEqual(a.planIds,[proof])
  await link(first.observationId,'TEST-wrong',400)
  await link(first.observationId,proof)
  const saved=await origin(a.originKey)
  assert.equal(saved.video.manualPlanId,proof)
  assert.equal(saved.video.accountId,null)
  assert.equal(saved.video.spendFen,1250)
  await save(page(18,{'关联计划ID':proof}))
  const b=await latest()
  assert.notEqual(a.sourceVideoKey,b.sourceVideoKey)
  assert.equal((await origin(b.originKey)).history.length,1)
  assert.equal((await origin(a.originKey)).history.length,1)
  await origin(a.originKey.slice(0,-1)+(a.originKey.endsWith('a')?'b':'a'),404)
  await origin(a.originKey,404,'other')
  await origin(a.originKey,403,'shoot')
  assert.deepEqual((await list('other')).observations,[])
  await save(page(19,{'关联计划ID':proof+',1797868800_1000003','是否混投':'是'}))
  const mixed=await latest()
  assert.equal(mixed.linkStatus,'mixed')
  assert.equal(mixed.linkedVideoId,null)
  assert.equal(mixed.planIds.length,2)
  await link((await origin(mixed.originKey)).observationId,proof,400)
  assert.equal(db.prepare('SELECT count(*) n FROM financial_metrics').get().n,0)
  assert.equal(db.prepare('SELECT count(*) n FROM performance_snapshots').get().n,0)
})

test('本机仅保存海豚规范投影。重启、跨身份、跨实例命名空间、撤权、篡改及审计回滚',async t=>{
  const first=await init(t),second=await init(t)
  const config={path:join(first.root,'origins.sqlite'),namespace:'local-test'}
  const a=openHaitunArchive(first.db,config)
  const report=page(17,{'海豚视频ID':'HT-ONE','关联计划ID':'1797868800_1000001'})
  const initial=await first.save(report)
  const old=await first.latest()
  assert.equal((await first.list()).sourceOnly,true)
  await first.link(initial.observationId,'1797868800_1000001')
  first.db.exec("CREATE TEMP TRIGGER audit_failure BEFORE INSERT ON media_audit_events WHEN NEW.action='haitun.observe' BEGIN SELECT RAISE(ABORT,'fail'); END")
  await first.save(page(18,{'海豚视频ID':'HT-ONE'}),503)
  first.db.exec('DROP TRIGGER audit_failure')
  a()
  const source=new DatabaseSync(config.path,{readOnly:true})
  assert.deepEqual(source.prepare("SELECT name FROM sqlite_schema WHERE type='table' ORDER BY name").all().map(s=>s.name),['pages','proof'])
  assert.equal(source.prepare('SELECT count(*) n FROM pages').get().n,1)
  source.close()
  const contents=readFileSync(config.path).toString('utf8')
  assert.doesNotMatch(contents,/TEST-wx|test-a|media_principals|media_sessions|demo-main|demo-shipin|project|TEST-PROOF|Bearer|password|cookie/i)
  const closeOther=openHaitunArchive(second.db,{...config,namespace:'unrelated'})
  assert.deepEqual((await second.list()).observations,[])
  await second.origin(old.originKey,404)
  closeOther()
  const close=openHaitunArchive(second.db,config)
  assert.equal((await second.latest()).originKey,old.originKey)
  assert.equal((await second.save(report)).duplicate,true)
  assert.equal((await second.origin(old.originKey)).video.manualPlanId,'1797868800_1000001')
  await second.origin(old.originKey,404,'other')
  await second.save(page(18,{'海豚视频ID':'HT-ONE'}))
  const next=await second.latest()
  assert.notEqual(next.originKey,old.originKey)
  assert.equal(next.sourceVideoKey,old.sourceVideoKey)
  assert.equal((await second.origin(old.originKey)).history.length,2)
  await second.save(page(19,{'海豚视频ID':'HT-DIFFERENT'}))
  assert.equal((await second.origin(old.originKey)).history.length,2)
  await second.request('/imports/haitun/confirm',{},403,'review')
  assert.equal(second.db.prepare('SELECT count(*) n FROM performance_snapshots').get().n,0)
  second.db.exec("UPDATE ht_source.pages SET report_json='{}' WHERE business_date='2026-12-17'")
  await second.origin(old.originKey,409)
  second.db.exec("UPDATE media_account_grants SET can_view_funds=0 WHERE person_id='review'")
  await second.origin(old.originKey,403)
  close()
})

test('本机归档拒绝打开其他数据库或使用相对路径',async t=>{
  const {db,root}=await init(t)
  const file=join(root,'not-haitun.db')
  writeFileSync(file,'TEST-DO-NOT-REPLACE')
  assert.throws(()=>openHaitunArchive(db,{path:file,namespace:'test'}))
  assert.equal(readFileSync(file,'utf8'),'TEST-DO-NOT-REPLACE')
  assert.throws(()=>openHaitunArchive(db,{path:'local.sqlite',namespace:'test'}))
  const payment=new DatabaseSync(join(root,'payment.sqlite'))
  try{assert.throws(()=>openHaitunArchive(payment,{path:join(root,'origin.sqlite'),namespace:'test'}))}
  finally{payment.close()}
})

