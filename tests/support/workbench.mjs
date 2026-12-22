import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { browser,clickVisible } from './browser.mjs'
import { mediaFixture,videoId,videos,sessions } from './media.mjs'
import { sha256 } from '../../shared/contracts/office-identity-v1.mjs'
import { runOnce } from '../../worker/consumer.mjs'
import { createMediaProcessingHandler } from '../../worker/ffmpeg-pipeline.mjs'
import { today } from '../../web/core/calendar.mjs'

export async function desk(t,who='review',{extra=true,archivedWeb=false}={}) {
  // node:test runs after hooks in registration order. Let the browser bridge
  // finish its upstream reads before the fixture closes the API and database.
  // A tab can cancel a frame while its request is still running on the API.
  const pending=new Set(),failures=[]
  const bridge=createServer((req,res)=>{
    const request=forward(req,res).catch(error=>{
      failures.push(error)
      res.destroy()
    }).finally(()=>pending.delete(request))
    pending.add(request)
  })
  t.after(async()=>{
    const stopped=bridge.listening && new Promise(resolve=>bridge.close(resolve))
    await Promise.all(pending)
    bridge.closeAllConnections()
    await stopped
    if(failures.length)throw new AggregateError(failures,'Workbench bridge request failed')
  })
  const env=await mediaFixture(t,{credentialKeys:new Map([['v1',randomBytes(32)]]),credentialKeyVersion:'v1'})
  const {db}=env
  db.exec(`UPDATE media_role_grants SET role='boss' WHERE person_id='review';
    UPDATE media_account_grants SET can_view_funds=1 WHERE person_id='review';
    INSERT INTO crew_display_labels VALUES ('test-a','edit',1,'测试剪辑甲'),('test-a','shoot',1,'测试拍摄乙'),
      ('test-a','review',1,'测试审片负责人长姓名与排版核对');`)
  if (extra) db.exec(`INSERT INTO videos VALUES('test-a','TEST-OTHER-002','project','line','account',1,0);
    INSERT INTO video_cards(tenant_id,video_id,destination_id,topic_title,business_date,creator_person_id,
      assigned_shooter_id,assigned_editor_id,publish_policy_mode,archive_status,created_at,updated_at)
      VALUES('test-a','TEST-OTHER-002','shanshi_b','测试作品','2026-12-22','review','shoot','edit','mixed','active',2,2)`)
  if (extra) db.prepare('UPDATE video_cards SET topic_title=?,scheduled_date=?,edit_window_start_min=0,edit_window_end_min=1440 WHERE video_id=?')
    .run('测试长标题与视口布局'.repeat(8),today(),videoId)
  const requests=[]
  async function forward(req,res){
    if (!req.url.startsWith('/media')) return res.writeHead(404).end()
    requests.push(req.url)
    if (archivedWeb && req.method==='GET' && req.url.startsWith('/media/assets/') && !req.url.startsWith('/media/assets/original/')) {
      const rel = req.url.slice('/media/assets/'.length)
      const target = rel==='shared/transcript.mjs' ? '../../shared/parsers/transcript-text.mjs'
        : rel==='shared/manuscript.mjs' ? '../../shared/parsers/manuscript.mjs'
        : rel==='shared/cloud-links.mjs' ? '../../shared/parsers/cloud-links.mjs'
        : '../../web/'+rel
      const body = await readFile(new URL(target,import.meta.url),'utf8')
      const type = target.endsWith('.css') ? 'text/css' : 'text/javascript'
      return res.writeHead(200,{'content-type':type+'; charset=utf-8','cache-control':'no-store'}).end(body)
    }
    const authorization=env.tokens[typeof who==='function' ? who() : who]
    const headers={authorization,origin:env.config.officeOrigin}
    if (req.headers.range) headers.range=req.headers.range
    const bytes=[]
    for await (const part of req) bytes.push(part)
    if (req.method!=='GET') {
      assert.equal(req.headers['x-csrf-token'],'TEST-ui')
      headers['x-csrf-token']=sha256(authorization)
      headers['idempotency-key']=req.headers['idempotency-key']
      headers['content-type']='application/json'
    }
    const response=await env.call(req.url==='/media' ? '/media/' : req.url,
      {method:req.method,headers,body:bytes.length ? Buffer.concat(bytes) : undefined})
    if (req.url.endsWith('/access') && env.hold) await env.hold
    const output=Object.fromEntries([...response.headers].filter(([key])=>
      ['content-type','content-security-policy','cache-control','content-range','accept-ranges'].includes(key)))
    if (output['content-type']==='video/mp4') return res.writeHead(response.status,output).end(Buffer.from(await response.arrayBuffer()))
    // Explicit regression coverage for the archived pre-restoration DOM only.
    // The authenticated production entry and all other tests load the tagged UI.
    const document=archivedWeb && response.ok && output['content-type']?.startsWith('text/html')
      ? await readFile(new URL('../../web/index.html',import.meta.url),'utf8') : await response.text()
    const text=document.replace('__MEDIA_CSRF_TOKEN__','TEST-ui')
    res.writeHead(response.status,{...output,'x-csrf-token':'TEST-ui'}).end(text)
  }
  bridge.listen(0,'127.0.0.1')
  await once(bridge,'listening')
  const chrome=await browser(t)
  const {call,until,evaluate}=chrome
  const hit=clickVisible(chrome)
  const visit=async(path,selector)=>{
    const url='http://127.0.0.1:'+bridge.address().port+'/media'+path
    await call('Page.navigate',{url})
    await until('location.href==='+JSON.stringify(url)+' && !!document.querySelector('+JSON.stringify(selector)+')')
  }
  const viewport=async(width,height)=>{
    await call('Emulation.setDeviceMetricsOverride',{width,height,mobile:width<=768,deviceScaleFactor:1})
    await until('innerWidth==='+width+' && innerHeight==='+height)
    await evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))')
  }
  const fit=async label=>{
    const overflow=await evaluate(`[document.documentElement,...document.querySelectorAll('main,.desk,.stage,.panel,.drawer,.card,.kpis,.screen,.entries')].filter(n=>
      n.clientWidth && n.scrollWidth>n.clientWidth+0).map(n=>[n.className,n.clientWidth,n.scrollWidth])`)
    assert.deepEqual(overflow,[],label)
  }
  return {env,requests,visit,hit,viewport,fit,tab:key=>hit('[data-action='+key+']'),...chrome}
}

export async function ready(env,{notes=true}={}) {
  const {root,worker,storage,db,request,cut}=env
  const source=join(root,'test-timeline.mp4')
  await promisify(execFile)('ffmpeg',['-v','error','-nostdin','-n','-f','lavfi','-i','testsrc2=size=180x320:rate=24:duration=2',
    '-f','lavfi','-i','sine=frequency=440:duration=2','-c:a','aac','-threads','2','-c:v','libx264','-pix_fmt','yuv420p',source],
    {timeout:30000,windowsHide:true})
  const {sessionId}=await env.enqueue(await readFile(source))
  const handler=createMediaProcessingHandler({db,storage,workRoot:root})
  assert.equal(await runOnce({...worker,handlers:{'media.process':handler}}),'succeeded')
  const {sourceAssetId,proxyAssetId}=await request(sessions+'/'+sessionId)
  await request(videos+'/cuts',{stage:'fine_cut',cutVersionId:cut.cutVersionId,version:1,
    sourceAssetId,proxyAssetId,designatedReviewerId:'review'})
  if (!notes) return
  for (const timecodeMs of [0,625,625,635,1500]) await request(videos+'/cuts/'+cut.cutVersionId+'/review-notes',
    {timecodeMs,severity:'suggestion',body:'TEST-'+timecodeMs},200,'review')
  await request(videos+'/cuts/'+cut.cutVersionId+'/review-notes',
    {timecodeMs:3000,severity:'suggestion',body:'TEST-range'},400,'review')
  // A legacy note beyond the available proxy is readable but must never seek.
  db.prepare(`INSERT INTO review_notes VALUES('test-a','TEST-LEGACY',?,?,'review',3000,
    'note','TEST-outside','open',NULL,NULL,1,1)`).run(videoId,cut.cutVersionId)
}
