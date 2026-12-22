import test from 'node:test'
import assert from 'node:assert/strict'
import {mediaFixture,videos,videoId} from './support/media.mjs'
import {desk,ready} from './support/workbench.mjs'
import {today,week} from '../web/core/calendar.mjs'
import {sameScene} from '../web/schedule/handoff.mjs'
import {weekPlan} from '../web/schedule/planning.mjs'
import {elapsed,overview} from '../web/schedule/history.mjs'

const card={projectId:'project',businessLine:'line',accountId:'account',destinationId:'duanzong_b',
  businessDate:'2026-12-22',topicTitle:'同场记录',shootSession:'现场甲',
  assignedShooterId:'shoot',assignedEditorId:'edit',manuscriptRequired:false,existingFootage:true}
const create=(env,extra={})=>env.request('/videos',{...card,...extra},200,'review')
const detail=id=>'/workbench/videos/'+id+'/detail'
const raw='https://example.invalid/TEST-camera'

test('同场交片按作品隔离，跨剪辑、跨场次、过期链接与未确认补链拒绝',async t=>{
  const env=await mediaFixture(t,{videoPrefix:'TEST-'})
  const {request}=env
  const ids=[]
  for(const extra of [{},{},{assignedEditorId:'other'},{shootSession:'现场乙'},{shootAt:'2026-12-22T12:00'},{businessDate:'2026-12-23'}])
    ids.push((await create(env,extra)).videoId)
  const rows=(await request('/workbench/videos',undefined,200,'shoot')).videos
  assert.deepEqual(sameScene(rows).map(g=>g.map(v=>v.videoId).sort()),[ids.slice(0,2)])
  const send=(items,key)=>request('/handoffs/batch',{items},200,'shoot',key)
  const items=ids.map(videoId=>({videoId,sceneAnchor:ids[0],rawVersion:0,shareText:raw}))
  const first=await send(items,'test-batch')
  assert.deepEqual(await send(items,'test-batch'),first)
  assert.deepEqual(first.results.map(item=>item.ok),[true,true,false,false,false,false])
  assert.notEqual(first.results[0].handoffId,first.results[1].handoffId)
  await request('/videos/'+ids[0]+'/handoffs/'+first.results[0].handoffId+'/accept',{rawVersion:1})
  const retry=await send([{...items[0],rawVersion:1},{...items[1],rawVersion:1,replaceConfirmed:true}])
  assert.deepEqual(retry.results.map(r=>r.ok),[false,true])
  assert.equal((await request(detail(ids[0]))).handoff.status,'accepted')
  assert.equal((await request(detail(ids[1]))).handoff.rawVersion,2)
  assert.equal((await send([{...items[1],rawVersion:1,replaceConfirmed:true}])).results[0].ok,false)
  await request('/videos',{...card,shootSession:'提取码 1234'},400,'review')
  await request('/videos',{...card,shootSession:'预算 500 元'},400,'review')
  await request('/videos',{...card,manuscriptRequired:true},400,'review')
  assert.doesNotMatch(JSON.stringify(await request('/workbench/videos')),/example.invalid|shareText|passcode|share_url/)
})

test('制作耗时排除未知和倒序数据，创作关系双向验权，列表只包含汇总',async t=>{
  assert.equal(elapsed(0),'不足 1 分钟')
  assert.equal(elapsed(-1),'—')
  assert.equal(overview([null,-1,0,4000].map(elapsedMs=>({production:{elapsedMs}}))).median,2000)
  const env=await mediaFixture(t,{videoPrefix:'TEST-'})
  const {request,db,cut}=env
  db.exec("UPDATE media_role_grants SET role='boss' WHERE person_id='review'")
  await ready(env,{notes:false})
  const url=videos+'/cuts/'+cut.cutVersionId
  const {version:cutVersion}=(await request(detail(videoId))).latestCut
  await request(url+'/approve',{version:cutVersion},200,'review')
  const before=await request(detail(videoId))
  assert.equal(before.production.reviewCount,1)
  assert.ok(before.production.timeline[0].submittedAt>0)
  assert.ok(before.production.elapsedMs>=0)
  assert.equal(before.production.timeline[0].decisions[0].decision,'approved')
  const {version}=before
  const {remakeId}=await request(videos+'/remakes',{version,changedVariable:'开头',hypothesis:'换个提问'},200,'review')
  const remake='/remakes/'+remakeId
  await request(remake+'/approve',{version},200,'review')
  const child=await request(remake+'/spawn',{version,businessDate:today(),topicTitle:'派生稿',assignedShooterId:'shoot',
    assignedEditorId:'edit',contentMarkdown:'标题：派生稿\n口播：先提问'},200,'review')
  const rel=async id=>(await request(detail(id))).production.relations
  assert.deepEqual((await rel(videoId)).map(r=>[r.kind,r.videoId]),[['child',child.videoId]])
  assert.deepEqual((await rel(child.videoId)).map(r=>[r.kind,r.videoId]),[['parent',videoId]])
  for(const v of (await request('/workbench/videos')).videos) {
    assert.ok(!('relations' in v.production))
    assert.ok(!('timeline' in v.production))
  }
  db.prepare("UPDATE media_role_grants SET video_id=? WHERE person_id='edit'").run(videoId)
  assert.deepEqual(await rel(videoId),[])
  assert.doesNotMatch(JSON.stringify(await request(detail(videoId))),/派生稿/)
  db.prepare('UPDATE video_cards SET created_at=? WHERE video_id=?').run(Date.now()+60000,videoId)
  assert.equal((await request(detail(videoId))).production.elapsedMs,null)
})

test('周排期按身份计数，参与和主责分开，逾期、补链与待定作品进入跟进',()=>{
  const days=week(today())
  const shoot={archiveStatus:'active',assignedShooterId:'S',assignedEditorId:'E',assignedReviewerId:'R',
    allowedActions:['handoff.submit'],videoId:'TEST-shoot'}
  const rows=[shoot,{...shoot,videoId:'TEST-repair',handoff:{status:'rejected'},shootAt:today()+'T12:00'},
    {...shoot,videoId:'TEST-overdue',handoff:{status:'accepted'},scheduledDate:today(),due:'2000-01-01T00:00'},
    {...shoot,videoId:'TEST-old',shootAt:'2000-01-01T12:00'}]
  const person={personId:'S'}
  const report=weekPlan(rows,days,person)
  assert.equal(report.counts.all,3)
  assert.equal(report.counts.attention,3)
  const editor=report.all.find(p=>p.id==='E')
  assert.equal(editor.active,1)
  assert.equal(editor.participation,3)
  assert.equal(weekPlan(rows,days,person,'lead',editor.key).rows.length,1)
  assert.equal(weekPlan(rows,days,person,'joined').rows.length,3)
})

test('离线 Chromium 实点多文件、继续追加、跨文件查重、清空与已有原片入口', {timeout:35000},async t=>{
  const {env,visit,hit,evaluate,until,errors,viewport}=await desk(t)
  await visit('#make?page=home','.x-drop')
  await viewport(390,844)
  await hit('.x-drop')
  const insert=async entries=>{
    await evaluate('(()=>{const d=new DataTransfer();for(const [name,body] of '+JSON.stringify(entries)+')d.items.add(new File([body],name));'+
      'const field=document.querySelector(".sheet-body input[type=file]");field.files=d.files;field.dispatchEvent(new Event("change",{bubbles:true}))})()')
  }
  const fill=(label,value)=>evaluate(`(()=>{
    const el=[...document.querySelectorAll(".sheet-body label")].find(n=>n.textContent.includes(${JSON.stringify(label)})).querySelector('input,textarea')
    const prototype=el.tagName==='TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
    Object.getOwnPropertyDescriptor(prototype,'value').set.call(el,${JSON.stringify(value)})
    el.dispatchEvent(new Event('input',{bubbles:true}))
  })()`)
  const choose=(key,id)=>evaluate(`(()=>{const f=document.querySelector('[name=${key}]');f.value=${JSON.stringify(id)};f.dispatchEvent(new Event("change",{bubbles:true}))})()`)
  const a='标题：课堂观察\n口播：一颗种子如何发芽？'
  await insert([['test.md',a],['test2.txt','标题：作业时光\n口播：试着做一道练习。']])
  await until("document.querySelectorAll('.import-list>div').length===2")
  await fill('选题标题','改过的题目')
  await insert([['bad.csv','invalid'],['again.md',a]])
  await until("document.querySelectorAll('.import-list>div').length===3")
  assert.equal(await evaluate("document.querySelector('.import-list>div:last-child input[type=checkbox]').checked"),false)
  assert.equal(await evaluate("document.querySelector('.import-list>div:first-child button').textContent.includes('改过的题目')"),true)
  assert.equal(await evaluate('document.querySelector(".sheet-body input[type=file]").value'),'')
  assert.ok(await evaluate('document.querySelector(".sheet-body [role=alert]").textContent.includes("Markdown")'))
  await hit('.sheet-body button','追加粘贴稿')
  await fill('追加稿件','标题：再加一篇\n口播：第三篇')
  await hit('.sheet-body button','确认追加')
  await until("document.querySelectorAll('.import-list>div').length===4")
  await hit('.sheet-body button','重新导入')
  assert.equal(await evaluate("document.querySelectorAll('.import-list>div').length"),0)
  await hit('.sheet-body button','已有原片')
  await until('!!document.querySelector("[name=assignedEditorId] option[value=edit]")')
  await fill('视频名称','已有素材')
  await choose('destinationId','duanzong_b')
  await choose('assignedShooterId','shoot')
  await choose('assignedEditorId','edit')
  await hit('.sheet-body summary','同场拍摄（选填）')
  await fill('场次名称','课堂')
  await evaluate('window.confirm=()=>true')
  await hit('.sheet-body button','确认分派并记录')
  await until('document.querySelector(".sheet h2")?.textContent.includes("已有素材")')
  const v=(await env.request('/workbench/videos')).videos.find(v=>v.topicTitle==='已有素材')
  assert.equal(v.production.existingFootage,true)
  assert.equal(v.production.shootSession,'课堂')
  assert.equal(v.handoff,null)
  assert.ok(!v.allowedActions.includes('handoff.submit'))
  assert.ok((await env.request(detail(v.videoId),undefined,200,'shoot')).allowedActions.includes('handoff.submit'))
  assert.deepEqual(errors,[])
})

test('离线 Chromium 实点共享交接，修改范围与切换清空，补链二次确认', {timeout:35000},async t=>{
  const {env,visit,hit,evaluate,until,tab,errors,viewport}=await desk(t,'shoot')
  const ids=[]
  for(let i=0;i<3;i++)ids.push((await create(env,{topicTitle:'同场'+i})).videoId)
  await visit('#make?page=board','[data-action=batch]')
  await viewport(375,800)
  await tab('batch')
  await tab('shared')
  const input='document.querySelector("dialog input[name=common]")'
  const fill=()=>evaluate(input+'.value="https://example.invalid/TEST-group"')
  await fill()
  await tab('separate')
  await tab('shared')
  assert.equal(await evaluate(input+'.value'),'')
  await hit('[name=pick-'+ids[0]+']')
  await hit('[name=pick-'+ids[1]+']')
  await fill()
  await hit('dialog button','确认并逐片交接')
  await until("document.querySelectorAll('.batch-results .good').length===2")
  assert.equal(await evaluate(input+'.value'),'')
  assert.equal((await env.request(detail(ids[2]))).handoff,null)
  await hit('[name=pick-'+ids[0]+']')
  await fill()
  await hit('dialog button','确认并逐片交接')
  await until('document.querySelector(".batch-handoff [role=status]").textContent.includes("确认需要替换")')
  assert.equal(await evaluate(input+'.value'),'')
  assert.equal((await env.request(detail(ids[0]))).handoff.rawVersion,1)
  await hit('[name=pick-'+ids[0]+']')
  await hit('[name=replace-'+ids[0]+']')
  await fill()
  await hit('dialog button','确认并逐片交接')
  await until('document.querySelector(".batch-results")?.textContent.includes("已交接 v2")')
  assert.equal((await env.request(detail(ids[0]))).handoff.rawVersion,2)
  assert.equal((await env.request(detail(ids[1]))).handoff.rawVersion,1)
  assert.ok(await evaluate('document.querySelector("dialog").scrollWidth<=375'))
  assert.deepEqual(errors,[])
})
