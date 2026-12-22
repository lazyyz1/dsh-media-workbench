import test from 'node:test'
import assert from 'node:assert/strict'
import {groupPlans,canPair,compare,reasonFor} from '../shared/plan-runs.mjs'
import {installRelaunchStore} from '../server/services/relaunches.mjs'
import {resolveSelection} from '../server/services/archive-scope.mjs'
import {mediaFixture,videoId,videos} from './support/media.mjs'
import {desk} from './support/workbench.mjs'

const first=Date.parse('2026-12-11T00:00:00+08:00')
const row=(planId,offset=0)=>({
  videoId,platform:'douyin',accountId:'account',planId,windowKind:'daily',attributionLevel:'exact_video',
  windowStart:first+offset*86400000,windowEnd:first+(offset+1)*86400000,businessDate:'2026-12-'+(11+offset),
  cashSpendFen:14000,wechatBeansFen:0,emptySpendFen:8400,platformAddUsers:2,clickUsers:12
})
const point=(planId,i,patch={})=>({...row(planId,i),snapshotId:planId+'-'+i,stagingStatus:'confirmed',direction:'debit',...patch})
test('跨日仍是一条计划，混投和累计数不冒充新一轮，零添加不显示零成本',()=>{
  const plans=groupPlans([point('A',0),point('A',1),point('B',1,{platformAddUsers:0}),
    point('C',2,{attributionLevel:'mixed_unattributed'}),point('D',2,{windowKind:'cumulative'}),
    point('E',2,{direction:'credit'}),point('F',2,{stagingStatus:'candidate'})])
  assert.equal(plans.length,2)
  const a=plans.find(x=>x.planId==='A'),b=plans.find(x=>x.planId==='B')
  assert.deepEqual([a.days,a.spend,a.cost,b.cost],[2,28000,7000,null])
  assert.equal(reasonFor(b),'no_adds')
  assert.equal(canPair(a,b,[]),true)
  assert.equal(canPair(b,a,[]),false)
  assert.equal(canPair(a,{...b,accountId:'other'},[]),false)
  assert.equal(canPair(a,{...b,videoId:'other'},[]),false)
  assert.equal(compare(a,b,'cost').delta,null)
  const same=groupPlans([point('X',0),point('X',0,{creativeId:'duplicate'})])[0]
  assert.equal(same.ambiguous,true)
  assert.equal(same.spend,null)
  const missing=groupPlans([point('Z',0,{wechatBeansFen:null,emptySpendFen:null})])[0]
  assert.equal(missing.cost,null)
  assert.equal(missing.spend,null)
})
async function seed(env) {
  const {db,request}=env
  db.exec("UPDATE media_account_grants SET can_view_funds=1 WHERE person_id='review'")
  assert.equal(installRelaunchStore(db),false)
  const rows=[row('TEST-A'),{...row('TEST-B'),emptySpendFen:1400,platformAddUsers:4},row('TEST-C',1)]
  const {snapshots}=await request('/imports/ad-candidates',{sourceKind:'manual_verified',rows},200,'review')
  for(const s of snapshots)await request('/imports/ad-candidates/'+s.snapshotId+'/confirm',{},200,'review')
  return snapshots.map(s=>s.snapshotId)
}
const endpoint=videos+'/relaunches'
const record=(sourceId,revision)=>({action:'prepare',sourceId,revision,reason:'waste',change:'audience',note:'从全国改为有线下校区的城市',goal:'cost'})
const read=async env=>(await env.request('/workbench/original/'+videoId,undefined,200,'review')).db.cards[0].workbench.relaunches
test('重投人工关联可撤回，有权限、同片、并发与方向约束，既不改原计划也不创造消耗',async t=>{
  const env=await mediaFixture(t)
  const {db,request}=env
  const [a,b,c]=await seed(env)
  const start=await read(env)
  assert.equal(start.records.length,0)
  const ask=record(a,start.revision)
  await request(endpoint,ask,403,'edit')
  await request(endpoint,{...ask,note:'提取码1234'},400,'review')
  await request(endpoint,{...ask,sourceId:'other'},400,'review')
  const x=await request(endpoint,ask,200,'review','once')
  assert.deepEqual(await request(endpoint,ask,200,'review','once'),x)
  await request(endpoint,{...ask,note:'调整时段'},409,'review')
  const next=await read(env)
  assert.equal(next.records[0].targetId,null)
  await request(endpoint,{action:'assess',id:x.id,revision:next.revision,verdict:'next'},409,'review')
  const attach={action:'attach',id:x.id,revision:next.revision,targetId:b}
  await request(endpoint,{...attach,targetId:a},409,'review')
  await request(endpoint,attach,200,'review')
  const paired=await read(env)
  assert.equal(paired.records[0].targetId,b)
  const ctx={db,tenant:'test-a',actor:{tenantId:'test-a',personId:'review',employmentEpoch:1,authzVersion:1,grantVersion:1}}
  const card={video_id:videoId,account_id:'account'}
  const scope=resolveSelection(ctx,card,{snapshotIds:[a,b]})
  assert.match(scope.relaunchNotes[0],/从全国改为有线下校区的城市/)
  assert.deepEqual(resolveSelection(ctx,card,{snapshotIds:[b]}).relaunchNotes,[])
  await request(endpoint,{...record(b,paired.revision),targetId:a},409,'review')
  await request(endpoint,{...record(c,paired.revision),targetId:b},409,'review')
  const evaluate={action:'assess',id:x.id,revision:paired.revision,verdict:'observe'}
  await request(endpoint,evaluate,200,'review')
  assert.throws(()=>resolveSelection(ctx,card,{snapshotIds:[a,b],scopeHash:scope.scopeHash}),/PROJECTION_CHANGED/)
  const observation=await read(env)
  assert.equal(observation.records[0].verdict,'observe')
  await request(endpoint,{...evaluate,revision:observation.revision,verdict:'next'},200,'review')
  const revised=await read(env)
  assert.equal(revised.records[0].verdict,'next')
  assert.equal(db.prepare("select count(*) n from campaign_relaunch_events where event='assess'").get().n,2)
  await request(endpoint,{action:'withdraw',id:x.id,revision:revised.revision},200,'review')
  const final=await read(env)
  assert.equal(final.records[0].withdrawn,true)
  assert.equal(db.prepare('select count(*) n from financial_metrics').get().n,3)
  assert.equal(db.prepare('select count(*) n from performance_snapshots').get().n,3)
  assert.ok(!JSON.stringify(db.prepare('select status from media_audit_events').all()).includes(ask.note))
  db.exec("UPDATE media_account_grants SET can_view_funds=0 WHERE person_id='review'")
  assert.equal(await read(env),undefined)
  await request(endpoint,ask,403,'review','once')
})

test('投手在原版档案起草、刷新、关联并对照，窄屏保留完整计划', {timeout:35000},async t=>{
  const {env,visit,evaluate,until,hit,viewport,call,errors}=await desk(t,'review',{extra:false})
  await seed(env)
  env.db.exec("UPDATE media_role_grants SET role='media_buyer' WHERE person_id='review'")
  await visit('#dossier/'+videoId+'/data','.pr-line')
  await until('document.querySelectorAll(".pr-line").length===3')
  assert.equal(await evaluate('document.querySelectorAll(".pr-note").length'),0)
  await evaluate('document.querySelector(".pr-again").click()')
  await hit('.pr-choices button','空耗高')
  await evaluate('(()=>{const n=document.querySelector(".pr-edit input");Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(n,"缩小城市范围");n.dispatchEvent(new Event("input",{bubbles:true}))})()')
  await hit('.pr-edit button','保存方案')
  await until('document.querySelector(".pr-note")?.textContent.includes("待关联新计划")')
  await call('Page.reload',{ignoreCache:true})
  await until('document.querySelector(".pr-note")?.textContent.includes("缩小城市范围")')
  await hit('.pr-note button','关联新计划')
  await until('!!document.querySelector(".pr-edit select")')
  await evaluate('(()=>{const n=document.querySelector(".pr-edit select");n.selectedIndex=1;n.dispatchEvent(new Event("change",{bubbles:true}))})()')
  await hit('.pr-edit button','确认关联')
  await until('document.querySelector(".pr-note")?.innerText.includes("低了 50 个百分点")')
  assert.ok(await evaluate('document.querySelector(".pr-parent").innerText.includes("TEST-A")'))
  await hit('.pr-decision button','保留新方案')
  await until('document.querySelector(".pr-decision button[aria-pressed=true]")?.textContent==="保留新方案"')
  await call('Page.reload',{ignoreCache:true})
  await until('document.querySelector(".pr-decision button[aria-pressed=true]")?.textContent==="保留新方案"')
  await viewport(375,810)
  assert.ok(await evaluate('document.documentElement.scrollWidth<=innerWidth&&document.querySelector(".pr").scrollWidth<=document.querySelector(".pr").clientWidth'))
  assert.deepEqual(errors,[])
})
