import test from 'node:test'
import assert from 'node:assert/strict'
import {desk,ready} from './support/workbench.mjs'
import {videoId} from './support/media.mjs'
import {today} from '../web/core/calendar.mjs'
import {sha256} from '../shared/contracts/office-identity-v1.mjs'

test('原版投手不进入制作待办，从投流数据打开已发布作品且无制作授权', {timeout:35000},async t=>{
  const {env,visit,hit,evaluate,until,errors}=await desk(t)
  await ready(env,{notes:false})
  const path='/videos/'+videoId
  const {latestCut:cut}=await env.request(path+'/detail',undefined,200,'review')
  const {approvalId}=await env.request(path+'/cuts/'+cut.cutVersionId+'/approve',{version:cut.version},200,'review')
  const {taskId}=await env.request(path+'/publish-tasks',{approvalId,platform:'douyin',accountId:'account'},200,'review')
  const {version}=await env.request('/publish-tasks/'+taskId+'/claim',{version:1},200,'review')
  await env.request('/publish-tasks/'+taskId+'/receipt',{version,actualPublisherId:'review',
    platformPostId:'TEST-POST-BUYER',publishedAt:Date.now()-60000,reason:'测试回执'},200,'review')
  env.db.exec("UPDATE media_role_grants SET role='media_buyer' WHERE person_id='review'")
  await visit('#ads','.mn-pages')
  assert.deepEqual(await evaluate('[...document.querySelectorAll(".mn-switch button")].map(n=>n.textContent.trim())'),['运营投手'])
  assert.doesNotMatch(await evaluate('document.querySelector(".mn-pages").innerText'),/我的待办|制作管理|我的任务/)
  await hit('.mn-pages button','视频数据')
  await until('document.querySelector(".mn-pages [aria-current=page]")?.textContent.trim()==="视频数据"')
  assert.ok(await evaluate('document.body.textContent.includes("测试长标题")'))
  await evaluate('location.hash="#make?page=board"')
  await until('location.hash==="#ads" && !!document.querySelector(".mn-pages [aria-current=page]")')
  assert.equal(await evaluate('document.querySelector(".mn-pages [aria-current=page]").textContent.trim()'),'投流数据')
  assert.deepEqual(errors,[])
})

test('归档 DOM · 投手进入制作管理只能查团队作品，不进入没有个人首页的工作清单', {timeout:30000}, async t=>{
  const {env,visit,tab,evaluate,errors}=await desk(t,'review',{archivedWeb:true})
  env.db.exec("UPDATE media_role_grants SET role='media_buyer' WHERE person_id='review'")
  await visit('','.catalog')
  await tab('board')
  assert.equal(await evaluate('document.querySelectorAll("[data-action=personal],[data-action=mine]").length'),0)
  assert.ok(await evaluate('document.querySelector("[data-action=board]").getAttribute("aria-pressed")==="true"'))
  await tab('stage-shoot')
  assert.ok(await evaluate('document.querySelector("[data-action=catalog]").getAttribute("aria-pressed")==="true"'))
  assert.deepEqual(errors,[])
})

async function scheduleReview(env) {
  await ready(env,{notes:false})
  const {version}=await env.request('/workbench/videos/'+videoId+'/detail')
  const authorization=env.tokens.review
  const result=await env.call('/videos/'+videoId+'/schedule',{method:'PATCH',headers:{authorization,
    origin:env.config.officeOrigin,'x-csrf-token':sha256(authorization),'idempotency-key':'TEST-calendar','content-type':'application/json'},
    body:JSON.stringify({version,scheduledDate:today(),editWindowStartMin:600,editWindowEndMin:660,due:today()+'T12:30'})})
  assert.equal(result.status,200)
}
test('原版老板首页显示本人待审片，周历交期归本版审片人，开剪仍归剪辑', {timeout:35000},async t=>{
  const {env,visit,hit,evaluate,until,errors}=await desk(t)
  await scheduleReview(env)
  await visit('#make?page=home','.approval-row')
  assert.ok(await evaluate('document.querySelector(".approval-row").textContent.includes("测试长标题")'))
  assert.ok(await evaluate('document.querySelector(".approval-row").textContent.includes("精剪")'))
  await hit('button','本周安排')
  await until('document.querySelectorAll(".sp-event").length>=2')
  const events=await evaluate('[...document.querySelectorAll(".sp-event")].map(n=>[n.querySelector(".sp-type").textContent,n.querySelector(".sp-e-who").textContent])')
  assert.ok(events.some(([name,who])=>name.includes('交期')&&who.includes('测试审片负责人')))
  assert.ok(events.some(([name,who])=>name.includes('开剪')&&who.includes('测试剪辑甲')))
  assert.deepEqual(errors,[])
})

test('归档 DOM · 精剪待审时老板近期安排与周历交期归本版审片人，开剪仍归剪辑', {timeout:35000}, async t=>{
  const {env,visit,tab,evaluate,errors}=await desk(t,'review',{archivedWeb:true})
  await scheduleReview(env)
  await visit('','.agenda')
  assert.match(await evaluate('document.querySelector(".home-grid").innerText'),/交片 · 测试审片负责人/)
  await tab('calendar')
  const events=await evaluate('[...document.querySelectorAll(".event")].map(n=>n.textContent)')
  assert.ok(events.some(text=>text.includes('交片') && text.includes('测试审片负责人')))
  assert.ok(events.some(text=>text.includes('开剪') && text.includes('测试剪辑甲')))
  assert.deepEqual(errors,[])
})
