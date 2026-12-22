import {test} from 'node:test'
import assert from 'node:assert/strict'
import {desk,ready} from './support/workbench.mjs'
import {mediaFixture,videoId,videos} from './support/media.mjs'
import {installLessonStore} from '../server/services/original-lessons.mjs'
import {installBreakdownStore} from '../server/services/original-breakdowns.mjs'

async function approved(env){
  const {request,cut:{cutVersionId}}=env
  await ready(env,{notes:false})
  const endpoint=videos+'/cuts/'+cutVersionId
  const cut=(await request(videos+'/detail')).latestCut
  const approval=await request(endpoint+'/approve',{version:cut.version},200,'review')
  const distribution=await request(videos+'/publish-tasks',{platform:'douyin',accountId:'account',approvalId:approval.approvalId},200,'review')
  const path='/publish-tasks/'+distribution.taskId
  const {version}=await request(path+'/claim',{version:1},200,'review')
  await request(path+'/receipt',{version,actualPublisherId:'review',publishedAt:Date.now()-1000,
    platformPostId:'TEST-visible',reason:'测试发布记录'},200,'review')
  const data=(await request('/workbench/original/'+videoId,undefined,200,'review')).db.cards[0]
  const segment={cardId:videoId,clipId:cutVersionId,id:'TEST-piece',startMs:0,endMs:1200,subject:'对比实验',
    role:'开头',progression:'展示材料',shot:'近景',speech:'观察叶片',technique:'定格',mark:'高光',factKind:'fact'}
  const body={version:data.rowVersion,cutVersion:data.workbench.latestCut.version,revision:0,
    breakdown:{cardId:videoId,clipId:cutVersionId,fourLines:['叶片特征','','',''],lineEvidence:['TEST-piece','','',''],
      segments:[segment],visualCraft:'逆光',editCraft:'轻推',missingNotes:'',copyCraft:{
        transcript:'先观察叶片',subtitles:'',hook:'',argument:'',audience:'',cta:'',receiptIds:[data.receipts[0].id]
      }}}
  return {url:endpoint+'/breakdown',body}
}

test('拆解按本版时长、修订、账权和播放资格校验，敏感文本与跨片关联拒绝，审计不留正文',async t=>{
  const env=await mediaFixture(t)
  const {db,request,control}=env
  installLessonStore(db)
  const {url,body}=await approved(env)
  const read=(who='review',status=200)=>request(url,undefined,status,who)
  const save=(data,status=200,key,who='review')=>request(url,data,status,who,key)
  assert.equal((await read()).enabled,true)
  assert.equal(installBreakdownStore(db),false)
  assert.equal((await read()).revision,0)
  db.exec("UPDATE media_role_grants SET role='media_buyer' WHERE person_id='other';"+
    "UPDATE media_account_grants SET can_view_funds=1 WHERE person_id='other'")
  for(const person of ['shoot','edit','admin','other']) {
    await read(person,403)
    await save(body,403,undefined,person)
  }
  for(const invalid of [
    {clipId:'TEST-different'},{cardId:'TEST-other'},{lineEvidence:['TEST-missing','','','']},
    {segments:[{...body.breakdown.segments[0],endMs:4000}]},
    {segments:[...body.breakdown.segments,...body.breakdown.segments]},
    {visualCraft:'https://example.invalid/test'},{editCraft:'提取码 3d8z'},{missingNotes:'手机号 13800138000'},
    {visualCraft:'预算 500 元'},{shareUrl:'https://example.invalid/secret'},
  ])await save({...body,breakdown:{...body.breakdown,...invalid}},400)
  await save({...body,breakdown:{...body.breakdown,copyCraft:{...body.breakdown.copyCraft,receiptIds:['TEST-other']}}},403)
  await save({...body,version:body.version+1},409)
  await save({...body,cutVersion:body.cutVersion+1},409)
  control.status='UNAVAILABLE'
  await save(body,503)
  control.status='VALID'
  const success=await save(body,200,'TEST-save')
  assert.deepEqual(await save(body,200,'TEST-save'),success)
  assert.deepEqual((await read()).breakdown,body.breakdown)
  await save(body,409)
  const next={...body,revision:1,breakdown:{...body.breakdown,visualCraft:'明暗对比'}}
  await save(next,409,'TEST-save')
  const reply=await save(next)
  assert.equal(reply.revision,2)
  assert.deepEqual((await read()).breakdown,next.breakdown)
  assert.equal(db.prepare('SELECT count(*) n FROM original_breakdowns').get().n,2)
  assert.doesNotMatch(JSON.stringify(db.prepare("SELECT status FROM media_audit_events WHERE action='breakdown.write'").all()),/观察叶片|明暗对比/)
  assert.doesNotMatch(JSON.stringify(await request('/workbench/original',undefined,200,'review')),/观察叶片|明暗对比/)
  db.exec("UPDATE media_assets SET lifecycle_status='pending_delete' WHERE asset_kind='proxy_720p'")
  await read('review',404)
  db.exec("UPDATE media_assets SET lifecycle_status='verified' WHERE asset_kind='proxy_720p';"+
    "UPDATE media_role_grants SET revoked_at=1 WHERE person_id='review'")
  await read('review',403)
})

test('原版作品库按需载入、保存拆解和创作笔记，刷新读回，跳往同一作品自然表现', {timeout:45000},async t=>{
  const {env,visit,hit,evaluate,until,requests,errors,call}=await desk(t,'review',{extra:false})
  installLessonStore(env.db)
  installBreakdownStore(env.db)
  const {url}=await approved(env)
  await visit('#make?page=library&focus='+videoId,'.asset-tabs')
  assert.ok(!requests.some(path=>path.endsWith('/breakdown')))
  const open=label=>hit('.asset-tabs button',label)
  const type=(section,label,value)=>evaluate(`(()=>{
    const node=[...document.querySelectorAll(${JSON.stringify(section)}+' label')].find(n=>n.textContent.includes(${JSON.stringify(label)})).querySelector('input,textarea')
    const proto=node.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype
    Object.getOwnPropertyDescriptor(proto,'value').set.call(node,${JSON.stringify(value)})
    node.dispatchEvent(new Event('input',{bubbles:true}))
  })()`)
  await open('画面拆解')
  await hit('.asset-break button','编辑四句话与手法')
  await type('.asset-break','一句话主线','通过问题引出实验')
  await hit('.asset-break button','保存拆解卡')
  await until('document.querySelector(".asset-break .four-lines")?.textContent.includes("通过问题引出实验")')
  assert.equal((await env.request(url,undefined,200,'review')).revision,1)
  await open('作品笔记')
  await type('.notes-form','这条视频有什么值得保留','两次实验对比')
  await type('.notes-form','下次想怎么改','先讲观察结果')
  await hit('.notes-form button','保存笔记')
  await until('!!document.querySelector(".asset-tabs") && document.body.innerText.includes("创作笔记已保存")')
  assert.equal((await env.request('/workbench/lessons',undefined,200,'review')).lessons[0].action,'先讲观察结果')
  await call('Page.reload',{ignoreCache:true})
  await until('!!document.querySelector(".asset-tabs")')
  await open('画面拆解')
  await until('document.querySelector(".asset-break .four-lines")?.textContent.includes("通过问题引出实验")')
  await open('作品笔记')
  assert.equal(await evaluate('document.querySelector(".notes-form textarea").value'),'两次实验对比')
  await hit('.asset-side button','自然表现 ')
  await until('location.hash==="#dossier/'+videoId+'/data"')
  // Wait for the authorized target to render before tearing down the loopback
  // service. A hash change alone may still have a detail request in flight.
  await until('!!document.querySelector(".vx-tabs [aria-pressed=true]") && document.querySelector(".vx-tabs [aria-pressed=true]").textContent.includes("投流数据")')
  assert.deepEqual(errors,[])
})

test('原版投手可读已发布作品和授权笔记，不申请视频、拆解或原片凭据', {timeout:30000},async t=>{
  const {env,visit,hit,until,evaluate,requests,errors}=await desk(t,'review',{extra:false})
  installLessonStore(env.db)
  installBreakdownStore(env.db)
  await approved(env)
  env.db.exec("UPDATE media_role_grants SET role='media_buyer' WHERE person_id='review'")
  await visit('#make?page=library&focus='+videoId,'.asset-tabs')
  assert.match(await evaluate('document.querySelector(".asset-video").textContent'),/没有本版成片的回放权限/)
  await hit('.asset-tabs button','画面拆解')
  await until('document.querySelector(".asset-break")?.textContent.includes("需要复盘和播放权限")')
  await hit('.asset-tabs button','作品笔记')
  await until('!!document.querySelector(".notes-form textarea")')
  assert.ok(!requests.some(path=>/\/playback|\/breakdown|\/access|\/frames\/|\/preview/.test(path)))
  assert.deepEqual(errors,[])
})

test('未指定账号的成片不显示已发布，负责人可以从作品库直接安排发布',async t=>{
  const {env,visit,hit,until,evaluate,errors,call}=await desk(t,'review',{extra:false})
  await ready(env,{notes:false})
  const cut=(await env.request(videos+'/detail')).latestCut
  const approval=await env.request(videos+'/cuts/'+cut.cutVersionId+'/approve',{version:cut.version},200,'review')
  await visit('#make?page=library','.film-card')
  const label=()=>evaluate('document.querySelector(".film-bottom > span").textContent.trim()')
  assert.equal(await label(),'待发布')
  await hit('.film-bottom button','安排发布 ')
  await until('!!document.querySelector(".post-flow details[open]")')
  assert.ok(await evaluate('document.querySelector(".post-flow details[open]").innerText.includes("添加发布账号")'))
  assert.ok(await evaluate('document.querySelector(".post-heading").innerText.includes("尚未选择发布账号")'))
  const {taskId}=await env.request(videos+'/publish-tasks',{approvalId:approval.approvalId,platform:'douyin',accountId:'account'},200,'review')
  // Another session registered the account and will file its receipt.
  // A hash-only navigation reuses the old snapshot.
  const reopen=async (focus='')=>{
    await call('Page.navigate',{url:'about:blank'})
    await until('location.href==="about:blank"')
    await visit('#make?page=library'+focus,'.film-card')
  }
  await reopen()
  assert.equal(await label(),'待发布')
  const path='/publish-tasks/'+taskId
  const {version}=await env.request(path+'/claim',{version:1},200,'review')
  await env.request(path+'/receipt',{version,actualPublisherId:'review',publishedAt:Date.now()-5000,platformPostId:'TEST-review-publication',reason:'独立验收回执'},200,'review')
  await reopen('&focus=published')
  await until('document.querySelector(".film-bottom > span")?.textContent.trim()==="已发布"')
  assert.deepEqual(errors,[])
})
