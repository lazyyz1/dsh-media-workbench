import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { desk,ready } from './support/workbench.mjs'
import { videoId,videos,sessions } from './support/media.mjs'
import { runOnce } from '../worker/consumer.mjs'
import { createMediaProcessingHandler } from '../worker/ffmpeg-pipeline.mjs'
import { neighbors } from '../web/studio/queue.mjs'
import { initialTab } from '../web/pages/studio.mjs'
import { sameReview } from '../web/studio/review.mjs'

const reviewCut={stage:'fine_cut',status:'ready_for_review',rawBindingStatus:'current',sourceBound:true,
  cutVersionId:'TEST-CUT',version:4,designatedReviewerId:'review',allowedActions:['review.note','playback.issue']}
const card={videoId,version:2,archiveStatus:'active',latestCut:reviewCut,handoff:{status:'accepted'},
  allowedActions:['review.note'],publishTasks:[]}

test('continuous review skips other reviewers, historical copies and completed decisions',()=>{
  const before={...card,videoId:'TEST-BEFORE'},after={...card,videoId:'TEST-AFTER'}
  const other={...card,videoId:'TEST-OTHER',allowedActions:[]}
  const stale={...card,videoId:'TEST-STALE',latestCut:{...reviewCut,rawBindingStatus:'stale'}}
  const rows=[before,other,card,stale,after]
  assert.deepEqual(neighbors(rows,videoId),{previous:before,next:after,index:1,count:3})
  assert.equal(neighbors(rows,before.videoId).previous,undefined)
  assert.equal(neighbors(rows,after.videoId).next,undefined)
  rows[2]={...card,latestCut:{...reviewCut,status:'changes_requested'}}
  assert.deepEqual(neighbors(rows,videoId),{previous:before,next:after,index:-1,count:2})
  assert.equal(initialTab(card,reviewCut),'review')
  assert.equal(initialTab({...card,allowedActions:['cut.upload']},undefined),'upload')
  assert.equal(initialTab(card,{allowedActions:['upload.initiate']}),'upload')
  assert.equal(initialTab({...card,publishTasks:[{status:'pending',allowedActions:['receipt.write']}]},
    {status:'approved'}),'receipts')
})

test('inline note refresh requires the same work, cut, active handoff, reviewer and playback rights',()=>{
  const fresh={...card,cuts:[reviewCut]}
  assert.ok(sameReview(card,reviewCut,fresh))
  for (const delta of [{videoId:'TEST-OTHER'},{archiveStatus:'archived'},{version:3},{cuts:[]}])
    assert.equal(sameReview(card,reviewCut,{...fresh,...delta}),false)
  for (const delta of [{cutVersionId:'TEST-OTHER'},{status:'changes_requested'},{version:5},
    {designatedReviewerId:'other'},{rawBindingStatus:'stale'},{actingForReview:true},
    {allowedActions:['review.note']},{allowedActions:['playback.issue']}])
    assert.equal(sameReview(card,reviewCut,{...fresh,cuts:[{...reviewCut,...delta}]}),false)
})

test('reviewer pins quick notes without losing playback, resolves and returns the exact cut on mobile',
  {timeout:45000},async t=>{
    const {env,requests,visit,hit,tab,viewport,fit,evaluate,until,errors}=await desk(t,'review',{extra:false})
    await ready(env,{notes:false})
    await viewport(1280,720)
    await visit('/studio#make?page=board&card='+videoId,'.studio-desk')
    await tab('load-playback')
    await until('document.querySelector("video")?.readyState>=1')
    await evaluate(`(()=>{const v=document.querySelector("video");v.pause();v.currentTime=0.625;
      v.playbackRate=1.5;v.dataset.marker="keep"})()`)
    await until('!document.querySelector("video").seeking')
    const pinned=async()=>{
      assert.deepEqual(await evaluate(`(()=>{const v=document.querySelector("video");
        return [v.dataset.marker,v.currentTime,v.playbackRate,v.paused]})()`),['keep',0.625,1.5,true])
      assert.equal(requests.filter(p=>p.endsWith('/playback')).length,1)
    }
    await hit('.lab-quick-btn')
    await hit('.lab-presets button','核对字幕和错字')
    assert.ok(await evaluate('document.querySelector(".rv-write textarea").value.includes("字幕")'))
    await evaluate(`(()=>{const input=document.querySelector(".rv-write textarea")
      const select=document.querySelector("[name=severity]");select.value="must_fix";select.dispatchEvent(new Event("change",{bubbles:true}))
      input.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",isComposing:true,bubbles:true}))})()`)
    assert.equal(requests.filter(p=>p.endsWith('/review-notes')).length,0)
    await hit('.rv-write button')
    await until('document.querySelector(".rv-note")?.dataset.timecodeMs==="625"')
    await until('document.querySelectorAll(".review-pins circle").length===1')
    assert.equal(await evaluate('!!document.querySelector("[data-action=approve-cut]")'),false)
    await pinned()
    await hit('.rv-note button','确认解决')
    await until('document.querySelector(".rv-note")?.textContent.includes("已解决")')
    assert.ok(await evaluate('!!document.querySelector("[data-action=approve-cut]")'))
    await pinned()
    await viewport(375,667)
    await fit('mobile notes')
    assert.ok(await evaluate('document.querySelector(".desk-step").checkVisibility()'))
    const text=async value=>evaluate(`(()=>{const field=document.querySelector('[name=reason]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(field,${JSON.stringify(value)});field.dispatchEvent(new Event('input',{bubbles:true}))})()`)
    await tab('return-cut')
    await fit('return dialog')
    await text('https://example.invalid')
    await hit('.sticky-actions button','确认退回')
    await until('!!document.querySelector(".review-error")?.textContent')
    await pinned()
    await text('请重剪开头')
    await hit('.sticky-actions button','确认退回')
    await until('document.querySelector(".rv-snippet")?.textContent.includes("请重剪开头")')
    assert.equal(await evaluate('!!document.querySelector(".rv-compose,.sticky-actions button,video[src]")'),false)
    const result=await env.request(videos+'/detail',undefined,200,'review')
    assert.equal(result.cuts[0].status,'changes_requested')
    assert.equal(result.cuts[0].approval.decision,'rejected')
    assert.deepEqual(errors,[])
  })

test('mobile steps move between two authorized reviews, clearing old playback on navigation and rights loss',
  {timeout:45000},async t=>{
    const {env,visit,hit,tab,viewport,evaluate,until,errors,call}=await desk(t)
    async function play(){
      const {x,y}=await evaluate(`(()=>{const b=document.querySelector(".rv-play"); b.scrollIntoView({block:"center"});
        const r=b.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`)
      for(const type of ['mousePressed','mouseReleased'])await call('Input.dispatchMouseEvent',{type,x,y,button:'left',clickCount:1})
    }
    await ready(env,{notes:false})
    const id='TEST-OTHER-002',path='/videos/'+id
    const {request,db,worker,storage,root}=env
    const {handoffId}=await request(path+'/handoffs',{rawVersion:0,shareText:'https://example.invalid/other'},200,'shoot')
    await request(path+'/handoffs/'+handoffId+'/accept',{rawVersion:1})
    const {cutVersionId}=await request(path+'/cut-reservations',{rawVersion:1,stage:'fine_cut'})
    const bytes=await readFile(join(root,'test-timeline.mp4'))
    const {sessionId}=await env.create(bytes.length,{videoId:id,cutVersionId})
    const {parts}=await env.signs(sessionId)
    await request(parts[0].url,bytes)
    await env.finish(sessionId)
    const handler=createMediaProcessingHandler({db,storage,workRoot:root})
    assert.equal(await runOnce({...worker,handlers:{'media.process':handler}}),'succeeded')
    const {sourceAssetId,proxyAssetId}=await request(sessions+'/'+sessionId)
    await request(path+'/cuts',{cutVersionId,stage:'fine_cut',version:1,sourceAssetId,proxyAssetId,designatedReviewerId:'review'})
    await visit('/studio#make?page=board&card='+id,'.studio-desk')
    await viewport(390,844)
    await tab('mobile-comment')
    await until('document.querySelector(".review-error")?.textContent.includes("请先播放视频")')
    assert.ok(await evaluate('document.activeElement.matches(".rv-play") && !document.querySelector("video[src]")'))
    await play()
    await until('document.querySelector("video")?.readyState>=1')
    await evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))')
    assert.equal(await evaluate('document.querySelector(".review-error")?.textContent??""'),'')
    assert.equal(await evaluate('!!document.querySelector(".review-error")'),false)
    await evaluate('window.oldCut=document.querySelector("video"); true')
    await tab('next')
    await until('document.querySelector(".studio-desk")?.dataset.videoId==="TEST-DEMO-001"')
    assert.ok(await evaluate('!window.oldCut.isConnected && !window.oldCut.getAttribute("src")'))
    await tab('previous')
    await until('document.querySelector(".studio-desk")?.dataset.videoId==="TEST-OTHER-002"')
    await play()
    await until('document.querySelector("video")?.readyState>=1 && document.querySelector("video").currentTime>0')
    await evaluate('window.oldCut=document.querySelector("video"); true')
    await tab('mobile-comment')
    assert.ok(await evaluate('document.activeElement.matches(".rv-write textarea")'))
    await hit('.lab-quick-btn')
    await hit('.lab-presets button','背景音乐调低')
    db.exec("UPDATE media_role_grants SET role='admin' WHERE person_id='review'")
    await hit('.rv-write button')
    await until('!window.oldCut.getAttribute("src") && !window.oldCut.isConnected')
    assert.equal(db.prepare('SELECT count(*) total FROM review_notes').get().total,0)
    assert.deepEqual(errors,[])
  })
