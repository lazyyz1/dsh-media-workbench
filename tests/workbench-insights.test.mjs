import assert from 'node:assert/strict'
import test from 'node:test'
import {breakdown,cashPerAdd,yuanToFen} from '../web/ads/insights.mjs'
import {splitDrafts} from '../web/schedule/intake.mjs'
import {desk} from './support/workbench.mjs'
import {today} from '../web/core/calendar.mjs'
import {videoId} from './support/media.mjs'

test('only comparable confirmed film reports affect ranking, cash and click conversion',()=>{
  const day=today()
  const one={businessDate:day,videoId:'TEST-1',stagingStatus:'confirmed',windowKind:'daily',attributionLevel:'exact_video',
    platformAddUsers:3,clickUsers:12,totalPlays:90,financial:{cashSpendFen:101,direction:'debit'}}
  const stats=breakdown([one,...[{windowKind:'cumulative'},{attributionLevel:'mixed_unattributed'},{stagingStatus:'candidate'},
    {stagingStatus:'conflict_halted'},{businessDate:'2001-01-01'}].map(x=>({...one,...x}))],day,day)
  assert.equal(stats.count,1)
  assert.deepEqual([stats.cost,stats.rate,stats.items.length,stats.organic],[34,'25.0%',1,null])
  for(const row of [{...one,platformAddUsers:0},{...one,financial:null},{...one,financial:{direction:'credit',cashSpendFen:50}}])
    assert.equal(cashPerAdd([row]),null)
  assert.equal(cashPerAdd([{...one,financial:{direction:'debit',cashSpendFen:0}}]),0)
  assert.equal(yuanToFen('0.29'),29)
  for(const value of ['1.202','-2','1e3','99999999999999.99'])assert.throws(()=>yuanToFen(value))
})
test('split local scripts, flag duplicates and refuse credentials before upload',()=>{
  const items=splitDrafts('标题：试稿\n口播：讨论教育\n---\n标题：试稿\n口播：讨论教育')
  assert.equal(items.length,2)
  assert.equal(items[1].duplicate,true)
  assert.throws(()=>splitDrafts('标题：片子\n口播：https://example.invalid/test'))
})
test('archived shell: non-financial manager can use creative tools with no financial request', {timeout:25000},async t=>{
  const {env,visit,tab,hit,requests,until,evaluate}=await desk(t,'review',{extra:false,archivedWeb:true})
  env.db.exec("UPDATE media_role_grants SET role='ops' WHERE person_id='review';UPDATE media_account_grants SET can_view_funds=0")
  await visit('','.schedule')
  await hit('[data-video-id='+videoId+'] [data-action=detail]')
  await tab('dossier')
  await until('!!document.querySelector("[name=changedVariable]")')
  assert.ok(await evaluate('document.querySelector("dialog").textContent.includes("生成脱敏预览")'))
  assert.equal(await evaluate('!!document.querySelector("nav a[href*=ads]")'),false)
  assert.equal(requests.some(x=>x.includes('ad-candidates')),false)
})
test('archived shell: daily entry in yuan, review and drill down to one film', {timeout:30000},async t=>{
  const {env,visit,tab,hit,until,evaluate,errors,viewport}=await desk(t,'review',{extra:false,archivedWeb:true})
  await viewport(1280,800)
  await visit('/ads','.ranking')
  await hit('summary','补一条已核对的日报')
  await evaluate(`(()=>{
    const select=document.querySelector('select[name=videoId]')
    select.value='${videoId}';select.dispatchEvent(new Event('change'))
    const form=select.form
    for(const [key,value] of Object.entries({planId:'TEST-PLAN-B',totalPlays:190,clickUsers:20,platformAddUsers:5,cashSpendFen:'23.55'}))
      form.elements[key].value=value
  })()`)
  await hit('button','放入待核对列表')
  await until('!!document.querySelector(".snapshot")')
  const result=await env.request('/imports/ad-candidates',undefined,200,'review')
  assert.equal(result.snapshots[0].financial.cashSpendFen,2355)
  assert.equal(result.snapshots[0].stagingStatus,'candidate')
  await hit('button','确认入账')
  await until('!!document.querySelector(".rank-row")')
  await tab('open-film')
  await until('document.querySelector(".single-film")?.textContent.includes("¥4.71")')
  await tab('sync')
  assert.ok(await evaluate('document.querySelector(".dossier").textContent.includes("未启用")'))
  assert.equal(await evaluate('document.querySelector(".dossier").textContent.includes("发起同步")'),false)
  assert.deepEqual(errors,[])
})

test('分岗版无资金运营从单片档案打开二创和脱敏预览，不请求资金与投流数据',async t=>{
  const {env,visit,hit,requests,until,evaluate,errors}=await desk(t,'review',{extra:false})
  env.db.exec("UPDATE media_role_grants SET role='ops' WHERE person_id='review';UPDATE media_account_grants SET can_view_funds=0")
  await visit('#dossier/'+videoId,'.vx-tabs')
  await hit('button','用这条写新稿')
  await until('document.querySelector("[name=changedVariable]")?.checkVisibility()')
  assert.ok(await evaluate('document.body.textContent.includes("生成脱敏预览")'))
  assert.equal(await evaluate('!!document.querySelector("nav a[href*=ads]")'),false)
  assert.equal(await evaluate('document.querySelector(".vx-tabs").textContent.includes("投流数据")'),false)
  assert.ok(!requests.some(x=>/ad-candidates|haitun-observations|performance|insights|ai-budget|sales-quality/.test(x)))
  assert.deepEqual(errors,[])
})
test('分岗版手工核对金额、原始分值与单片成本，点击确认后才计入日报',async t=>{
  const {env,visit,hit,until,evaluate,errors,viewport}=await desk(t,'review',{extra:false})
  await visit('/ads#ads','.numbers')
  await viewport(1280,800)
  await hit('button','从海豚取数')
  await hit('summary','补一条已核对的日报')
  await evaluate('(()=>{const s=document.querySelector(".manual-daily [name=videoId]");s.value="TEST-DEMO-001";'+
    's.dispatchEvent(new Event("change"));for(const [name,value] of Object.entries({planId:"TEST-PLAN-B",totalPlays:190,'+
    'clickUsers:20,platformAddUsers:5,cashSpendFen:"23.55",wechatBeansFen:"0.00"}))s.form.elements[name].value=value})()')
  await hit('button','放入待核对列表')
  await until('document.querySelector(".reel-caption button")?.textContent.includes("需要核对")')
  const result=await env.request('/imports/ad-candidates',undefined,200,'review')
  assert.equal(result.snapshots[0].financial.cashSpendFen,2355)
  assert.equal(result.snapshots[0].financial.wechatBeansFen,0)
  assert.equal(result.snapshots[0].stagingStatus,'candidate')
  assert.equal(result.snapshots[0].intake.mode,'historical')
  assert.equal(await evaluate('document.querySelectorAll(".cardmain").length'),0)
  await hit('.reel-caption button')
  const get='document.querySelector("dialog [data-field=cashSpendFen]")'
  assert.equal(await evaluate(get+'.checkVisibility()'),false)
  await hit('summary','查看来源明细')
  assert.equal(await evaluate(get+'.innerText'),'¥23.55')
  assert.equal(await evaluate('document.querySelector("dialog [data-field=wechatBeansFen]").innerText'),'¥0.00')
  await hit('button','确认入账')
  await until('!!document.querySelector("button.cardmain")')
  await hit('button.cardmain')
  await until('!!document.querySelector(".vx-tabs") && document.body.innerText.includes("¥4.71")')
  await hit('.vx-tabs button','档案资料')
  await until('document.body.innerText.includes("未开通飞书归档")')
  assert.equal(await evaluate('document.body.innerText.includes("发起同步")'),false)
  assert.deepEqual(errors,[])
})
