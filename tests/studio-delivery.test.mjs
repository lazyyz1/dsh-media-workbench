import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { join } from 'node:path'
import { writeFile } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { mediaFixture,videoId,videos } from './support/media.mjs'
import { browser,clickVisible } from './support/browser.mjs'
import { sha256 } from '../shared/contracts/office-identity-v1.mjs'
import { runOnce } from '../worker/consumer.mjs'
import { createMediaProcessingHandler } from '../worker/ffmpeg-pipeline.mjs'
import { bundleFiles,checkIdentity } from '../web/studio/submission.mjs'
import { dispatchAccounts } from '../web/studio/release.mjs'
import { frameBox,framePoint,region } from '../web/studio/regions.mjs'

test('relative frame marks exclude black bars and bound drags in portrait and landscape',()=>{
  const wide=frameBox(640,360,180,320)
  assert.equal(framePoint(wide,40,140),undefined)
  assert.equal(framePoint(wide,610,140),undefined)
  const center=framePoint(wide,320,180)
  assert.deepEqual(center,{x:5000,y:5000})
  assert.deepEqual(region(center,center),{...center,w:0,h:0})
  assert.deepEqual(region(center,framePoint(wide,100,400,true)),{x:0,y:5000,w:5000,h:5000})
  const tall=frameBox(360,640,320,180)
  assert.equal(framePoint(tall,180,100),undefined)
  assert.deepEqual(framePoint(tall,180,320),center)
  assert.equal(frameBox(400,300,0,0),undefined)
})

test('combined upload requires one video and at most one parsed subtitle, and rejects changed staff sessions',async()=>{
  const movie=new File(['test'],'TEST-film.mp4',{type:'video/mp4'})
  const text=new File(['test'],'TEST-film.txt')
  const files=await bundleFiles([text,movie])
  assert.equal(files.transcript.format,'txt')
  assert.equal(files.source,movie)
  for(const list of [[text],[movie,movie],[movie,text,text],[movie,new File(['wrong'],'TEST.srt')]])
    await assert.rejects(()=>bundleFiles(list))
  const me={tenantId:'test-a',personId:'edit',employmentEpoch:1,grantVersion:1,authzVersion:1}
  await checkIdentity({me,current:()=>true,api:async()=>({...me})})
  for(const key of Object.keys(me)) await assert.rejects(()=>checkIdentity({me,current:()=>true,api:async()=>({...me,[key]:'other'})}))
})

test('lost account receipt is reconciled before retry and a later cut cannot receive the old batch',async()=>{
  const me={tenantId:'test-a',personId:'review',employmentEpoch:1,grantVersion:1,authzVersion:1}
  const account={platform:'douyin',accountId:'TEST-a'}
  const batch={videoId,cutVersionId:'TEST-cut',approvalId:'TEST-approval',items:[{...account,key:'TEST-key'}]}
  const v={videoId,allowedActions:['publish.create'],publishTasks:[],publishAccounts:[account],
    latestCut:{status:'approved',cutVersionId:batch.cutVersionId,rawBindingStatus:'current',approvalId:batch.approvalId}}
  let writes=0
  const ctx={me,current:()=>true,result:(message,error)=>error,api:async(path,opts)=>{
    if (path==='/me')return me
    if (!opts)return v
    writes++
    v.publishTasks.push({...account,approvalId:batch.approvalId,status:'pending'})
    throw Object.assign(Error('TEST-unknown'),{status:0})
  }}
  assert.ok(await dispatchAccounts(ctx,batch))
  assert.equal(await dispatchAccounts(ctx,batch),false)
  assert.equal(writes,1)
  batch.items[0].done=false
  v.latestCut.cutVersionId='TEST-new'
  await assert.rejects(()=>dispatchAccounts(ctx,batch))
  assert.equal(writes,1)
})

// This bridge provides isolated office sessions. Every business request still hits
// the real API. Simulate a one-time outage for just the second platform.
async function studioBrowser(t) {
  const env=await mediaFixture(t)
  const {db,root}=env
  db.exec(`UPDATE media_role_grants SET role='boss' WHERE person_id='review';
    INSERT INTO media_platform_accounts VALUES('test-a','wechat_channels','TEST-secondary');
    INSERT INTO media_account_grants VALUES('test-a','review',1,1,1,'project','line','TEST-secondary',0,NULL,NULL);`)
  const movie=join(root,'TEST-bundle.mp4'),captions=join(root,'TEST-bundle.srt')
  await promisify(execFile)('ffmpeg',['-loglevel','error','-nostdin','-n','-f','lavfi','-i','testsrc2=size=180x320:rate=24:duration=2',
    '-f','lavfi','-i','sine=frequency=440:duration=2','-c:a','aac','-threads','2','-c:v','libx264','-pix_fmt','yuv420p',movie],
    {timeout:30000,windowsHide:true})
  await writeFile(captions,'1\n00:00:00,000 --> 00:00:01,200\n测试字幕')
  const handler=createMediaProcessingHandler({db,storage:env.storage,workRoot:root})
  const requests=[],attempts=[]
  let actor='edit'
  const proxy=createServer(async(req,res)=>{
    if (!req.url.startsWith('/media/'))return res.writeHead(404).end()
    const authorization=env.tokens[actor],headers={authorization,origin:env.config.officeOrigin}
    if(req.headers.range)headers.range=req.headers.range
    const chunks=[]
    for await(const chunk of req)chunks.push(chunk)
    const body=chunks.length ? Buffer.concat(chunks) : undefined
    if (req.method!=='GET'){
      assert.equal(req.headers['x-csrf-token'],'TEST-ui')
      headers['x-csrf-token']=sha256(authorization)
      headers['idempotency-key']=req.headers['idempotency-key']
      headers['content-type']=req.headers['content-type']
      requests.push(req.url.split('/parts/')[0])
    }
    if(req.url.endsWith('/publish-tasks')){
      const account=JSON.parse(body.toString()).accountId
      attempts.push([account,headers['idempotency-key']])
      if(attempts.length===2)return res.writeHead(503,{'content-type':'application/json'}).end('{"error":"TEST-UNAVAILABLE"}')
    }
    const result=await env.call(req.url,{headers,method:req.method,body})
    if(req.url.endsWith('/complete') && result.ok)
      assert.equal(await runOnce({...env.worker,handlers:{'media.process':handler}}),'succeeded')
    const outgoing=Object.fromEntries([...result.headers].filter(([name])=>
      ['content-type','content-security-policy','content-range','accept-ranges','cache-control'].includes(name)))
    if(outgoing['content-type']==='video/mp4')return res.writeHead(result.status,outgoing).end(Buffer.from(await result.arrayBuffer()))
    res.writeHead(result.status,{...outgoing,'x-csrf-token':'TEST-ui'}).end((await result.text()).replace('__MEDIA_CSRF_TOKEN__','TEST-ui'))
  })
  proxy.listen(0,'127.0.0.1')
  await once(proxy,'listening')
  t.after(()=>{proxy.close();proxy.closeAllConnections()})
  const chrome=await browser(t),hit=clickVisible(chrome)
  const {call,until,evaluate}=chrome
  await call('Page.enable')
  async function visit(id){
    await call('Page.navigate',{url:'about:blank'})
    await until('location.href==="about:blank"')
    actor=id
    await call('Page.navigate',{url:'http://127.0.0.1:'+proxy.address().port+'/media/studio#make?page=board&card='+videoId})
    await until('!!document.querySelector(".studio-desk,.card-content")')
    await until('document.body.textContent.includes('+JSON.stringify(id)+')')
  }
  async function confirm(selector){
    const click=hit(selector)
    for(let i=0;i<60;i++){
      await delay(30)
      try {await call('Page.handleJavaScriptDialog',{accept:true});await click;return} catch(e) {
        if(!/No dialog/i.test(e.message))throw e
      }
    }
    await click
    throw Error('Missing explicit user confirmation')
  }
  async function submit(){
    const doc=await call('DOM.getDocument')
    const input=await call('DOM.querySelector',{nodeId:doc.root.nodeId,selector:'input[name=bundle]'})
    await call('DOM.setFileInputFiles',{nodeId:input.nodeId,files:[movie,captions]})
    await until('document.querySelector(".drop.small")?.textContent.includes("TEST-bundle.srt")')
    const requestsBefore=requests.filter(p=>p.endsWith('/cuts')).length
    await confirm('[data-action=submit-cut]')
    await until('!document.querySelector("[data-action=submit-cut]:disabled") && !!document.querySelector(".studio-desk")')
    assert.equal(requests.filter(p=>p.endsWith('/cuts')).length,requestsBefore+1)
    await until('!document.querySelector("main[aria-busy]") && !!document.querySelector("[data-action=load-playback]")')
  }
  return {...chrome,hit,env,requests,attempts,visit,confirm,submit}
}

test('two-file delivery, point and box review, approval and selective multi-account retry in Chromium',{timeout:50000},async t=>{
  const {env,visit,submit,requests,attempts,confirm,hit,call,evaluate,until,errors}=await studioBrowser(t)
  const detail=()=>env.request('/workbench'+videos+'/detail',undefined,200,'review')
  await visit('edit')
  await submit()
  const data=await detail()
  assert.equal(data.latestCut.transcript.format,'srt')
  assert.equal(data.latestCut.status,'ready_for_review')
  assert.equal(data.latestCut.cutVersionId,env.cut.cutVersionId)
  assert.equal(data.reviewAccounts.length,2)
  assert.equal(requests.filter(p=>p.endsWith('/cuts')).length,1)
  assert.equal(requests.filter(p=>p.endsWith('/playback')).length,0)
  await visit('review')
  await hit('[data-action=load-playback]')
  await until('document.querySelector("video")?.readyState>=2')
  const path=videos+'/cuts/'+data.latestCut.cutVersionId
  const badSubtitle=await env.request(path+'/transcript',{version:data.latestCut.version,format:'srt',
    content:'1\n00:00:01,000 --> 00:00:03,000\n超出当前成片时长'},400,'edit')
  assert.equal(badSubtitle.error,'INVALID_TRANSCRIPT')
  assert.equal((await detail()).latestCut.transcript.transcriptId,data.latestCut.transcript.transcriptId)
  for(const mark of [{x:123,y:-1,w:1,h:1},{x:9900,y:12,w:101,h:2},{x:12,y:17,w:0,h:20},{x:1,y:2,w:0,h:0,url:'test'}]){
    await env.request(path+'/review-notes',{timecodeMs:1,severity:'note',body:'拒绝无效坐标',mark},400,'review')
  }
  for(const [i,kind] of ['circle','rect'].entries()){
    await evaluate('document.querySelector("video").currentTime='+(i+.25))
    await until('!document.querySelector("video").seeking')
    await hit('[data-action=mark]')
    const {x,y}=await evaluate('(()=>{const b=document.querySelector(".review-region").getBoundingClientRect();return {x:b.x+b.width/2,y:b.y+b.height/2}})()')
    const mouse=(type,n)=>call('Input.dispatchMouseEvent',{type,x:x+n,y:y+n,button:'left',buttons:type==='mouseReleased'?0:1,clickCount:1})
    await mouse('mousePressed',0)
    if(i)await mouse('mouseMoved',24)
    await mouse('mouseReleased',i*24)
    await until('!!document.querySelector(".review-region '+kind+'")')
    await hit('.lab-quick-btn')
    await hit('.lab-presets button','核对字幕和错字')
    await hit('.rv-write button')
    await until('document.querySelectorAll(".rv-note").length==='+String(i+1))
  }
  const {notes}=(await detail()).latestCut
  assert.deepEqual(notes.map(n=>n.timecodeMs),[250,1250])
  assert.equal(notes[0].mark.w,0)
  assert.ok(notes[1].mark.w>0 && notes[1].mark.h>0)
  await call('Emulation.setDeviceMetricsOverride',{width:390,height:844,mobile:true,deviceScaleFactor:1})
  await hit('.rv-note:first-child .rv-pin')
  await until('!!document.querySelector(".review-region circle") && document.querySelector("video").currentTime===0.25')
  assert.ok(await evaluate('document.documentElement.scrollWidth<=innerWidth'))
  await hit('.rv-accounts summary')
  await hit('input[value=account]')
  await hit('input[value=TEST-secondary]')
  await confirm('[data-action=approve-cut]')
  await until('!!document.querySelector("[data-action=retry-publishing]")')
  assert.equal((await detail()).publishTasks.length,1)
  await hit('[data-action=retry-publishing]')
  await until('document.querySelectorAll(".post-item").length===2')
  assert.equal((await detail()).publishTasks.length,2)
  assert.equal(requests.filter(p=>p.endsWith('/approve')).length,1)
  assert.equal(attempts.length,3)
  assert.notEqual(attempts[0][0],attempts[1][0])
  assert.deepEqual(attempts[1],attempts[2])
  assert.deepEqual(errors,[])
})

test('rough cut feedback and personal viewed flag never authorize sign-off or carry into a new cut',
  {timeout:45000},async t=>{
    const {env,visit,submit,confirm,hit,until,evaluate,errors}=await studioBrowser(t)
    const {request}=env
    const {cutVersionId}=await request(videos+'/cut-reservations',{rawVersion:1,stage:'rough_cut'})
    const detail=(role='review')=>request('/workbench'+videos+'/detail',undefined,200,role)
    await visit('edit')
    await submit()
    const v=await detail()
    const path=videos+'/cuts/'+cutVersionId
    assert.equal(v.latestCut.cutVersionId,cutVersionId)
    assert.equal(v.latestCut.seenByMe,false)
    assert.ok(v.latestCut.allowedActions.includes('review.seen'))
    for(const key of ['review.approve','review.return','approval.revoke','delegation.write'])
      assert.equal(v.latestCut.allowedActions.includes(key),false)
    const version=v.latestCut.version
    await request(path+'/rough-seen',{version},403,'edit')
    await request(path+'/rough-seen',{version:version+1},409,'review')
    await request(path+'/review-notes',{severity:'must_fix',body:'不允许必改',timecodeMs:0},400,'review')
    await request(path+'/approve',{version},409,'review')
    await visit('review')
    await hit('[data-action=load-playback]')
    await until('document.querySelector("video")?.readyState>=2')
    assert.equal(await evaluate('!!document.querySelector("option[value=must_fix],[data-action=approve-cut],[data-action=return-cut]")'),false)
    await hit('.lab-quick-btn')
    await hit('.lab-presets button','核对字幕和错字')
    await hit('.rv-write button')
    await until('!!document.querySelector(".rv-note")')
    await hit('[data-action=rough-seen]')
    await until('document.querySelector(".sticky-actions small")?.textContent.includes("初剪已看")')
    const reviewed=await detail()
    assert.equal(reviewed.latestCut.seenByMe,true)
    assert.equal(reviewed.latestCut.notes[0].severity,'suggestion')
    assert.equal(reviewed.latestCut.status,'uploaded')
    assert.equal(reviewed.latestCut.approval,null)
    const editor=await detail('edit')
    assert.equal(editor.latestCut.seenByMe,false)
    assert.ok(editor.allowedActions.includes('cut.upload'))
    await visit('edit')
    await until('!!document.querySelector(".desk-deliver")')
    if (!await evaluate('document.querySelector(".desk-deliver").open'))await hit('.desk-deliver > summary')
    assert.equal(await evaluate('document.querySelectorAll("[aria-label=剪辑阶段]").length'),1)
    await hit('[name=stage][value=fine_cut]')
    await submit()
    const next=await detail()
    assert.equal(next.latestCut.seenByMe,undefined)
    assert.equal(next.latestCut.notes.length,0)
    assert.ok(next.cuts[1].seenByMe)
    await request(path+'/rough-seen',{version},403,'review')
    await until('!!document.querySelector(".desk-deliver")')
    if (!await evaluate('document.querySelector(".desk-deliver").open'))await hit('.desk-deliver > summary')
    await hit('[name=stage][value=rough_cut]')
    await hit('summary','先建版本，稍后交片')
    await confirm('[data-action=reserve-version]')
    await until('!document.querySelector(".desk-deliver") && !!document.querySelector("[name=bundle]")')
    const manual=await detail('edit')
    assert.equal(manual.latestCut.stage,'rough_cut')
    assert.equal(manual.latestCut.sourceBound,false)
    assert.deepEqual(errors,[])
  })
