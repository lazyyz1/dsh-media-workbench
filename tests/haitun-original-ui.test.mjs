import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {desk,ready} from './support/workbench.mjs'
import {videoId,videos} from './support/media.mjs'
import {installObservationStore} from '../server/services/haitun-observations.mjs'
import {sourceRoute,statusOf,linkedCard,routeFor} from '../frontend/haitun.mjs'
import {today} from '../web/core/calendar.mjs'

const template=JSON.parse(readFileSync(new URL('../browser-helper/example.json',import.meta.url)))
const origin='ho1_'+'a'.repeat(32)+'_2_'+'b'.repeat(40)
const account={projectId:'project',businessLine:'line',accountId:'TEST-wx'}
const put='/media/api/v1/imports/haitun/observations'
function seed(db,id=account.accountId){
  db.prepare("INSERT INTO media_platform_accounts VALUES('test-a','wechat_channels',?)").run(id)
  db.prepare("INSERT INTO media_account_grants SELECT tenant_id,person_id,employment_epoch,grant_version,authz_version,project_id,business_line,?,can_view_funds,NULL,NULL FROM media_account_grants WHERE account_id='account'").run(id)
}
function report(){
  const day=today()
  const input=structuredClone(template)
  Object.assign(input,{day,capturedAt:new Date().toISOString(),accountId:account.accountId})
  input.headers.push('平台作品ID','关联计划ID','海豚视频ID')
  input.rows[0].push('TEST-STABLE','TEST-PLAN-A,TEST-PLAN-B','TEST-HAITUN')
  return input
}

test('Haitun source routes reject foreign accounts and never link mixed rows by title',()=>{
  const snapshot={me:{canViewFunds:true},db:{cards:[{id:videoId,workbench:{canViewFunds:true}}]},
    reports:{sources:[{enabled:true,key:account}]}}
  const url=routeFor(account,origin,today())
  assert.equal(sourceRoute(url,snapshot).originKey,origin)
  assert.equal(sourceRoute(url.replace('TEST-wx','TEST-other'),snapshot),undefined)
  assert.equal(sourceRoute(url+'/extra',snapshot),undefined)
  assert.equal(sourceRoute(url.replace(origin,'123'),snapshot),undefined)
  const row={linkedVideoId:videoId,linkStatus:'linked'}
  assert.equal(linkedCard(snapshot,row).id,videoId)
  for(const patch of [{linkStatus:'ambiguous'},{linkStatus:'unmatched'},{linkStatus:'missing_id'},{attributionLevel:'mixed_unattributed'}]){
    assert.notEqual(statusOf({...row,...patch}),'linked')
    assert.equal(linkedCard(snapshot,{...row,...patch}),undefined)
  }
  snapshot.me.canViewFunds=false
  assert.equal(sourceRoute(url,snapshot),undefined)
  assert.equal(linkedCard(snapshot,row),undefined)
})

async function mount(t,{second=false,withFilm=false}={}){
  const ui=await desk(t,'review',{extra:false})
  const {call,env,visit}=ui
  const {request,db}=env
  installObservationStore(db)
  seed(db)
  if(second)seed(db,'TEST-second')
  if(withFilm){
    await ready(env,{notes:false})
    const cut=(await request(videos+'/detail',undefined,200,'review')).latestCut
    const {approvalId}=await request(videos+'/cuts/'+cut.cutVersionId+'/approve',{version:cut.version},200,'review')
    const task=await request(videos+'/publish-tasks',{approvalId,platform:'wechat_channels',accountId:account.accountId},200,'review')
    const path='/publish-tasks/'+task.taskId
    const claimed=await request(path+'/claim',{version:1},200,'edit')
    await request(path+'/receipt',{version:claimed.version,actualPublisherId:'edit',reason:'测试平台回执',
      platformPostId:'TEST-STABLE',publishedAt:Date.now()-10000},200,'edit')
  }
  await call('Page.enable')
  await call('Page.addScriptToEvaluateOnNewDocument',{source:`
    window.traces=[]
    window.sample=${JSON.stringify(report())}
    window.harnessHaitun={
      open:async()=>{traces.push('open');return {ok:true}},
      disconnect:async()=>{traces.push('disconnect');return {ok:true}},
      sync:async ({day})=>{traces.push('sync-'+day);return window.output||{ok:true,report:sample}}
    }`})
  await visit('/ads#ads','.ht-sync')
  assert.equal(await ui.evaluate('typeof window.harnessHaitun?.sync'),'function')
  assert.deepEqual(await ui.evaluate('traces'),[])
  assert.ok(await ui.evaluate('document.querySelector(".ht-sync").textContent.includes("同步海豚")'))
  return ui
}
test('Haitun embedded sync writes once, re-reads, opens source and matched dossier without posting spend', {timeout:45000},async t=>{
  const {requests,evaluate,hit,until,viewport,errors,env}=await mount(t,{withFilm:true})
  await hit('button','打开海豚')
  await hit('button','断开')
  await hit('.ht-confirm button','取消')
  assert.deepEqual(await evaluate('traces'),['open'])
  await hit('button','断开')
  await hit('.ht-confirm button','确认断开')
  await hit('button','同步海豚')
  await until('!!document.querySelector("button.cardmain")')
  assert.deepEqual(await evaluate('traces'),['open','disconnect','sync-'+today()])
  assert.equal(requests.filter(path=>path===put).length,1)
  assert.equal(env.db.prepare('SELECT count(*) n FROM performance_snapshots').get().n,0)
  assert.ok(await evaluate('document.querySelector(".cardmain").innerText.includes("已匹配作品")'))
  await hit('button.cardmain')
  await until('!!document.querySelector(".ht-archive .ht-title")').catch(async e=>{
    assert.fail(JSON.stringify({error:e.message,location:await evaluate('location.hash'),ui:await evaluate('document.body.innerText.slice(0,300)'),errors,requests:requests.slice(-4)}))
  })
  assert.ok(await evaluate('document.body.innerText.includes("TEST-PLAN-A") && document.body.innerText.includes("TEST-PLAN-B")'))
  assert.equal(await evaluate('document.body.innerText.includes("核对投放来源")'),false)
  await viewport(375,812)
  assert.ok(await evaluate('document.documentElement.scrollWidth<=innerWidth'))
  await hit('.ht-actions a')
  await until('!!document.querySelector(".vx-body .ht-linked [data-haitun-row]")')
  assert.ok(await evaluate('document.querySelector(".ht-linked").innerText.includes("12.50")'))
  await evaluate('location.hash="#video"')
  await until('!!document.querySelector(".ht-sources .ht-source-row")')
  await hit('.ht-sources .ht-source-row')
  await until('!!document.querySelector(".ht-archive .ht-title")')
  assert.deepEqual(errors,[])
})
test('Haitun login, mismatched day, missing rows, and credentials are rejected before any save',async t=>{
  const {requests,hit,until,evaluate}=await mount(t,{second:true})
  await hit('button','同步海豚')
  await until('document.querySelector(".ht-sync [role=alert]")?.textContent.includes("选择")')
  assert.deepEqual(await evaluate('traces'),[])
  await evaluate(`(()=>{const s=document.querySelector('[aria-label=本次同步账号]');s.selectedIndex=1;
    s.dispatchEvent(new Event('change',{bubbles:true}))})()`)
  for (const [answer,hint] of [
    ['{ok:false,code:"LOGIN_REQUIRED",message:"请在海豚完成登录。"}','登录'],
    ['{ok:true,report:{...sample,day:"2020-01-01"}}','日期'],
    ['{ok:true,report:{...sample,totalRows:2}}','完整'],
    ['{ok:true,report:{...sample,summary:"https://example.invalid"}}','登录信息']
  ]){
    await evaluate('window.output='+answer)
    await hit('button','同步海豚')
    await until('document.querySelector(".ht-sync [role=alert]")?.innerText.includes('+JSON.stringify(hint)+')')
  }
  assert.equal(await evaluate('traces.length'),4)
  assert.equal(requests.filter(path=>path===put).length,0)
  assert.equal(await evaluate('document.body.innerText.includes("安装插件")'),false)
})
test('ordinary browser keeps manual input without extension installation guidance',async t=>{
  const {visit,hit,evaluate,until}=await desk(t,'review',{extra:false})
  await visit('/ads#ads','.ht-sync')
  await hit('button','从海豚取数')
  await until('!!document.querySelector(".manual-daily")')
  assert.equal(await evaluate('/加载已解压|开发者模式|安装插件|manifest[.]json/.test(document.body.textContent)'),false)
})

test('source-only video rows remain queryable without guessing an internal record from the title',async t=>{
  const {requests,hit,evaluate,until,viewport,errors}=await mount(t)
  await viewport(390,844)
  await evaluate(`window.sample=${JSON.stringify({...template,day:today(),capturedAt:new Date().toISOString()})}`)
  await hit('button','同步海豚')
  await until('!!document.querySelector(".cardmain")')
  assert.ok(await evaluate('document.documentElement.scrollWidth<=innerWidth'))
  await hit('.x-bars button')
  await until('document.querySelector(".ht-title .ht-status")?.textContent.includes("缺少作品标识")')
  const hash=await evaluate('location.hash')
  assert.match(hash,/^#haitun\/project\/line\/TEST-wx\/ho1_/)
  assert.equal(await evaluate('!!document.querySelector(".ht-actions a")'),false)
  await hit('.ht-archive > a')
  await until('!!document.querySelector(".cardmain")')
  await hit('.adcard .hero')
  await until('!!document.querySelector(".ht-archive .ht-title")')
  assert.equal(await evaluate('location.hash'),hash)
  assert.equal(requests.filter(p=>p===put).length,1)
  assert.deepEqual(errors,[])
})

test('单计划来源提交后定位到同日待核对记录，确认前不直接入账',async t=>{
  const {hit,evaluate,until,env}=await mount(t,{withFilm:true})
  const data={...report(),headers:['被投号ID','计划ID','平台作品ID','素材ID','消耗金额','消耗现金金额','消耗微信豆金额','微信豆数量','浏览数','组件点击次数','组件点击人数','成功添加通讯录人数','成功添加通讯录次数'],
    rows:[['TEST-wx','199987654321098765','TEST-STABLE','TEST-CREATIVE-1','12.50','10.00','2.50','25','300','11','10','2','3']]}
  await evaluate('window.sample='+JSON.stringify(data))
  await hit('button','同步海豚')
  await hit('.adcard .cardmain')
  await hit('.ht-actions button','核对投放来源')
  await hit('dialog button','核对发布记录')
  await until('document.querySelector("dialog select[aria-label=选择发布记录]")?.value==='+JSON.stringify(videoId))
  await hit('dialog button','提交核对')
  await until('!document.querySelector("dialog[open]")')
  await until('document.querySelector(".reel-caption button")?.textContent.includes("1 条投放数据需要核对")')
  assert.equal(await evaluate('document.querySelector("[aria-label=日报日期]").value'),today())
  assert.equal(await evaluate('document.querySelector("[aria-label=数据来源]").value'),'ledger')
  const read=async()=>(await env.request('/imports/ad-candidates',undefined,200,'review')).snapshots
  assert.deepEqual((await read()).map(r=>[r.videoId,r.stagingStatus]),[[videoId,'candidate']])
  await hit('.reel-caption button')
  await hit('dialog button','确认入账')
  await until('!document.querySelector("dialog[open]")&&!document.querySelector(".reel-caption button")')
  assert.deepEqual((await read()).map(r=>[r.videoId,r.stagingStatus,r.financial.cashSpendFen,r.financial.wechatBeansFen]),[[videoId,'confirmed',1000,250]])
  assert.ok(await evaluate('document.querySelector(".statbox").textContent.includes("12.50")'))
})
