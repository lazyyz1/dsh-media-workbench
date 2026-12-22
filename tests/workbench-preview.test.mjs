import assert from 'node:assert/strict'
import {writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import test from 'node:test'
import {mediaFixture,videos,videoId} from './support/media.mjs'
import {listen} from './support/office.mjs'
import {desk,ready} from './support/workbench.mjs'
import {sha256} from '../shared/contracts/office-identity-v1.mjs'

const list='/workbench/videos',detail='/workbench'+videos+'/detail'
test('本地已验关键帧经播放授权单独领取，禁外部适配器、旧版、过期、异常证据及普通列表携片', {timeout:35000},async t=>{
  const env=await mediaFixture(t)
  const {db,request,call,tokens,storage,cut:{cutVersionId}}=env
  const url=videos+'/cuts/'+cutVersionId+'/preview'
  const advertised=async (who='edit')=>{
    const brief=(await request(list,undefined,200,who)).videos[0]
    const full=await request(detail,undefined,200,who)
    assert.equal(brief.latestCut.hasPreview,full.latestCut.hasPreview)
    assert.doesNotMatch(JSON.stringify([brief,full]),/base64|tenants\/|objectKey|image\/jpeg|objectVersionId|playbackHandle/)
    return brief.latestCut.hasPreview
  }
  assert.equal(await advertised(),undefined)
  await ready(env,{notes:false})
  assert.equal(await advertised(),true)
  assert.equal(await advertised('review'),true)
  assert.ok((await request(detail)).latestCut.allowedActions.includes('playback.issue'))
  for (const path of ['/videos',videos+'/detail']) assert.doesNotMatch(JSON.stringify(await request(path)),/hasPreview/)
  const response=await call(url,{headers:{authorization:tokens.review}})
  assert.equal(response.status,200)
  assert.equal(response.headers.get('cache-control'),'no-store')
  const result=await response.json()
  assert.deepEqual(Object.keys(result).sort(),['base64','cutVersionId','mime','videoId'])
  assert.deepEqual([result.videoId,result.cutVersionId,result.mime],[videoId,cutVersionId,'image/jpeg'])
  const image=Buffer.from(result.base64,'base64')
  assert.equal(image.subarray(0,3).toString('hex'),'ffd8ff')
  assert.ok(image.length>100 && image.length<=512*1024)
  assert.equal((await call(url)).status,401)
  for(const person of ['shoot','admin','other']) {
    assert.equal(await advertised(person),undefined)
    await request(url,undefined,403,person)
  }
  await request(url+'?assetId=test',undefined,400)
  await request(url.replace(cutVersionId,'TEST-invalid'),undefined,403)
  let calls=0
  const impostor={...storage,async getObjectRange(){calls++},async headObject(){calls++}}
  for(const opts of [{storage:impostor,offline:true},{storage,videoPrefix:'TEST-'},{storage,offline:false}]) {
    const api=await listen(t,env.config,{db,authorityClient:env.authorityClient,...opts})
    const get=path=>api('/media/api/v1'+path,{headers:{authorization:tokens.edit}})
    assert.equal((await get(detail)).body.latestCut.hasPreview,undefined)
    assert.equal((await get(url)).status,404)
  }
  assert.equal(calls,0)
  for(const [fault,restore] of [
    ["UPDATE video_cards SET archive_status='archived'","UPDATE video_cards SET archive_status='active'"],
    ["UPDATE media_assets SET lifecycle_status='pending_delete' WHERE asset_kind='proxy_720p'","UPDATE media_assets SET lifecycle_status='verified'"],
    ["UPDATE media_assets SET lifecycle_status='pending_delete' WHERE asset_kind='keyframe'","UPDATE media_assets SET lifecycle_status='verified'"],
    ["UPDATE shoot_handoffs SET status='rejected'","UPDATE shoot_handoffs SET status='accepted'"],
    ["UPDATE media_audit_events SET action='missing' WHERE action='media.verified'","UPDATE media_audit_events SET action='media.verified' WHERE action='missing'"],
  ]) {
    db.exec(fault)
    try {
      assert.equal(await advertised(),undefined,fault)
      const result=await call(url,{headers:{authorization:tokens.edit}})
      assert.equal(result.status,403,fault)
      assert.doesNotMatch(await result.text(),/base64|tenants\/|image\/jpeg/)
    } finally {db.exec(restore)}
  }
  env.control.status='UNAVAILABLE'
  await request(url,undefined,503)
  env.control.status='VALID'
  const key=db.prepare("SELECT object_key FROM media_assets WHERE asset_kind='keyframe' AND sha256=?").get(sha256(image)).object_key
  await writeFile(join(storage.root,sha256(key),'data'),Buffer.alloc(image.length))
  await request(url,undefined,409)
  await env.reserve()
  assert.equal(await advertised(),undefined)
  await request(url,undefined,403)
})

test('有权的工作台画出已验帧，撤掉审片岗位并刷新后不再取图，不预取播放凭据', {timeout:35000},async t=>{
  const {env,visit,viewport,requests,call,until,evaluate,errors}=await desk(t)
  await ready(env,{notes:false})
  await viewport(1440,900)
  await visit('#make?page=calendar','.sp-main')
  const selector='.sp-work[data-tone=review] .sp-work-title img'
  await until('document.querySelector("'+selector+'")?.naturalWidth>0')
  assert.equal(await evaluate('(()=>{const image=document.querySelector("'+selector+'");'+
    'const ctx=document.createElement("canvas").getContext("2d");ctx.drawImage(image,0,0);return ctx.getImageData(0,0,1,1).data[3]})()'),255)
  assert.ok(requests.some(path=>path.endsWith('/preview')))
  assert.ok(!requests.some(path=>path.includes('/playback')))
  env.db.exec("UPDATE media_role_grants SET role='shooter' WHERE person_id='review'")
  requests.length=0
  await call('Page.reload',{ignoreCache:true})
  await until('!!document.querySelector(".sp-main .sp-work[data-tone=review]") && !document.querySelector(".sp-work[data-tone=review] img")')
  await evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))')
  assert.ok(requests.some(path=>path.endsWith('/workbench/original')))
  assert.ok(!requests.some(path=>path.includes('/preview') || path.includes('/frames/') || path.includes('/playback')))
  assert.equal(await evaluate('document.querySelectorAll(".sp-work img").length'),0)
  assert.deepEqual(errors,[])
})

test('飞书后台写表未完成时，先展示未知和冲突，再展示作业结果，旧文档已核对不能遮挡失败',async t=>{
  const {db,request}=await mediaFixture(t)
  db.exec(`INSERT INTO dossier_bindings_v2(tenant_id,binding_id,video_id,dossier_kind,projection_policy,destination_id,
    space_id,parent_node_token,node_token,document_id,display_title,layout_version,acl_policy_version,last_attempted_video_version,
    status,updated_at) VALUES('test-a','test-binding','TEST-DEMO-001','canonical','company_internal_full_v1','duanzong_b',
      '1','test-parent','test-node','test-doc','test','v2','v1',2,'synced',10);
    INSERT INTO external_operations(tenant_id,video_id,operation_id,binding_id,destination_id,space_id,parent_node_token,
      projection_policy,plan_hash,status,updated_at) VALUES('test-a','TEST-DEMO-001','test-op','test-binding','duanzong_b',
      '1','test-parent','company_internal_full_v1','test-plan','VERIFIED',10);
    INSERT INTO outbox_jobs VALUES('test-a','review',1,1,1,'test-job','TEST-DEMO-001',2,'dossier.sync','TEST-KEY','test','retry',2)`)
  const check=async expected=>{
    assert.equal((await request(list)).videos[0].sync.status,expected)
    assert.equal((await request(detail)).sync.status,expected)
  }
  for(const state of ['retry','dead_letter','approval_required','cancelled','running','pending']) {
    db.prepare('UPDATE outbox_jobs SET status=?').run(state)
    await check(state)
  }
  db.exec("UPDATE dossier_bindings_v2 SET status='partial'")
  await check('partial')
  for(const state of ['CREATE_UNKNOWN','MANUAL_REVIEW']) {
    db.prepare('UPDATE external_operations SET status=?').run(state)
    await check(state)
  }
})
