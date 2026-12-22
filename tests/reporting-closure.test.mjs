import test from 'node:test'
import assert from 'node:assert/strict'
import {mediaFixture,videoId,videos} from './support/media.mjs'
import {desk,ready} from './support/workbench.mjs'
import {organicReports} from '../server/services/performance.mjs'
import {today,shift} from '../web/core/calendar.mjs'
import {lastUpdate,reviewFocus} from '../web/ads/summary.mjs'
import {salesRows} from '../web/ads/reporting.mjs'
import {preparedRows} from '../web/ads/imports.mjs'
import {sha256} from '../shared/contracts/office-identity-v1.mjs'

const account={platform:'douyin',accountId:'account'}
const candidatePath='/imports/ad-candidates',organicPath=videos+'/organic-reports'
const context={tenant:'test-a',actor:{tenantId:'test-a',personId:'review',employmentEpoch:1,authzVersion:1,grantVersion:1}}
function report(extra={}){
  const day=today(),from=Date.parse(day+'T00:00:00+08:00')
  return {...account,videoId,planId:'TEST-PLAN-101',businessDate:day,attributionLevel:'exact_video',
    windowStart:from,windowEnd:from+86400000,windowKind:'daily',cashSpendFen:580,platformAddUsers:4,...extra}
}
function enable(env){env.db.exec("UPDATE media_account_grants SET can_view_funds=1 WHERE person_id='review'")}
async function publish(env){
  const {request,cut}=env
  await ready(env,{notes:false})
  const {latestCut}=await request(videos+'/detail',undefined,200,'review')
  const {approvalId}=await request(videos+'/cuts/'+cut.cutVersionId+'/approve',{version:latestCut.version},200,'review')
  const {taskId}=await request(videos+'/publish-tasks',{...account,approvalId},200,'review')
  const task='/publish-tasks/'+taskId
  const {version}=await request(task+'/claim',{version:1},200,'review')
  await request(task+'/receipt',{version,actualPublisherId:'review',publishedAt:Date.now()-86400000,
    reason:'核对发布',platformPostId:'TEST-POST'},200,'review')
}
test('未发布、错误日期、无证据截图禁止按新方式入账，历史补录可追溯，旧收据仍可查',async t=>{
  const env=await mediaFixture(t)
  enable(env)
  const {request,db}=env
  const insert=(intake,status,rows=[report()],sourceKind='manual_verified')=>
    request(candidatePath,{sourceKind,rows,intake},status,'review')
  assert.equal((await insert({mode:'published'},409)).error,'PUBLISHED_RECEIPT_REQUIRED')
  await insert({mode:'historical'},400)
  await insert({mode:'historical',sourceRef:'13800000000'},400)
  const origin={mode:'historical',sourceRef:'TEST-ARCHIVE-1'}
  await insert(origin,400,[report({windowStart:2})])
  await insert(origin,400,[report()],'vlm_screenshot')
  await insert({...origin,evidence:'local_image'},400)
  assert.equal(db.prepare('SELECT count(*) n FROM performance_snapshots').get().n,0)
  const {snapshots}=await insert({...origin,evidence:'local_image',fileSha256:sha256('local-img')},200)
  await request(candidatePath+'/'+snapshots[0].snapshotId+'/confirm',{},200,'review')
  const [s]=(await request(candidatePath,undefined,200,'review')).snapshots
  assert.equal(s.intake.sourceRefHash,sha256(origin.sourceRef))
  assert.equal(s.intake.fileSha256,sha256('local-img'))
  assert.equal(s.intake.mode,'historical')
  await insert(undefined,200,[report({planId:'TEST-LEGACY'})])
  assert.equal((await request(candidatePath,undefined,200,'review')).snapshots[0].intake,null)
})
test('已发布账号可发起有来源汇总，重复、越权或带个人列的批次整批回滚，自然流核对独立于计划',async t=>{
  const env=await mediaFixture(t)
  enable(env)
  const {request,db,control}=env
  const info=(status=200,who='review')=>request(videos+'/insights',undefined,status,who)
  for(const who of ['shoot','edit','admin'])await info(403,who)
  control.status='UNAVAILABLE'
  await info(503)
  control.status='VALID'
  const entry={...account,businessDate:today(),sourceRef:'TEST-ORGANIC-2026',organicPlays:132,play3sCount:0,playCompleteCount:null}
  await request(organicPath,entry,409,'review')
  await publish(env)
  const {snapshots}=await request(candidatePath,{sourceKind:'manual_verified',rows:[report()],intake:{mode:'published'}},200,'review')
  await request(candidatePath+'/'+snapshots[0].snapshotId+'/confirm',{},200,'review')
  const prior=await request(videos+'/performance',undefined,200,'review')
  const code='TEST-LINK-01'
  await request(videos+'/short-links',{...account,trackingCode:code},200,'review')
  const sales={trackingCode:code,businessDate:today(),sourceRef:'TEST-FEEDBACK-1',platformAdds:4,netNewLeads:3,validConsults:0,closedDeals:null}
  const batch=(rows,status=200,who='review')=>request(videos+'/sales-reports',{rows},status,who)
  await batch([sales,{...sales,sourceRef:'TEST-FEEDBACK-2',customerName:'模拟客户'}],400)
  await batch([sales,sales],409)
  assert.equal((await info()).feedback.length,0)
  await batch([{...sales,sourceRef:'https://example.invalid/anything'}],400)
  await batch([sales],403,'edit')
  await batch([sales,{...sales,sourceRef:'TEST-FEEDBACK-2',businessDate:shift(today(),-1)}])
  await batch([sales],409)
  const data=await info()
  assert.equal(data.feedback.length,2)
  assert.equal(data.feedback[0].trackingCode,code)
  assert.equal(data.feedback[0].sourceRefHash,sha256(sales.sourceRef))
  assert.equal(data.feedback[0].validConsults,0)
  assert.equal(data.feedback[0].closedDeals,null)
  assert.doesNotMatch(JSON.stringify(data),/TEST-FEEDBACK|customerName|模拟客户/)
  const first=await request(organicPath,entry,200,'review','TEST-ORGANIC')
  assert.deepEqual(await request(organicPath,entry,200,'review','TEST-ORGANIC'),first)
  await request(organicPath,entry,409,'review')
  await request(organicPath+'/'+first.reportId+'/reject',{},200,'review')
  await request(organicPath+'/'+first.reportId+'/confirm',{},409,'review')
  await request(organicPath,{...entry,playCompleteCount:170},400,'review')
  const {reportId}=await request(organicPath,{...entry,sourceRef:'TEST-REV'},200,'review')
  assert.deepEqual(organicReports({...context,db},videoId),[])
  await request(organicPath+'/'+reportId+'/confirm',{},403,'shoot')
  await request(organicPath+'/'+reportId+'/confirm',{},200,'review')
  const [verified]=organicReports({...context,db},videoId)
  assert.equal(verified.organicPlays,132)
  assert.equal(verified.play3sCount,0)
  assert.equal(verified.playCompleteCount,null)
  assert.equal(verified.sourceRefHash,sha256('TEST-REV'))
  assert.deepEqual(await request(videos+'/performance',undefined,200,'review'),prior)
  db.exec("UPDATE media_account_grants SET can_view_funds=0")
  assert.deepEqual(organicReports({...context,db},videoId),[])
  await info(403)
})
test('增量只取最近一次已确认的单片日报，导入拒绝额外客户列和无回执的默认归因',()=>{
  const a={...report(),stagingStatus:'confirmed',confirmedAt:2,financial:{cashSpendFen:580,direction:'debit'}}
  const b={...a,confirmedAt:4,platformAddUsers:0}
  const mixed={...a,confirmedAt:5,attributionLevel:'mixed_unattributed'}
  assert.equal(lastUpdate([a,mixed],today(),today()),null)
  assert.deepEqual(lastUpdate([a,mixed,b],today(),today()),{at:4,count:1,cash:580,plays:null,adds:0})
  assert.equal(reviewFocus([a],{items:[{id:videoId,clicks:40,adds:0}]}).id,videoId)
  assert.throws(()=>salesRows('追踪码,数据日期,来源编号,平台添加,净客资,有效咨询,成交,姓名\nTEST,2026-01-01,TEST,3,2,1,0,模拟客户',[]))
  const csv='平台,账号ID,计划编号,片号,数据日期,现金消耗\n抖音,account,TEST-1,'+videoId+','+today()+',23.41'
  const videos=[{videoId,canViewFunds:true,publishTasks:[]}]
  assert.throws(()=>preparedRows(csv,'haitun_csv',videos,'published'),/回执/)
  assert.equal(preparedRows(csv,'haitun_csv',videos,'historical')[0].windowKind,'daily')
  assert.throws(()=>preparedRows(csv.replace('23.41','=3+2'),'haitun_csv',videos,'historical'),/公式/)
})
test('真实浏览器核对单片销售反馈、自然流、日期切换与小屏', {timeout:45000},async t=>{
  const {env,visit,tab,hit,until,evaluate,errors,viewport,fit}=await desk(t,'review',{extra:false})
  await publish(env)
  await visit('#dossier/'+videoId,'.vx-tabs')
  await hit('.vx-tabs button','投流数据')
  await hit('button','查看追踪码与反馈')
  const open=label=>hit('summary',label)
  const submit=label=>hit('button',label)
  const fill=(key,values)=>evaluate('(()=>{const form=document.querySelector("[name='+key+']").form;'+
    'for(const [k,v] of Object.entries('+JSON.stringify(values)+'))form.elements[k].value=v})()')
  await open('新建追踪码')
  await fill('trackingCode',{trackingCode:'TEST-NEW-CODE'})
  await submit('保存追踪码')
  await until('!!document.querySelector("select[name=trackingCode]")')
  await open('录入匿名销售反馈')
  await fill('netNewLeads',{sourceRef:'TEST-REPORT',netNewLeads:'8',validConsults:'0',businessDate:shift(today(),-1)})
  await submit('保存匿名反馈')
  await until('!!document.querySelector("[data-sale]")')
  assert.deepEqual(await evaluate('[...document.querySelectorAll("[data-sale] dd")].map(n=>n.textContent)'),['8','0','—'])
  await tab('film-today')
  await until('!document.querySelector("[data-sale]") && !!document.querySelector(".vx-box [data-action=film-today][aria-pressed=true]")')
  await tab('film-week')
  await until('!!document.querySelector("[data-sale]")')
  await open('补录自然流日报')
  await fill('organicPlays',{organicPlays:'128',play3sCount:'110',sourceRef:'TEST-ORGANIC'})
  await submit('提交自然流核对')
  await submit('确认自然流')
  await until('[...document.querySelectorAll(".vx-calc")].some(n=>n.innerText.includes("已确认") && n.innerText.includes("自然播放 128"))')
  assert.equal((await env.request(videos+'/insights',undefined,200,'review')).organic[0].stagingStatus,'confirmed')
  for(const width of [390,1440]){
    await viewport(width,850)
    await fit('report '+width)
    assert.ok(await evaluate('[...document.querySelectorAll(".vx-box,.vx-calc")].every(n=>n.scrollWidth<=n.clientWidth)'))
  }
  assert.deepEqual(errors,[])
})

