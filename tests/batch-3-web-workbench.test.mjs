import { transcriptIdForEvidence } from '../server/services/editing.mjs'
import { validateAiAnalysisOutput } from '../shared/contracts/dossier-v2.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID,randomBytes } from 'node:crypto'
import { mediaFixture, videoId, videos, sessions } from './support/media.mjs'
import { exchangeSession } from '../server/auth/session-service.mjs'
import { createClient,singleFlight } from '../web/api-client.mjs'
import { createUploader } from '../web/uploader.mjs'
import { createPlayer,rates } from '../web/player.mjs'
import { transcriptPreview,transcriptLabel } from '../web/pages/studio.mjs'
import { syncLabel } from '../web/pages/ads.mjs'
import { MiB } from '../server/storage/storage-contract.mjs'
import { sha256 } from '../shared/contracts/office-identity-v1.mjs'
import { promisify } from 'node:util'
import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { runOnce } from '../worker/consumer.mjs'
import { createMediaProcessingHandler } from '../worker/ffmpeg-pipeline.mjs'
import { browser,clickVisible } from './support/browser.mjs'
import { desk,ready as prepareReview } from './support/workbench.mjs'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { listen,setup } from './support/office.mjs'
import { tables } from '../server/feishu/kb-targets.mjs'

test('pages and exact static allowlist require a session and isolate internal routes',async t => {
  const {call,tokens} = await mediaFixture(t)
  for (const path of ['/media/','/media/studio','/media/ads','/media/rules','/media/queue',
    '/media/assets/original/workbench.js','/media/assets/original/common.css',
    '/media/assets/original/ops.css','/media/assets/original/production.css']) {
    assert.equal((await call(path)).status,401)
    const response = await call(path,{headers:{authorization:tokens.edit}})
    assert.equal(response.status,200)
    assert.equal(response.headers.get('x-content-type-options'),'nosniff')
    assert.equal(response.headers.get('cache-control'),'no-store')
    assert.match(response.headers.get('content-security-policy'),/default-src 'none'/)
    assert.match(response.headers.get('content-type'),path.endsWith('.js') ? /javascript/ : path.endsWith('.css') ? /text\/css/ : /text\/html/)
    assert.doesNotMatch(await response.text(),/Bearer\s|private.key|node:crypto|localStorage|onnxruntime/i)
  }
  for (const path of ['assets/app.mjs','assets/styles.css','assets/%2e%2e%2fserver/api.mjs','assets/server/api.mjs','assets/unknown.css','internal','healthz','readyz','api/bad'])
    assert.equal((await call('/media/'+path,{headers:{authorization:tokens.edit}})).status,404)
})

test('production and admin never query the money table or receive hidden fields',async t => {
  const {db,request} = await mediaFixture(t)
  const prepare = db.prepare.bind(db)
  const queries = []
  t.mock.method(db,'prepare',sql => {
    if (/\b(?:from|join)\s+financial_metrics/i.test(sql)) queries.push(sql)
    return prepare(sql)
  })
  for (const who of ['edit','shoot','admin']) {
    for (const path of ['/videos',videos+'/detail','/workbench/videos','/workbench'+videos+'/detail']) {
      const data = await request(path,undefined,200,who)
      assert.doesNotMatch(JSON.stringify(data),/spend|fen"|beans|credential|passcode|share_url|shareText|performance|ledger/i)
      assert.equal((data.videos?.[0] ?? data).canViewFunds,false)
    }
    assert.equal((await request('/imports/ad-candidates',undefined,403,who)).error,'FORBIDDEN')
  }
  assert.deepEqual(queries,[])
})

test('rules center and guarded read-only sync',async t => {
  const {request,control} = await mediaFixture(t)
  const center = await request('/rules/center',undefined,200,'admin')
  assert.equal(center.directories.length,3)
  assert.deepEqual(center.rules.map(r=>r.status),['STALE','STALE'])
  assert.doesNotMatch(JSON.stringify(center),/token|rules_json/i)
  for (const kind of ['pacing_rules','banned_words']) {
    const path = '/rules/'+kind+'/refresh'
    await request(path,{},403,'edit')
    assert.equal((await request(path,{},503,'admin')).error,'FEISHU_DISABLED')
    await request(path,{},403,'admin',randomUUID(),{'x-csrf-token':'no'})
    await request(path,{},400,'admin','')
  }
  assert.ok(control.checks>=5)
})


function grant(env,id,role) {
  const {db,tokens,signed} = env
  tokens[id] = 'Bearer '+exchangeSession(signed(undefined,{personId:id}),env).token
  db.prepare("INSERT INTO media_role_grants VALUES('test-a',?,1,1,1,'project','line',?,NULL,NULL,NULL)").run(id,role)
  db.prepare("INSERT INTO media_account_grants VALUES('test-a',?,1,1,1,'project','line','account',1,NULL,NULL)").run(id)
}
const adPath = '/imports/ad-candidates'
const adRow = {platform:'douyin',accountId:'account',planId:'test-plan',videoId,attributionLevel:'exact_video',
  businessDate:'2026-12-21',windowStart:1000,windowEnd:2000,windowKind:'daily',
  platformAddUsers:2,platformAddTimes:4,cashSpendFen:0,wechatBeansFen:30,wechatBeansQty:5}

test('money readers see only granted project, line, account and scoped mixed plans',async t=>{
  const env = await mediaFixture(t,{credentialKeys:new Map([['v1',randomBytes(32)]]),credentialKeyVersion:'v1'})
  const {db,request} = env
  for (const role of ['boss','ops','media_buyer']) grant(env,role,role)
  db.exec(`INSERT INTO media_platform_accounts VALUES('test-a','douyin','second');
    INSERT INTO videos VALUES('test-a','TEST-SECOND','project','line','second',1,0),
      ('test-a','TEST-HIDDEN','hidden','line','account',1,0),('test-a','TEST-LINE','project','private','account',1,0);
    INSERT INTO video_cards(tenant_id,video_id,destination_id,topic_title,business_date,creator_person_id,
      assigned_shooter_id,assigned_editor_id,publish_policy_mode,archive_status,created_at,updated_at)
    SELECT tenant_id,video_id,'shanshi_b','private','2026-12-21','review','shoot','edit','mixed','active',1,1
      FROM videos WHERE video_id<>'TEST-DEMO-001';
    INSERT INTO media_account_grants VALUES('test-a','review',1,1,1,'project','line','second',1,NULL,NULL);
    UPDATE media_account_grants SET can_view_funds=1 WHERE person_id='review'`)
  await request(videos+'/handoffs',{rawVersion:1,shareText:'https://example.invalid/hidden-link?pwd=Z8Y6'},200,'shoot')
  const mixed = {...adRow,planId:'mixed',videoId:null,attributionLevel:'mixed_unattributed',projectId:'project',businessLine:'line'}
  const {snapshots} = await request(adPath,{sourceKind:'haitun_excel',rows:[adRow,mixed,
    {...adRow,accountId:'second',videoId:'TEST-SECOND',cashSpendFen:912345},
    {...mixed,accountId:'second',cashSpendFen:912345}]},200,'review')
  await request(adPath+'/'+snapshots[0].snapshotId+'/confirm',{},200,'boss')
  const conflict = await request(adPath,{sourceKind:'haitun_excel',rows:[{...adRow,cashSpendFen:1}]},200,'ops')
  assert.equal((await request(adPath+'/'+conflict.snapshots[0].snapshotId+'/confirm',{},409,'ops')).error,'SNAPSHOT_CONFLICT')
  for (const who of ['boss','ops','media_buyer']) {
    const list = await request('/videos?destinationId=duanzong_b',undefined,200,who)
    assert.deepEqual(list.videos.map(v=>v.videoId),[videoId])
    assert.equal(list.videos[0].canViewFunds,true)
    assert.equal((await request('/videos?destinationId=shanshi_b',undefined,200,who)).videos.length,0)
    for (const path of ['SECOND','HIDDEN','LINE']) await request('/videos/TEST-'+path+'/detail',undefined,403,who)
    const detail = await request(videos+'/detail',undefined,200,who)
    assert.equal(detail.performance.length,1)
    assert.equal(detail.performance[0].cashSpendFen,0)
    const result = await request(adPath,undefined,200,who)
    assert.equal(result.snapshots.length,3)
    assert.deepEqual(result.snapshots.map(s=>s.stagingStatus).sort(),['candidate','confirmed','conflict_halted'])
    assert.ok(result.snapshots.some(s=>s.attributionLevel==='mixed_unattributed' && s.videoId===null))
    assert.ok(result.snapshots.every(s=>s.financial.wechatBeansQty===5 && s.financial.wechatBeansFen===30))
    assert.doesNotMatch(JSON.stringify([list,detail,result]),/hidden-link|Z8Y6|912345|second|objectKey|provider_upload_id/)
  }
  for (const who of ['shoot','edit','admin']) {
    const response = await request(videos+'/detail',undefined,200,who)
    assert.doesNotMatch(JSON.stringify(response),/hidden-link|Z8Y6|cashSpend|beans|performance|financial|metricId|platformAddUsers/i)
  }
  for (const query of ['destinationId=other','role=boss','destinationId=duanzong_b&destinationId=duanzong_b'])
    await request('/videos?'+query,undefined,400)
})

test('same-origin client renews browser proof, uses UUID keys and handles errors without duplicate writes',async()=>{
  let redirect = 0
  const meta = {content:'first'}
  const responses = [200,401,403,409,429,503,409,409]
  const seen = []
  const api = createClient({meta,redirect:()=>redirect++,fetcher:async(path,options)=>{
    seen.push({path,...options})
    const status = responses.shift()
    if (!status) throw Error()
    return Response.json({error:responses.length===1 ? 'BRIEF_STALE' : responses.length===0 ? 'SNAPSHOT_CONFLICT' : 'TEST'},
      {status,headers:{'X-CSRF-Token':'new'}})
  }})
  await api('/me')
  assert.equal(meta.content,'new')
  for (const pattern of [/登录/,/权限/,/刷新/,/频繁/,/暂不可用/,/旧批准已失效/,/停账/,/网络中断/])
    await assert.rejects(api('/videos',{method:'POST'}),pattern)
  assert.equal(redirect,1)
  const keys = new Set()
  for (const r of seen.slice(1)) {
    assert.equal(r.path,'/media/api/v1/videos')
    assert.equal(r.credentials,'same-origin')
    assert.equal(r.headers['X-CSRF-Token'],'new')
    assert.match(r.headers['Idempotency-Key'],/^[\da-f-]{36}$/)
    keys.add(r.headers['Idempotency-Key'])
  }
  assert.equal(keys.size,8)
  await assert.rejects(api('/videos',{method:'POST',body:{topicTitle:'x'.repeat(20000)}}),e=>e.status===413)
  let largeSent = 0
  const largeApi = createClient({meta:{content:'ok'},fetcher:async(path,opts)=>{
    largeSent = Buffer.byteLength(opts.body,'utf8')
    return Response.json({ok:true},{status:200})
  }})
  await largeApi('/videos/TEST-DEMO-001/cuts/cut-1/transcript',{method:'POST',body:{format:'txt',content:'字'.repeat(12000)}})
  assert.ok(largeSent>36000)
  await largeApi('/imports/ad-candidates',{method:'POST',body:{sourceKind:'haitun_csv',csv:'a,b\n'.repeat(6000)}})
  assert.ok(largeSent>24000)
  await assert.rejects(api('//example.invalid'),/路径/)
  const once = singleFlight()
  let count=0
  await Promise.all(Array.from({length:8},()=>once(async()=>{ count++ })))
  assert.equal(count,1)
})

function transport(env,hook) {
  const authorization = env.tokens.edit
  const api = createClient({meta:{content:'proof'},fetcher:(path,init)=>{
    const headers = new Headers(init.headers)
    headers.set('authorization',authorization)
    headers.set('origin',env.config.officeOrigin)
    headers.set('x-csrf-token',sha256(authorization))
    return env.call(path,{...init,headers})
  }})
  return (path,opts={})=>hook(path,opts,()=>api(path,opts))
}
const bind = env=>({videoId,cutVersionId:env.cut.cutVersionId,cutVersion:env.cut.version})
test('real multipart resume checks bytes, requires confirmation, retries after loss, only backend merges',async t=>{
  const env = await mediaFixture(t)
  const size = 8*MiB+7
  const file = new Blob([Buffer.alloc(size,3)])
  const session = await env.create(size)
  const {parts} = await env.signs(session.sessionId)
  await env.request(parts[0].url,Buffer.alloc(8*MiB,3))
  let put=0,confirm=0,merged=0
  const api = transport(env,async(path,opts,send)=>{
    if (opts.method==='PUT') {
      assert.match(path,/\/parts\/2\//)
      assert.equal(opts.body.size,7)
      if (!put++) throw Object.assign(Error('offline'),{status:0})
    }
    if (path.endsWith('/complete')) {
      assert.deepEqual(opts.body,{sessionVersion:1})
      merged++
    }
    const response = await send()
    if (response.jobStatus==='pending') {
      assert.equal(merged,1)
      assert.deepEqual(response.uploadedParts,[1,2])
      // The FFmpeg integration runs the actual worker separately.
      return {...response,jobStatus:'succeeded'}
    }
    return response
  })
  const engine = createUploader(api,{wait:async()=>{},confirmFile:()=>++confirm>1})
  await assert.rejects(engine.upload(new Blob(['x']),bind(env),session.sessionId),/大小/)
  assert.equal(confirm,0)
  await assert.rejects(engine.upload(file,bind(env),session.sessionId),/未确认/)
  assert.equal(put,0)
  const result = await engine.upload(file,bind(env),session.sessionId)
  assert.equal(result.status,'completed')
  assert.equal(put,2)
  assert.equal(merged,1)
  assert.equal(env.db.prepare('SELECT count(*) n FROM worker_jobs').get().n,1)
})

test('cancel calls abort and authority revocation stops further parts',async t=>{
  const env = await mediaFixture(t)
  const file = new Blob(['data'])
  const trace = []
  let engine
  const api = transport(env,async(path,opts,send)=>{
    trace.push(path)
    if (path.endsWith('/parts')) await engine.cancel()
    return send()
  })
  engine = createUploader(api)
  await assert.rejects(engine.upload(file,bind(env)))
  assert.ok(trace.some(path=>path.endsWith('/abort')))
  assert.equal(env.db.prepare('SELECT status FROM upload_sessions').get().status,'aborted')
  const revoked = transport(env,async(path,opts,send)=>{
    if (path.endsWith('/parts')) env.control.status='INVALID'
    return send()
  })
  await assert.rejects(createUploader(revoked).upload(file,bind(env)),e=>e.status===403)
  assert.equal(env.db.prepare('SELECT count(*) n FROM worker_jobs').get().n,0)
})

test('upload batches maintain desktop and narrow limits and do not replay a lost PUT receipt',async()=>{
  for (const narrow of [false,true]) {
    const scope = {videoId,cutVersionId:'cut'}
    const done = new Set()
    let active=0,peak=0,puts=0,finished=false
    const api = async(path,{method,body})=>{
      if (path===sessions) return {...scope,sessionId:'sid',sessionVersion:1,expectedPartCount:7,partSizeBytes:1,status:'initiated'}
      if (path.endsWith('/parts')) return {parts:body.partNumbers.map(n=>({partNumber:n,contentLength:1,
        url:'/media/api/v1/uploads/sessions/sid/parts/'+n+'/ticket'}))}
      if (method==='PUT') {
        peak=Math.max(peak,++active)
        puts++
        await Promise.resolve()
        active--
        const n=Number(path.split('/').at(-2))
        done.add(n)
        if (n===1) throw Object.assign(Error('lost'),{status:0})
        return {}
      }
      if (path.endsWith('/complete')) {finished=true;return {}}
      return {uploadedParts:[...done],jobStatus:finished ? 'succeeded' : undefined}
    }
    await createUploader(api,{narrow,wait:async()=>{}}).upload(new Blob(['1234567']),scope)
    assert.equal(peak,narrow ? 2 : 3)
    assert.equal(puts,7)
    assert.equal(done.size,7)
  }
})

test('player renews the expired handle for the pinned cut and restores paused and playing states',async t=>{
  t.mock.timers.enable({apis:['setTimeout','Date'],now:10000})
  class Video extends EventTarget {
    paused = true
    currentTime = 0
    playbackRate = 1
    set src(url) { this.url=url;this.currentTime=0;this.playbackRate=1;this.paused=true }
    pause(){this.paused=true}
    async play(){this.paused=false}
    removeAttribute(){}
    load(){}
  }
  const video = new Video()
  const calls = []
  const target = {videoId,cutVersionId:'old'}
  let latest='old'
  const player = createPlayer(video,async(path,opts)=>{
    calls.push([path,opts.body])
    return {videoId,cutVersionId:opts.body.handle ? 'old' : latest,handle:'grant-'+calls.length,
      proxyAssetId:'asset',expiresAt:Date.now()+120000}
  },target)
  t.after(()=>player.close())
  await player.renew()
  video.dispatchEvent(new Event('loadedmetadata'))
  assert.equal(video.url,'/media/api/v1/playback/grant-1')
  assert.deepEqual(rates,[0.75,1,1.25,1.5,2])
  latest=target.cutVersionId='new'
  video.currentTime=17.135
  await video.play()
  video.playbackRate=1.5
  assert.equal(player.timecode(),17135)
  t.mock.timers.tick(120001)
  await player.renew()
  video.dispatchEvent(new Event('loadedmetadata'))
  assert.deepEqual([video.currentTime,video.paused,video.playbackRate],[17.135,false,1.5])
  video.pause()
  video.currentTime=6.001
  video.playbackRate=0.75
  video.dispatchEvent(new Event('error'))
  await player.renew()
  video.dispatchEvent(new Event('loadedmetadata'))
  assert.deepEqual([video.currentTime,video.paused,video.playbackRate],[6.001,true,0.75])
  assert.ok(calls.every(([path])=>path===videos+'/cuts/old/playback'))
  assert.deepEqual(calls.map(([,body])=>body),[{},{handle:'grant-1'},{handle:'grant-2'}])
})

test('all transcript formats preview and bind to the same cut with ASR skipped',async t=>{
  const {request,cut} = await mediaFixture(t)
  let version=1
  for (const [format,content] of [['txt','test clip'],['srt','1\n00:00:00,000 --> 00:00:01,000\ntest clip'],
    ['vtt','WEBVTT\n\n00:00.000 --> 00:01.000\ntest clip']]) {
    assert.match(transcriptPreview(format,content),/^1 段 .*test clip/)
    const result = await request(videos+'/cuts/'+cut.cutVersionId+'/transcript',{format,content,version})
    version = result.version
    assert.equal(result.asrSkipped,true)
    const active = (await request(videos+'/detail')).latestCut.transcript
    assert.equal(active.format,format)
    assert.equal(active.segmentCount,1)
    assert.equal(active.durationMs,format==='txt' ? null : 1000)
    assert.equal(transcriptLabel(active),'已绑定剪辑上传稿 · 已跳过云端 ASR（¥0 转写费）')
  }
  assert.throws(()=>transcriptPreview('srt','invalid'))
})

test('sync states, partial conflict allowlist and writer reference invalidation',async t=>{
  assert.deepEqual(['pending','CONTENT_SYNCING','VERIFIED','partial','CREATE_UNKNOWN','MANUAL_REVIEW'].map(syncLabel),
    ['排队中','处理中','已同步','部分成功','结果未知 · 待核对','人工处理'])
  const env = await mediaFixture(t)
  grant(env,'boss','boss')
  const {db,request} = env
  db.exec(`INSERT INTO dossier_bindings_v2(tenant_id,binding_id,video_id,dossier_kind,projection_policy,destination_id,
    space_id,parent_node_token,node_token,document_id,display_title,layout_version,acl_policy_version,last_attempted_video_version,
    status,updated_at) VALUES('test-a','test-binding','TEST-DEMO-001','canonical','company_internal_full_v1','duanzong_b',
      '1','test-private','test-node','test-doc','test','v2','v1',2,'partial',10);
    INSERT INTO external_operations(tenant_id,video_id,operation_id,binding_id,destination_id,space_id,parent_node_token,
      projection_policy,plan_hash,status,updated_at) VALUES('test-a','TEST-DEMO-001','test-op','test-binding','duanzong_b',
      '1','test-private','company_internal_full_v1','test-plan','FAILED',10);
    INSERT INTO external_operation_attempts VALUES('test-a','test-op',0,1,'sync','partial','hash',
      '{"conflicts":[{"anchorId":"intro","reason":"human_comment_preserved","raw":"test-private"}]}',11)`)
  const current = await request(videos+'/detail',undefined,200,'boss')
  assert.equal(current.sync.status,'partial')
  assert.deepEqual(current.sync.conflicts,[{anchorId:'intro',reason:'human_comment_preserved'}])
  assert.doesNotMatch(JSON.stringify(current),/test-private|test-doc/)
  const manuscript = {contentMarkdown:'标题：测试\n口播：测试口播'}
  const revision = await request(videos+'/manuscripts',{version:current.version,...manuscript},200,'boss')
  const preview = await request(videos+'/external-briefs/preview',{version:revision.version,skeleton:['question','summary']},200,'boss')
  const path = '/external-briefs/'+preview.exportId
  const payload = {contentSha256:preview.contentSha256}
  await request(path+'/approve',payload,200,'boss')
  await request(videos+'/manuscripts',{version:revision.version,...manuscript},200,'boss')
  const changed = await request(videos+'/detail',undefined,200,'boss')
  assert.equal(changed.briefs[0].stale,true)
  assert.equal((await request(path+'/export',payload,409,'boss')).error,'BRIEF_STALE')
  assert.doesNotMatch(JSON.stringify(changed.briefs),/测试口播/)
})


// The historical four-page DOM remains covered with its original controls and
// exact security assertions. Only this test bridge supplies the archived shell.
async function archivedShell(response){
  if(response.ok && response.headers.get('content-type')?.startsWith('text/html')){
    await response.body?.cancel()
    return readFile(new URL('../web/index.html',import.meta.url),'utf8')
  }
  return response.text()
}
test('archived four-page Chromium shell updates the real API and gates requests on wide and narrow screens',
  {timeout:45000},async t=>{
    const {call,evaluate,until,errors} = await browser(t)
    const env = await mediaFixture(t)
    grant(env,'boss','boss')
    await env.request(adPath,{sourceKind:'haitun_excel',rows:[adRow]},200,'boss')
    const source = join(env.root,'test-clip.mp4')
    await promisify(execFile)('ffmpeg',['-v','error','-nostdin','-n','-f','lavfi','-i','testsrc2=size=180x320:rate=24:duration=2',
      '-f','lavfi','-i','sine=frequency=440:duration=2','-c:a','aac','-threads','2','-c:v','libx264','-pix_fmt','yuv420p',source],
      {timeout:30000,windowsHide:true})
    const handler = createMediaProcessingHandler({db:env.db,storage:env.storage,workRoot:env.root})
    const requests=[],ranges=[]
    let who = 'boss'
    // This isolated test bridge supplies the internal session on the server side only.
    const bridge = createServer(async(req,res)=>{
      if (!req.url.startsWith('/media')) {res.writeHead(404);res.end();return}
      requests.push(req.url)
      if (req.method==='GET' && req.url.startsWith('/media/assets/') && !req.url.startsWith('/media/assets/original/')) {
        const rel=req.url.slice('/media/assets/'.length)
        const target=rel==='shared/transcript.mjs'?'../shared/parsers/transcript-text.mjs':rel==='shared/manuscript.mjs'?'../shared/parsers/manuscript.mjs':rel==='shared/cloud-links.mjs'?'../shared/parsers/cloud-links.mjs':'../web/'+rel
        const body=await readFile(new URL(target,import.meta.url),'utf8')
        return res.writeHead(200,{'content-type':(target.endsWith('.css')?'text/css':'text/javascript')+'; charset=utf-8','cache-control':'no-store'}).end(body)
      }
      const authorization = env.tokens[who]
      const headers = {authorization,origin:env.config.officeOrigin}
      if (req.headers.range) {
        ranges.push(req.headers.range)
        headers.range = req.headers.range
      }
      const chunks=[]
      for await (const bytes of req) chunks.push(bytes)
      if (req.method!=='GET') {
        assert.equal(req.headers['x-csrf-token'],'test-proof')
        headers['x-csrf-token']=sha256(authorization)
        headers['content-type']=req.headers['content-type']
        headers['idempotency-key']=req.headers['idempotency-key']
      }
      const response = await env.call(req.url==='/media' ? '/media/' : req.url,{method:req.method,headers,
        body:chunks.length ? Buffer.concat(chunks) : undefined})
      if (req.url.endsWith('/complete')) {
        assert.equal(await runOnce({...env.worker,handlers:{'media.process':handler}}),'succeeded')
      }
      if (response.headers.get('content-type')==='video/mp4') {
        res.writeHead(response.status,Object.fromEntries([...response.headers].filter(([k])=>
          ['accept-ranges','content-length','content-range','content-type'].includes(k))))
        return res.end(Buffer.from(await response.arrayBuffer()))
      }
      const body = (await archivedShell(response)).replace('__MEDIA_CSRF_TOKEN__','test-proof')
      assert.ok(!body.includes(authorization.slice(7)))
      res.writeHead(response.status,{'content-type':response.headers.get('content-type'),
        'content-security-policy':response.headers.get('content-security-policy') ?? "default-src 'none'",
        'cache-control':'no-store','x-csrf-token':'test-proof'})
      res.end(body)
    })
    bridge.listen(0,'127.0.0.1')
    await once(bridge,'listening')
    t.after(()=>{bridge.close();bridge.closeAllConnections()})
    const visit = async (path,expected)=>{
      const url = 'http://127.0.0.1:'+bridge.address().port+'/media'+path
      await call('Page.navigate',{url})
      await until('location.href==='+JSON.stringify(url)+' && document.body?.textContent.includes('+JSON.stringify(expected)+')')
      assert.equal(await evaluate('document.documentElement.scrollWidth<=innerWidth'),true,path)
    }
    const hit=clickVisible({evaluate,until})
    const tab=name=>hit('[data-action='+name+']')
    const viewport = width=>call('Emulation.setDeviceMetricsOverride',{width,height:850,mobile:width<700,deviceScaleFactor:1})
    for (const width of [1280,375]) {
      await viewport(width)
      await visit('','领新片号')
      assert.equal(await evaluate('document.querySelectorAll("nav a").length'),4)
      await visit('/studio','返回看板')
      assert.equal(await evaluate('!!document.querySelector("[data-action=receipts]")'),false)
      await visit('/ads','授权账号候选区')
      const candidate='[data-panel=candidates] article[data-video-id=TEST-DEMO-001]'
      assert.equal(await evaluate(`document.querySelector("${candidate} dd[data-field=cashSpendFen]").textContent`),'0 分')
      assert.equal(await evaluate(`document.querySelector("${candidate} dd[data-field=cashSpendFen-yuan]").textContent`),'¥0.00')
      await visit('/rules','平台违禁词库')
      assert.equal(await evaluate('document.querySelectorAll("main button").length'),2)
    }
    assert.deepEqual(await evaluate('[...document.querySelectorAll("main button")].map(b=>b.dataset.action)'),['refresh-08','refresh-09'])
    await tab('refresh-08')
    await until('document.body.textContent.includes("只读同步尚未启用")')
    await visit('','领新片号')
    await tab('create')
    await until('document.querySelector("[name=assignedEditorId]")?.options.length>1')
    assert.deepEqual(await evaluate('[...document.querySelectorAll("select[name^=assigned]")].map(n=>n.value)'),['','',''])
    await evaluate(`(() => {
      const form = document.querySelector('form[data-action=create-video]')
      if (!form.checkVisibility()) throw Error('Creation form hidden')
      for (const [name,value] of Object.entries({topicTitle:'<b>Test</b>',businessDate:'2026-12-21',
        assignedShooterId:'shoot',assignedEditorId:'edit'})) form.elements[name].value=value
      form.requestSubmit()
      form.requestSubmit()
    })()`)
    await until('document.body.textContent.includes("已创建")')
    assert.equal(await evaluate('document.querySelector("main b")'),null)
    assert.equal(await evaluate('document.querySelector(".drawer-head h2").textContent'),'<b>Test</b>')
    assert.equal(env.db.prepare('SELECT count(*) n FROM video_cards').get().n,2)
    who='edit'
    await visit('/studio','返回看板')
    await evaluate(`(() => {
      const select=document.querySelector('[name=video]')
      select.value='TEST-DEMO-001'
      select.dispatchEvent(new Event('change'))
    })()`)
    await until('document.querySelector(".desk")?.dataset.videoId==="TEST-DEMO-001"')
    await tab('transcript')
    await until('document.body.textContent.includes("保存这版字幕")')
    await evaluate(`(() => {
      const area=document.querySelector('[name=content]')
      area.value='test transcript'
      area.dispatchEvent(new Event('input'))
      area.form.requestSubmit()
    })()`)
    await until('document.body.textContent.includes("无需另行转写")')
    assert.equal((await env.request(videos+'/detail')).cuts[0].transcript.asrSkipped,true)
    await tab('upload')
    await hit('summary','单独上传视频')
    const root = (await call('DOM.getDocument')).root.nodeId
    const file = await call('DOM.querySelector',{nodeId:root,selector:'input[name=source]'})
    await call('DOM.setFileInputFiles',{nodeId:file.nodeId,files:[source]})
    await evaluate('document.querySelector("input[name=source]").form.requestSubmit()')
    await until('document.body.textContent.includes("确认送审")')
    await until('document.querySelector("select[name=designatedReviewerId]")?.value==="review"')
    await evaluate('document.querySelector("select[name=designatedReviewerId]").form.requestSubmit()')
    await until('document.querySelector("video")?.getAttribute("aria-label")==="720p 审片视频"')
    await tab('load-playback')
    await until('document.querySelector("video")?.readyState>=1')
    assert.deepEqual(await evaluate(`(() => {
      const clip = document.querySelector('video')
      clip.currentTime=0.625
      clip.playbackRate=1.5
      return [clip.videoWidth,clip.videoHeight]
    })()`),[720,1280])
    await until('!document.querySelector("video").seeking')
    await evaluate(`(() => {
      const clip=document.querySelector('video')
      clip.dataset.old=clip.src
      clip.dispatchEvent(new Event('error'))
    })()`)
    await until(`(() => {
      const clip=document.querySelector('video')
      return clip.src!==clip.dataset.old && clip.readyState>=1 && !clip.seeking
    })()`)
    assert.deepEqual(await evaluate(`(() => {
      const clip=document.querySelector('video')
      return [clip.currentTime,clip.playbackRate,clip.paused]
    })()`),[0.625,1.5,true])
    assert.ok(ranges.some(r=>r.startsWith('bytes=0-')))
    grant(env,'deputy','acting_reviewer')
    const clip = videos+'/cuts/'+env.cut.cutVersionId
    const note = await env.request(clip+'/review-notes',{timecodeMs:625,severity:'must_fix',body:'test'},200,'review')
    const delegation = await env.request(clip+'/delegations',{actingReviewerId:'deputy',expiresAt:Date.now()+60000},200,'review')
    const delegated = await env.request(videos+'/detail',undefined,200,'deputy')
    assert.equal(delegated.cuts[0].delegations[0].delegationId,delegation.delegationId)
    assert.equal(delegated.cuts[0].notes[0].timecodeMs,625)
    assert.ok(!delegated.cuts[0].allowedActions.includes('review.approve'))
    who='review'
    await visit('/studio','返回看板')
    await evaluate(`(() => {
      const select=document.querySelector('[name=video]')
      select.value='TEST-DEMO-001'
      select.dispatchEvent(new Event('change'))
    })()`)
    const click=text=>hit('[data-panel] button',text)
    await until('document.querySelector("[data-panel=review] .note .badge.bad")?.textContent==="必改"')
    assert.equal(await evaluate('document.querySelector(".note [data-action=seek-note]").dataset.timecodeMs'),'625')
    await click('确认解决')
    await until('document.body.textContent.includes("确认终审")')
    await tab('delegation')
    await click('撤销委派')
    await until('document.querySelector("[data-panel=delegation]")?.textContent.includes("暂无有效委派")')
    await tab('review')
    await until('document.body.textContent.includes("确认终审") && !document.body.textContent.includes("撤销委派")')
    const resolved = await env.request(videos+'/detail',undefined,200,'review')
    assert.equal(resolved.cuts[0].notes[0].noteId,note.noteId)
    assert.equal(resolved.cuts[0].notes[0].status,'resolved')
    assert.deepEqual(resolved.cuts[0].delegations,[])
    const {approvalId} = await env.request(clip+'/approve',{version:resolved.cuts[0].version},200,'review')
    const release = await env.request(videos+'/publish-tasks',{approvalId,platform:'douyin',accountId:'account'},200,'review')
    const task = '/publish-tasks/'+release.taskId
    const claimed = await env.request(task+'/claim',{version:1},200,'edit')
    const receipt = {actualPublisherId:'edit',publishedAt:Date.now(),reason:'test',platformPostId:'test-post'}
    const posted = await env.request(task+'/receipt',{version:claimed.version,...receipt},200,'review')
    await env.request(task+'/receipt',{...receipt,version:posted.version,platformPostId:'test-post-two'},200,'review')
    const released = await env.request(videos+'/detail',undefined,200,'review')
    assert.equal(released.latestCut.approval.approvalId,approvalId)
    assert.equal(released.publishTasks[0].revisionCount,2)
    assert.deepEqual(released.publishTasks[0].revisions.map(r=>[r.actualPublisherId,r.recordedByPersonId]),
      [['edit','review'],['edit','review']])
    await hit('#refresh')
    await tab('receipts')
    await until('document.querySelector("[data-panel=receipts]")?.textContent.includes("账号发布回执")')
    assert.deepEqual(await evaluate('[...document.querySelectorAll(".revision .byline")].map(r=>r.textContent)'),
      ['实际发布人 edit记录人 review','实际发布人 edit记录人 review'])
    for (who of ['edit','shoot','admin']) {
      requests.length=0
      await visit('','TEST-DEMO-001')
      assert.equal(await evaluate('!!document.querySelector("nav a[href*=ads]")'),false)
      await visit('/ads','当前无资金查看权限')
      assert.ok(!requests.some(path=>/ad-candidates|performance|ai-budget|sales-quality/.test(path)))
    }
    assert.deepEqual(errors,[])
  })


test('enabled rules refresh only reads approved tables and rechecks authority before activation',async t=>{
  const env = setup(t)
  const {db,config,signed} = env
  const authorization = 'Bearer '+exchangeSession(signed(),env).token
  env.grants('boss')
  const reads=[],checks=[]
  let drift=false,invalid=false
  const schemas = Object.fromEntries(['pacing_rules','banned_words'].map(kind=>[kind,
    tables[kind].fields.map(field_name=>({field_name,type:1}))]))
  const client = {
    async listFields(table) {
      reads.push(table.targetId)
      return drift ? [] : table.fields.map(field_name=>({field_name,type:1}))
    },
    async listRecords(table) {
      reads.push(table.targetId)
      return invalid ? [] : [{record_id:'test-01',fields:Object.fromEntries(table.fields.map(name=>[name,'测试']))}]
    }
  }
  const call = await listen(t,{...config,capabilities:{feishu:true}},{db,
    authorityClient:{async checkAuthorization({action}){checks.push(action);return {status:'VALID'}}},
    ruleReader:{client,schemas,review:()=>true,assertAuthorized:()=>true,ttlMs:60000}})
  const refresh = (kind,key=randomUUID(),headers={})=>call('/media/api/v1/rules/'+kind+'/refresh',
    {method:'POST',body:'{}',headers:{authorization,origin:config.officeOrigin,'x-csrf-token':sha256(authorization),
      'idempotency-key':key,'content-type':'application/json',...headers}})
  const center = async()=> (await call('/media/api/v1/rules/center',{headers:{authorization}})).body.rules
  assert.equal((await refresh('other')).status,404)
  assert.equal((await refresh('banned_words',randomUUID(),{origin:'https://other.example.invalid'})).status,403)
  const key = randomUUID()
  const first = await refresh('pacing_rules',key)
  assert.equal(first.body.status,'ACTIVE')
  assert.deepEqual(checks,['rules.08.refresh','rules.08.refresh','rules.08.refresh'])
  assert.deepEqual(await refresh('pacing_rules',key),first)
  assert.deepEqual(reads,['08','08'])
  assert.equal((await center())[0].itemCount,1)
  assert.equal((await refresh('banned_words',key)).status,409)
  invalid=true
  assert.equal((await refresh('banned_words')).body.status,'INVALID_CONTENT')
  drift=true
  assert.equal((await refresh('pacing_rules')).body.status,'SCHEMA_DRIFT')
  assert.deepEqual((await center()).map(r=>r.status),['SCHEMA_DRIFT','INVALID_CONTENT'])
  assert.deepEqual(reads,['08','08','09','09','08'])
  assert.ok(checks.includes('rules.09.refresh'))
})

test('editor transcript evidence identifiers remain usable without weakening phone rejection',()=>{
  const unsafe='feffffff-ffff-4abc-8fff-0100000000af'
  const safe='feffffff-ffff-4abc-8fff-0a0b0c0d0e0f'
  const validate = id=>validateAiAnalysisOutput({schema:'xsj.video-analysis.v2',
    recommendations:[{role:'editor',action:'test',evidence_id:id}]},[id])
  assert.throws(()=>validate(unsafe),/Sensitive/)
  const ids=[unsafe,safe]
  const id=transcriptIdForEvidence(()=>ids.shift())
  assert.equal(id,safe)
  assert.equal(validate(id),true)
  assert.throws(()=>transcriptIdForEvidence(()=>unsafe),/UNAVAILABLE/)
})

test('过期响应不能覆盖最新 CSRF 或发起旧轮跳转',async()=>{
  const meta={content:'start'}
  let release,redirects=0
  const late=new Promise(resolve=>{release=resolve})
  const api=createClient({meta,redirect:()=>redirects++,fetcher:path=>path.endsWith('/me') ?
    Response.json({ok:true},{headers:{'x-csrf-token':'latest'}}) : late})
  const controller = new AbortController()
  const old = api('/videos',{signal:controller.signal})
  controller.abort()
  await api('/me')
  release(Response.json({},{status:401,headers:{'x-csrf-token':'stale'}}))
  await assert.rejects(old)
  assert.equal(redirects,0)
  assert.equal(meta.content,'latest')
})

test('播放器关闭后迟到拒绝静默，上传离页后忽略晚到进度',async()=>{
  const video = Object.assign(new EventTarget(),{pause(){},removeAttribute(){},load(){}})
  let reject,release,events=0
  const player = createPlayer(video,()=>new Promise((_,fail)=>{reject=fail}),{videoId,cutVersionId:'test'},()=>events++)
  video.dispatchEvent(new Event('error'))
  player.close()
  reject(Error('late'))
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(events,0)
  const scope={videoId,cutVersionId:'test'}
  const uploader = createUploader(()=>new Promise(resolve=>{release=resolve}),{progress:()=>events++})
  const upload = uploader.upload(new Blob(['test']),scope)
  uploader.close()
  release({...scope,status:'initiated',sessionId:'TEST-session',sessionVersion:1,expectedPartCount:1,partSizeBytes:4})
  await assert.rejects(upload)
  assert.equal(events,0)
})

test('旧版 375px 真实交接：52 行分页、混合失败、单篇纯文本、接收后按次领取及清空', {timeout:35000}, async t=>{
  const {call,evaluate,until,errors} = await browser(t)
  const env = await mediaFixture(t,{credentialKeys:new Map([['v1',randomBytes(32)]]),credentialKeyVersion:'v1'})
  const {db,request} = env
  const path = '/videos/TEST-BATCH-51'
  for (let n=1;n<=51;n++) {
    const id='TEST-BATCH-'+n
    db.prepare("INSERT INTO videos VALUES('test-a',?,'project','line','account',1,0)").run(id)
    db.prepare(`INSERT INTO video_cards(tenant_id,video_id,destination_id,topic_title,business_date,creator_person_id,
      assigned_shooter_id,assigned_editor_id,publish_policy_mode,archive_status,created_at,updated_at)
      VALUES('test-a',?,'duanzong_b','test','2026-12-22','review','shoot','edit','mixed','active',?,?)`).run(id,n,n)
  }
  for (const version of [1,2]) await request(path+'/manuscripts',
    {version,contentMarkdown:'标题：测试\n口播：<b>逐版纯文本'+version+'</b>'},200,'review')
  let who='shoot',proofs=0
  const calls=[]
  const bridge = createServer(async(req,res)=>{
    if (!req.url.startsWith('/media')) {res.writeHead(404);res.end();return}
    calls.push(req.url)
    if (req.method==='GET' && req.url.startsWith('/media/assets/') && !req.url.startsWith('/media/assets/original/')) {
      const rel=req.url.slice('/media/assets/'.length)
      const target=rel==='shared/transcript.mjs'?'../shared/parsers/transcript-text.mjs':rel==='shared/manuscript.mjs'?'../shared/parsers/manuscript.mjs':rel==='shared/cloud-links.mjs'?'../shared/parsers/cloud-links.mjs':'../web/'+rel
      const body=await readFile(new URL(target,import.meta.url),'utf8')
      return res.writeHead(200,{'content-type':(target.endsWith('.css')?'text/css':'text/javascript')+'; charset=utf-8','cache-control':'no-store'}).end(body)
    }
    const authorization=env.tokens[who]
    const headers={authorization,origin:env.config.officeOrigin}
    const chunks=[]
    for await (const bytes of req) chunks.push(bytes)
    if (req.method==='POST') {
      assert.equal(req.headers['x-csrf-token'],'TEST-proof')
      headers['x-csrf-token']=sha256(authorization)
      headers['content-type']='application/json'
      headers['idempotency-key']=req.headers['idempotency-key']
      if (req.url.endsWith('/access')) {
        proofs++
        assert.deepEqual(JSON.parse(Buffer.concat(chunks)),{rawVersion:1})
      }
    }
    const response=await env.call(req.url==='/media' ? '/media/' : req.url,{method:req.method,headers,body:chunks.length ? Buffer.concat(chunks) : undefined})
    assert.equal(response.headers.get('cache-control'),'no-store')
    res.writeHead(response.status,{'content-type':response.headers.get('content-type'),'cache-control':'no-store',
      'content-security-policy':response.headers.get('content-security-policy') ?? "default-src 'none'",'x-csrf-token':'TEST-proof'})
    res.end((await archivedShell(response)).replace('__MEDIA_CSRF_TOKEN__','TEST-proof'))
  })
  bridge.listen(0,'127.0.0.1')
  await once(bridge,'listening')
  t.after(()=>{bridge.close();bridge.closeAllConnections()})
  const visit=async()=>{
    await call('Page.navigate',{url:'http://127.0.0.1:'+bridge.address().port+'/media'})
    await until('document.querySelector("[data-view=catalog] [data-video-id]")?.textContent.includes("TEST-BATCH-51")')
  }
  const hit=clickVisible({evaluate,until})
  const click=text=>hit('dialog button',text)
  const tab=key=>hit('[data-action='+key+']')
  const detail=n=>hit('[data-video-id=TEST-BATCH-'+n+'] [data-action=detail]')
  await call('Emulation.setDeviceMetricsOverride',{width:375,height:850,mobile:true,deviceScaleFactor:1})
  await visit()
  assert.equal(calls.filter(p=>p.includes('/manuscripts/')).length,0)
  await detail(51)
  await tab('manuscripts')
  assert.equal(calls.filter(p=>p.includes('/manuscripts/')).length,0)
  assert.ok(await evaluate('["已替代","已提交"].every(s=>document.body.textContent.includes(s))'))
  await hit('[data-panel=manuscripts] .line:first-of-type button','查看正文')
  await until('document.querySelector("pre")?.textContent.includes("逐版纯文本2")')
  assert.equal(await evaluate('document.querySelectorAll("pre b").length'),0)
  assert.equal(calls.filter(p=>p.includes('/manuscripts/')).length,1)
  await click('收起正文')
  assert.equal(await evaluate('document.querySelector("pre").textContent'),'')
  await tab('handoff')
  await evaluate('document.querySelector("[name=shareText]").value="http://example.invalid/test"')
  await click('交接原片')
  await until('document.querySelector("#notice").textContent.includes("重新复制 https://")')
  assert.equal(await evaluate('document.querySelector("[name=shareText]").value'),'')
  await tab('close')
  await tab('batch')
  assert.ok(await evaluate('document.querySelector(".batch-results").closest("details").open'))
  const inputs='document.querySelectorAll("form[data-action=batch-submit] input[type=password]")'
  assert.equal(await evaluate(inputs+'.length'),50)
  await click('下一页')
  assert.equal(await evaluate(inputs+'.length'),2)
  await click('上一页')
  await evaluate('for (const input of '+inputs+') input.value="http://example.invalid/test"')
  await click('逐片提交')
  await until('document.querySelectorAll(".batch-results .bad").length===50')
  assert.ok(await evaluate('document.querySelector("#notice.error").offsetHeight<150 && document.documentElement.scrollWidth<=375'))
  assert.ok(await evaluate('[...'+inputs+'].every(i=>!i.value && i.type==="password" && !i.spellcheck && i.autocomplete==="off")'))
  assert.ok(await evaluate('document.querySelector(".batch-results").textContent.includes("重新复制 https://")'))
  await evaluate(inputs+'[0].value="https://pan.baidu.com/s/TEST-private 提取码：8x9y--来自百度网盘超级会员v5的分享";'+inputs+'[1].value="invalid"')
  await click('逐片提交')
  await until('document.querySelectorAll(".batch-results .bad").length===1 && document.querySelectorAll(".batch-results .good").length===1')
  assert.equal(await evaluate('document.body.textContent.includes("8x9y")'),false)
  assert.equal(await evaluate('document.body.textContent.includes("领取网盘链接与提取码")'),false)
  who='edit'
  await visit()
  assert.equal(await evaluate('document.body.textContent.includes("领取网盘链接与提取码")'),false)
  await detail(51)
  await tab('handoff')
  assert.equal(await evaluate('document.body.textContent.includes("领取网盘链接与提取码")'),false)
  await click('接收第 1 版')
  const access='领取网盘链接与提取码'
  await until('document.body.textContent.includes("领取网盘链接与提取码")')
  assert.equal(proofs,0)
  await click(access)
  await until('!!document.querySelector(".delivery a")')
  assert.deepEqual(await evaluate('(()=>{const a=document.querySelector(".delivery a");return [a.href,a.target,a.rel,a.referrerPolicy,document.body.textContent.includes("8x9y")]})()'),
    ['https://pan.baidu.com/s/TEST-private','_blank','noopener noreferrer','no-referrer',true])
  assert.equal(await evaluate('performance.getEntriesByType("resource").some(r=>r.name.includes("pan.baidu.com"))'),false)
  await click('隐藏')
  assert.equal(await evaluate('document.body.textContent.includes("8x9y") || !!document.querySelector(".delivery a")'),false)
  await click(access)
  await until('!!document.querySelector(".delivery a")')
  await tab('close')
  await detail(50)
  await until('document.querySelector("[data-view=catalog] [data-video-id][aria-pressed=true]")?.textContent.includes("TEST-BATCH-50")')
  assert.equal(await evaluate('document.body.textContent.includes("8x9y")'),false)
  await tab('close')
  await detail(51)
  await tab('handoff')
  await click(access)
  await until('!!document.querySelector(".delivery a")')
  await call('Emulation.setVirtualTimePolicy',{policy:'advance',budget:60500})
  await until('!document.querySelector(".delivery a") && !document.body.textContent.includes("8x9y")')
  await call('Emulation.setVirtualTimePolicy',{policy:'pause'})
  await click(access)
  await until('!!document.querySelector(".delivery a")')
  await evaluate('window.dispatchEvent(new Event("pagehide"))')
  assert.equal(await evaluate('document.querySelector("main").childElementCount'),0)
  assert.equal(proofs,4)
  assert.deepEqual(errors,[])
})

test('分岗版 375px 拍摄逐片交接 52 条，单篇稿件按需查看，剪辑验收后短时领取', {timeout:35000},async t=>{
  let who='shoot'
  const {env,visit,call,evaluate,hit,until,requests,errors}=await desk(t,()=>who,{extra:false})
  const {db,request}=env
  const path='/videos/TEST-BATCH-51'
  for(let n=1;n<=51;n++){
    const id='TEST-BATCH-'+n
    db.prepare("INSERT INTO videos VALUES('test-a',?,'project','line','account',1,0)").run(id)
    db.prepare("INSERT INTO video_cards(tenant_id,video_id,destination_id,topic_title,business_date,creator_person_id,"+
      "assigned_shooter_id,assigned_editor_id,publish_policy_mode,archive_status,created_at,updated_at)"+
      " VALUES('test-a',?,'duanzong_b',?,'2026-12-22','review','shoot','edit','mixed','active',?,?)")
      .run(id,'批量作品 '+n,n,n)
  }
  for(const version of [1,2]) await request(path+'/manuscripts',
    {version,contentMarkdown:'标题：测试\n口播：<b>逐版纯文本'+version+'</b>'},200,'review')
  await call('Emulation.setDeviceMetricsOverride',{width:375,height:850,mobile:true,deviceScaleFactor:1})
  await visit('#make?page=board&card=TEST-BATCH-51','[data-action=history-manuscripts]')
  const reads=()=>requests.filter(p=>p.includes('/manuscripts/')).length
  const proofs=()=>requests.filter(p=>p.endsWith('/access')).length
  assert.equal(reads(),0)
  await hit('[data-action=history-manuscripts]')
  assert.equal(reads(),0)
  await until('document.querySelector("[data-revision]")?.checkVisibility()')
  assert.ok(await evaluate('["已替代","已提交"].every(s=>document.body.innerText.includes(s))'))
  await hit('[data-revision="2"] button','查看正文')
  await until('document.querySelector("pre.manuscript")?.textContent.includes("<b>逐版纯文本2</b>")')
  assert.equal(await evaluate('document.querySelectorAll("pre.manuscript b").length'),0)
  assert.equal(reads(),1)
  await hit('[data-revision="2"] button','收起正文')
  await until('!document.querySelector("pre.manuscript")')
  await evaluate('document.querySelector(".crew-send input").value="http://example.invalid/test"')
  await hit('.crew-send button.primary')
  await until('document.body.innerText.includes("重新复制 https://")')
  assert.equal(await evaluate('document.querySelector(".crew-send input").value'),'')
  await hit('button[aria-label=关闭]')
  await hit('[data-action=batch]')
  const panel='dialog.batch-handoff'
  const buttons=txt=>hit(panel+' button',txt)
  const inputs='document.querySelectorAll("form[data-action=batch-submit] input[type=password]")'
  await until(inputs+'.length===50')
  assert.ok(await evaluate('document.querySelector(".batch-results").closest("details").open'))
  await buttons('下一页')
  assert.equal(await evaluate(inputs+'.length'),2)
  await buttons('上一页')
  await evaluate('for (const input of '+inputs+') input.value="http://example.invalid/test"')
  await buttons('逐片提交')
  await until('document.querySelectorAll(".batch-results .bad").length===50')
  assert.ok(await evaluate('document.querySelector("dialog.batch-handoff [role=status]").offsetHeight<150 && document.documentElement.scrollWidth<=375'))
  assert.ok(await evaluate('[...'+inputs+'].every(i=>!i.value && i.type==="password" && !i.spellcheck && i.autocomplete==="off")'))
  assert.ok(await evaluate('document.querySelector(".batch-results").textContent.includes("重新复制 https://")'))
  await evaluate('document.querySelector("input[name=TEST-BATCH-51]").value="https://pan.baidu.com/s/TEST-private 提取码：8x9y--来自百度网盘超级会员v5的分享";'+
    'document.querySelector("input[name=TEST-BATCH-50]").value="invalid"')
  await buttons('逐片提交')
  await until('document.querySelectorAll(".batch-results .bad").length===1 && document.querySelectorAll(".batch-results .good").length===1')
  assert.equal(await evaluate('document.body.textContent.includes("8x9y")'),false)
  assert.equal(await evaluate('document.body.textContent.includes("领取网盘链接与提取码")'),false)
  assert.equal(db.prepare("SELECT count(*) n FROM shoot_handoffs WHERE video_id LIKE 'TEST-BATCH-%'").get().n,1)
  who='edit'
  await visit('/studio#make?page=board&card=TEST-BATCH-51','.crew-receive')
  assert.equal(await evaluate('document.body.textContent.includes("领取网盘链接与提取码")'),false)
  await hit('.crew-receive button.primary','确认接收，开始剪辑')
  const access='领取网盘链接与提取码'
  await until('document.body.innerText.includes("领取网盘链接与提取码")')
  assert.equal(proofs(),0)
  await hit('button',access)
  await until('!!document.querySelector(".delivery a")')
  assert.deepEqual(await evaluate('(()=>{const a=document.querySelector(".delivery a");return [a.href,a.target,a.rel,a.referrerPolicy,document.body.textContent.includes("8x9y")]})()'),
    ['https://pan.baidu.com/s/TEST-private','_blank','noopener noreferrer','no-referrer',true])
  assert.equal(await evaluate('performance.getEntriesByType("resource").some(r=>r.name.includes("pan.baidu.com"))'),false)
  await hit('.delivery button','隐藏')
  assert.equal(await evaluate('document.body.textContent.includes("8x9y") || !!document.querySelector(".delivery a")'),false)
  await hit('button',access)
  await until('!!document.querySelector(".delivery a")')
  await visit('/studio#make?page=board&card=TEST-BATCH-50','.crew-row')
  await until('!document.querySelector(".delivery a")')
  assert.equal(await evaluate('document.body.textContent.includes("8x9y")'),false)
  await visit('/studio#make?page=board&card=TEST-BATCH-51','.crew-receive')
  await hit('button',access)
  await until('!!document.querySelector(".delivery a")')
  await call('Emulation.setVirtualTimePolicy',{policy:'advance',budget:60500})
  await until('!document.querySelector(".delivery a") && !document.body.textContent.includes("8x9y")')
  await call('Emulation.setVirtualTimePolicy',{policy:'pause'})
  await hit('button',access)
  await until('!!document.querySelector(".delivery a")')
  await evaluate('window.dispatchEvent(new Event("pagehide"))')
  await until('!document.querySelector(".delivery a") && !document.body.textContent.includes("8x9y")')
  assert.equal(proofs(),4)
  assert.deepEqual(errors,[])
})

test('分岗版宽窄入口核对待入账原始分值与规则中心，只在授权岗位请求投流', {timeout:35000},async t=>{
  let who='review'
  const {env,visit,viewport,fit,hit,until,evaluate,requests,errors}=await desk(t,()=>who,{extra:false})
  await env.request(adPath,{sourceKind:'haitun_excel',rows:[adRow]},200,'review')
  for(const width of [1280,375]){
    await visit('#make?page=home','.x-drop')
    await viewport(width,850)
    await fit('home '+width)
    assert.equal(await evaluate('document.body.innerText.includes("运营投手")'),true)
    await visit('/studio#make?page=board','button.ticket[data-card=TEST-DEMO-001]')
    await fit('studio '+width)
    await visit('/ads#ads','input[aria-label=日报日期]')
    await evaluate('(()=>{const i=document.querySelector("input[aria-label=日报日期]");'+
      'Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(i,'+JSON.stringify(adRow.businessDate)+');'+
      'i.dispatchEvent(new Event("change",{bubbles:true}))})()')
    await until('document.querySelector(".reel-caption button")?.innerText.includes("需要核对")')
    assert.equal(await evaluate('document.querySelectorAll(".snapshot,[data-field=cashSpendFen]").length'),0)
    await hit('.reel-caption button')
    const entry='dialog article[data-video-id=TEST-DEMO-001]'
    await until('!!document.querySelector("'+entry+'")')
    assert.equal(await evaluate('document.querySelector("'+entry+' [data-field=cashSpendFen-yuan]").innerText'),'¥0.00')
    assert.equal(await evaluate('document.querySelector("'+entry+' [data-field=cashSpendFen]").checkVisibility()'),false)
    await hit(entry+' summary','查看来源明细')
    assert.equal(await evaluate('document.querySelector("'+entry+' [data-field=cashSpendFen]").innerText'),'¥0.00')
    assert.equal(await evaluate('document.querySelector("'+entry+' [data-field=wechatBeansFen]").innerText'),'¥0.30')
    assert.ok(await evaluate('document.querySelector("'+entry+'").innerText.includes("豆数量 5")'))
    await fit('candidate '+width)
    await visit('/rules#make?page=rules','[data-action=refresh-09]')
    await fit('rules '+width)
    assert.ok(await evaluate('document.body.innerText.includes("平台违禁词库")'))
    assert.deepEqual(await evaluate('[...document.querySelectorAll("main.rules [data-action]")].map(n=>n.dataset.action)'),['refresh-08','refresh-09'])
  }
  await hit('[data-action=refresh-08]')
  await until('document.body.innerText.includes("只读同步尚未启用")')
  for(const [role,expected] of [['edit','我的剪辑'],['shoot','我的拍摄'],['admin','我的任务']]){
    who=role
    requests.length=0
    await visit('/studio#make?page=board','main')
    await until('document.body.innerText.includes("'+expected+'")')
    await visit('/ads#ads','main')
    await until('document.body.innerText.includes("'+expected+'")')
    assert.equal(await evaluate('document.body.innerText.includes("投流日报") || document.body.innerText.includes("运营投手")'),false)
    assert.equal(await evaluate('!!document.querySelector("nav a[href*=ads]")'),false)
    assert.ok(!requests.some(path=>/ad-candidates|haitun-observations|performance|insights|ai-budget|sales-quality/.test(path)))
  }
  assert.deepEqual(errors,[])
})

test('分岗版同一 720p 成片续签保留位置，必改项和临时代审撤销，发布历史保留两次记录人', {timeout:35000},async t=>{
  const {env,visit,hit,until,evaluate,requests,errors}=await desk(t,'review',{extra:false})
  const {request,db,cut}=env
  db.exec("UPDATE media_role_grants SET role='acting_reviewer' WHERE person_id='other'")
  await prepareReview(env,{notes:false})
  const path=videos+'/cuts/'+cut.cutVersionId
  const note=await request(path+'/review-notes',{timecodeMs:625,severity:'must_fix',body:'检查开场'},200,'review')
  const delegation=await request(path+'/delegations',{actingReviewerId:'other',expiresAt:Date.now()+60000},200,'review')
  const delegated=await request(videos+'/detail',undefined,200,'other')
  assert.equal(delegated.cuts[0].delegations[0].delegationId,delegation.delegationId)
  assert.equal(delegated.cuts[0].notes[0].timecodeMs,625)
  assert.ok(!delegated.cuts[0].allowedActions.includes('review.approve'))
  await visit('/studio#make?page=board&card='+videoId,'.studio-desk')
  assert.equal(requests.filter(p=>p.endsWith('/playback')).length,0)
  await hit('.rv-play')
  await until('document.querySelector("video")?.readyState>=2 && !!document.querySelector(".review-pins [data-ms=\\"625\\"]")')
  assert.deepEqual(await evaluate('(()=>{const v=document.querySelector("video");v.pause();v.currentTime=.625;v.playbackRate=1.5;return [v.videoWidth,v.videoHeight]})()'),[720,1280])
  await until('!document.querySelector("video").seeking')
  await evaluate('(()=>{const v=document.querySelector("video");v.dataset.before=v.src;v.dispatchEvent(new Event("error"))})()')
  await until('(()=>{const v=document.querySelector("video");return v.src!==v.dataset.before && v.readyState>=1 && !v.seeking})()')
  assert.deepEqual(await evaluate('(()=>{const v=document.querySelector("video");return [v.currentTime,v.playbackRate,v.paused]})()'),[0.625,1.5,true])
  assert.equal(requests.filter(p=>p.endsWith('/playback')).length,2)
  assert.ok(await evaluate('document.body.innerText.includes("必改")'))
  await hit('button','确认解决')
  await until('document.body.innerText.includes("已解决")')
  await hit('[data-action=delegate-panel]')
  await hit('button','撤销委派')
  await until('!document.body.innerText.includes("撤销委派")')
  const latest=await request(videos+'/detail',undefined,200,'review')
  assert.equal(latest.cuts[0].notes[0].noteId,note.noteId)
  assert.equal(latest.cuts[0].notes[0].status,'resolved')
  assert.deepEqual(latest.cuts[0].delegations,[])
  const {approvalId}=await request(path+'/approve',{version:latest.latestCut.version},200,'review')
  const {taskId}=await request(videos+'/publish-tasks',{approvalId,platform:'douyin',accountId:'account'},200,'review')
  const task='/publish-tasks/'+taskId
  const claimed=await request(task+'/claim',{version:1},200,'edit')
  const payload={actualPublisherId:'edit',publishedAt:Date.now(),reason:'测试登记',platformPostId:'TEST-POST-A'}
  db.exec("UPDATE media_role_grants SET role='ops' WHERE person_id='review'")
  const posted=await request(task+'/receipt',{...payload,version:claimed.version},200,'review')
  await request(task+'/receipt',{...payload,platformPostId:'TEST-POST-B',reason:'测试更正',version:posted.version},200,'review')
  await visit('#make?page=board&card='+videoId,'.post-item .revision')
  await hit('.post-record summary')
  await until('document.querySelectorAll(".post-record details[open] .revision").length===2')
  assert.deepEqual(await evaluate('[...document.querySelectorAll(".post-item .revision .byline")].map(r=>r.textContent)'),
    ['实际发布人 edit记录人 review','实际发布人 edit记录人 review'])
  assert.ok(await evaluate('["TEST-POST-A","TEST-POST-B"].every(id=>document.querySelector(".post-record").innerText.includes(id))'))
  assert.deepEqual(errors,[])
})
