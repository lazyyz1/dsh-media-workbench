import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { backup } from 'node:sqlite'
import { Worker } from 'node:worker_threads'
import { once } from 'node:events'
import { setTimeout as sleep } from 'node:timers/promises'
import { readFile } from 'node:fs/promises'
import { mediaFixture,admin,capacity,videoId,videos,sessions,noon } from './support/media.mjs'
import { sha256,paths } from '../shared/contracts/office-identity-v1.mjs'
import { applyEmploymentRevocation } from '../server/auth/session-service.mjs'
import { openDatabase } from '../server/db/connection.mjs'
import { loadConfig } from '../server/config.mjs'
import { validateCosEndpoint,MiB } from '../server/storage/storage-contract.mjs'
import { createTencentCosAdapter } from '../server/storage/tencent-cos.mjs'
import { reapExpiredUploadSessions } from '../server/storage/upload-session.mjs'
import { requestAssetDeletion,executeAssetDeletion,restorePendingAsset,recoveryMs } from '../server/storage/asset-integrity.mjs'
import { claimNextJob,renewLease,completeJob,failOrRetryJob,reclaimExpiredLeases,runOnce } from '../worker/consumer.mjs'
import { inProtectionWindow,reservationBytes } from '../worker/scheduler.mjs'
import { createMediaWorker } from '../worker/index.mjs'

const bucket = 'test-media-1234567890', region = 'ap-guangzhou'
const endpoint = 'https://test-media-1234567890.cos.ap-guangzhou.myqcloud.com'
const auth = () => ({ enabled:true,bucket,region,secretId:randomUUID(),secretKey:randomUUID() })
const ref = { objectKey:'test/asset',uploadId:'test-upload' }
const part = { partNumber:1,sizeBytes:4,etag:'"test-tag"' }
const row = db => db.prepare('SELECT * FROM upload_sessions ORDER BY rowid DESC LIMIT 1').get()
const job = db => db.prepare('SELECT * FROM worker_jobs ORDER BY rowid DESC LIMIT 1').get()

test('SDK 唯一直接可选依赖精确锁版，拒绝伪造桶、地域、内网拼法、非标准域名与隐式凭据',async () => {
  const pkg = JSON.parse(await readFile('package.json'))
  const lock = JSON.parse(await readFile('package-lock.json'))
  const name = 'cos-nodejs-sdk-v5'
  assert.deepEqual(pkg.optionalDependencies,{ [name]:'3.0.0' })
  assert.deepEqual(lock.packages[''].optionalDependencies,pkg.optionalDependencies)
  assert.equal(lock.packages['node_modules/'+name].version,'3.0.0')
  assert.equal(validateCosEndpoint({ bucket,region,endpoint }),endpoint)
  for (const patch of [{ bucket:'No-AppId' },{ bucket:'test-0' },{ region:'ap/xx' },{ region:'invalid-xx' },
    { endpoint:endpoint.replace('.cos.','.cos-internal.') },{ endpoint:'https://example.invalid' },
    { endpoint:endpoint.replace('https:','http:') },{ endpoint:endpoint+'@example.invalid' },
    { enabled:false },...['secretId','secretKey','bucket','region'].map(k => ({ [k]:undefined }))])
    assert.throws(() => createTencentCosAdapter({ ...auth(),...patch }))
  assert.throws(() => createTencentCosAdapter())
  assert.equal(loadConfig({ MEDIA_STORAGE_ENABLED:'true' }).capabilities.storage,false)
  const { secretId,secretKey } = auth()
  const config = loadConfig({ MEDIA_STORAGE_ENABLED:'true',MEDIA_STORAGE_BUCKET:bucket,MEDIA_STORAGE_REGION:region,
    MEDIA_STORAGE_ACCESS_KEY:secretId,MEDIA_STORAGE_SECRET_KEY:secretKey })
  assert.equal(config.capabilities.storage,true)
  assert.equal(config.createStorage().endpoint,endpoint)
  for (const secret of [secretId,secretKey]) assert.ok(!JSON.stringify(config).includes(secret))
})

test('官方 SDK 离线签单分片 PUT，精确签名 Host、长度及两个参数，错误和返回值均脱敏',async () => {
  const options = auth()
  let seen
  const cos = createTencentCosAdapter({ ...options,transport:async (url,init) => {
    seen = { url:new URL(url),init }
    throw new Error(options.secretKey+url)
  } })
  const signed = await cos.signUploadPart({ ...ref,partNumber:2,contentLength:4,expiresAt:Date.now()+30000 })
  assert.match(signed.url,/^\/media\/api\/v1\/uploads\/parts\/[a-f0-9-]+$/)
  const put = { ...ref,ticket:signed.url.split('/').at(-1),partNumber:2,body:Buffer.from('test') }
  for (const change of [{ objectKey:'other' },{ uploadId:'other' },{ partNumber:1 },{ body:Buffer.from('wrong') }])
    await assert.rejects(cos.uploadPart({ ...put,...change }),/COS_REQUEST_FAILED/)
  assert.equal(seen,undefined)
  await assert.rejects(cos.uploadPart(put),error => {
    for (const value of [options.secretId,options.secretKey]) assert.ok(!(error.stack+JSON.stringify(signed)).includes(value))
    return error.message==='COS_REQUEST_FAILED'
  })
  assert.equal(seen.init.method,'PUT')
  assert.equal(seen.init.redirect,'error')
  assert.equal(seen.url.origin,endpoint)
  assert.equal(seen.url.pathname,'/test/asset')
  assert.equal(seen.url.searchParams.get('q-header-list'),'content-length;host')
  assert.equal(seen.url.searchParams.get('q-url-param-list'),'partnumber;uploadid')
  assert.equal(seen.url.searchParams.get('partNumber'),'2')
  assert.equal(seen.url.searchParams.get('uploadId'),ref.uploadId)
  assert.equal(seen.init.headers['content-length'],'4')
  const [start,end] = seen.url.searchParams.get('q-sign-time').split(';').map(Number)
  assert.ok(end-start>0 && end-start<=30)
})

test('COS 200 错误 XML、错误字段、缺 ETag 或版本时拒绝，逐次 HEAD 回读且不重复合并',async () => {
  const result = body => `<CompleteMultipartUploadResult><Bucket>${bucket}</Bucket><Key>test/asset</Key>${body}</CompleteMultipartUploadResult>`
  const valid = result('<ETag>"test-tag-1"</ETag>')
  for (const xml of ['<Error><Code>InternalError</Code></Error>',result(''),result('<ETag>abc</ETag><Code>bad</Code>'),
    result('<ETag>abc</ETag><Error>bad</Error>'),valid]) {
    const calls = []
    const cos = createTencentCosAdapter({ ...auth(),transport:async (_,init) => {
      calls.push(init.method)
      const headers = { 'content-length':'4','x-cos-version-id':'v1' }
      if (init.method==='HEAD') return new Response(null,{ headers })
      return new Response(xml,{ status:200,headers:xml===valid ? {} : headers })
    } })
    await assert.rejects(cos.completeMultipartUpload({ ...ref,parts:[part] }),/COS_REQUEST_FAILED/)
    assert.deepEqual(calls,['POST','HEAD'])
  }
})

test('SDK 离线 XML 与两页 ListParts、版本化 Range、合并成功响应',async () => {
  const calls = []
  const cos = createTencentCosAdapter({ ...auth(),transport:async (url,init) => {
    const { searchParams:p } = new URL(url)
    const headers = { 'x-cos-version-id':'test-version' }
    if (p.has('part-number-marker')) {
      const n = Number(p.get('part-number-marker'))+1
      calls.push(n)
      return new Response(`<ListPartsResult><Bucket>${bucket}</Bucket><Key>test/asset</Key><UploadId>test-upload</UploadId>
        <IsTruncated>${n===1}</IsTruncated><NextPartNumberMarker>${n}</NextPartNumberMarker>
        <Part><PartNumber>${n}</PartNumber><ETag>"test-tag"</ETag><Size>4</Size></Part></ListPartsResult>`)
    }
    if (init.method==='POST') {
      assert.match(init.body.toString(),/<PartNumber>2<\/PartNumber>/)
      return new Response(`<CompleteMultipartUploadResult><Bucket>${bucket}</Bucket><Key>test/asset</Key>
        <ETag>"test-tag-2"</ETag></CompleteMultipartUploadResult>`,{ headers })
    }
    assert.equal(p.get('versionId'),'test-version')
    if (init.method==='HEAD') return new Response(null,{ headers:{ ...headers,'content-length':'8' } })
    return new Response('test',{ status:206,headers:{ ...headers,'content-range':'bytes 4-7/8' } })
  } })
  const { parts } = await cos.listParts(ref)
  assert.deepEqual(calls,[1,2])
  assert.deepEqual(parts,[part,{ ...part,partNumber:2 }])
  const { objectVersionId } = await cos.completeMultipartUpload({ ...ref,parts })
  const range = await cos.getObjectRange({ ...ref,objectVersionId,range:'bytes=-4' })
  assert.equal(range.body.toString(),'test')
})

test('分片入口复核身份、CSRF、切版、幂等与体积边界，禁止提前覆盖在审或批准版本',async t => {
  const { db,request,create,cut } = await mediaFixture(t)
  await create(0,{},400)
  await create(16*MiB*10000+1,{},400)
  await create(5,{ partSizeBytes:7*MiB },400)
  await create(5,{ partSizeBytes:17*MiB },400)
  await create(5,{ assetKind:'proxy_720p' },400)
  await create(5,{ cutVersion:2 },409)
  await create(5,{ videoVersion:1 },409)
  const b = { videoId,cutVersionId:cut.cutVersionId,cutVersion:1,expectedSizeBytes:4 }
  await request(sessions,b,403,'other')
  await request(sessions,b,403,'edit','csrf',{ 'x-csrf-token':'bad' })
  const a = await create(5,{},200,'same')
  assert.deepEqual(await create(5,{},200,'same'),a)
  await create(6,{},409,'same')
  const first = row(db).object_key
  await create()
  assert.notEqual(first,row(db).object_key)
  assert.ok(first.startsWith('tenants/test-a/videos/'+videoId+'/cuts/'+cut.cutVersionId+'/source_video/'))
  for (const status of ['ready_for_review','approved']) {
    db.prepare('UPDATE cut_versions SET status=?').run(status)
    await create(4,{},409)
  }
})

test('撤权在签发或合并阶段立即生效，仅本人会话被撤销',async t => {
  const { db,uploaded,request,signs,finish,control } = await mediaFixture(t)
  const id = await uploaded()
  await request(sessions+'/'+id+'/parts',{ sessionVersion:1,partNumbers:[1] },404,'other')
  assert.equal(row(db).status,'uploading')
  db.exec("UPDATE media_account_grants SET revoked_at=1 WHERE person_id='edit'")
  await signs(id,[1],403)
  assert.equal(row(db).status,'revoked')
  await finish(id,403)
  db.exec("UPDATE media_account_grants SET revoked_at=NULL WHERE person_id='edit'")
  const second = await uploaded()
  control.status = 'INVALID'
  await finish(second,403)
  assert.equal(row(db).status,'revoked')
  assert.equal(job(db),undefined)
})

test('拒绝越界、伪造、重复、整批签完、跨对象及错误长度，票据仅一次有效',async t => {
  const { create,request,signs } = await mediaFixture(t)
  const { sessionId:id } = await create(11*8*MiB)
  const other = await create(11*8*MiB)
  for (const numbers of [[0],[12],['1'],[1,1],[],[1,2,3,4,5,6,7,8,9]]) await signs(id,numbers,400)
  await signs((await create(9*MiB)).sessionId,[1,2],400)
  await request(sessions+'/'+id+'/parts',{ partNumbers:[1],sessionVersion:2 },409)
  await request(sessions+'/'+id+'/parts',{ partNumbers:[1],sessionVersion:1,objectKey:'test/other' },400)
  const one = await create(),two = await create()
  const { parts:[signed] } = await signs(one.sessionId)
  await signs(two.sessionId)
  await request(signed.url,Buffer.alloc(5),400)
  await request(signed.url.replace(one.sessionId,two.sessionId),Buffer.alloc(4),409)
  await request(signed.url,Buffer.alloc(4))
  await request(signed.url,Buffer.alloc(4),409)
  assert.notEqual(other.sessionId,id)
})

test('分页校验分片连续性、真实长度与 ETag，忽略伪造浏览器回执，服务端独占合并且只创建一次任务',async t => {
  const { create,db,request,signs,finish,storage } = await mediaFixture(t)
  const { sessionId:id } = await create(8*MiB+3)
  const send = async (n,bytes) => request((await signs(id,[n])).parts[0].url,bytes)
  await send(2,Buffer.from('end'))
  await finish(id,409)
  await send(1,Buffer.alloc(8*MiB,3))
  const list = storage.listParts
  for (const invalid of [{ partNumber:3 },{ sizeBytes:20 },{ etag:'' }]) {
    storage.listParts = async params => {
      const result = await list(params)
      if (params.marker) Object.assign(result.parts[0],invalid)
      return result
    }
    await finish(id,409)
  }
  storage.listParts = list
  const fake = { parts:[{ etag:'forged',partNumber:4 }],etag:'forged' }
  const result = await finish(id,200,fake,'test-complete')
  assert.deepEqual(await finish(id,200,fake,'test-complete'),result)
  assert.equal(row(db).status,'completed')
  assert.doesNotMatch(row(db).uploaded_parts_json,/forged/)
  assert.equal(db.prepare('SELECT count(*) n FROM worker_jobs').get().n,1)
  const task = job(db)
  assert.equal(task.input_sha256,sha256(task.input_snapshot_json))
  assert.doesNotMatch(task.input_snapshot_json,/etag|sha256/i)
  assert.equal(db.prepare('SELECT count(*) n FROM media_assets').get().n,0)
  const input = JSON.parse(task.input_snapshot_json)
  assert.equal((await storage.getObjectRange({ ...input,range:'bytes=-3' })).body.toString(),'end')
  await assert.rejects(storage.putObject({ objectKey:input.objectKey,body:Buffer.from('overwrite') }))
})

test('200 错误体、HEAD 大小或版本冲突禁止完成、入队及资产生成',async t => {
  for (const change of [null,{ sizeBytes:12 },{ objectVersionId:'wrong' }]) {
    const faults = change ? {} : { completeMultipartUpload:() => ({ status:200,body:'<Error/>',etag:'bad' }) }
    const { db,storage,finish,uploaded } = await mediaFixture(t,{ faults })
    const id = await uploaded()
    const head = storage.headObject
    storage.headObject = async ref => ({ ...await head(ref),...change })
    await finish(id,change ? 409 : 503)
    assert.equal(row(db).status,'completing')
    await finish(id,409)
    assert.equal(job(db),undefined)
    assert.equal(db.prepare('SELECT count(*) n FROM media_assets').get().n,0)
  }
})

test('分片超时回收与主动中止均实际调用 Abort，失败保留状态以便再次核对',async t => {
  const calls = []
  const faults = { abortMultipartUpload:ref => { calls.push(ref.uploadId) } }
  const { db,storage,request,uploaded,signs } = await mediaFixture(t,{ faults })
  const id = await uploaded()
  const first = row(db)
  assert.equal(await reapExpiredUploadSessions(db,storage,first.expires_at-1),0)
  db.exec('UPDATE upload_sessions SET expires_at=1')
  await signs(id,[1],409)
  assert.equal(await reapExpiredUploadSessions(db,storage),1)
  assert.equal(row(db).status,'expired')
  assert.equal(await reapExpiredUploadSessions(db,storage),0)
  const other = await uploaded()
  const second = row(db)
  const abort = () => request(sessions+'/'+other+'/abort',{ sessionVersion:1 })
  const original = faults.abortMultipartUpload
  faults.abortMultipartUpload = () => { throw new Error('test failure') }
  await request(sessions+'/'+other+'/abort',{ sessionVersion:1 },503)
  assert.equal(row(db).status,'uploading')
  faults.abortMultipartUpload = original
  await abort()
  assert.equal(row(db).status,'aborted')
  assert.deepEqual(calls,[first.provider_upload_id,second.provider_upload_id])
})

async function asset(ctx,kind,cutVersionId=null,parent=null,body=Buffer.from('0123456789')) {
  const { db,storage } = ctx
  const id = randomUUID(),objectKey = 'test/'+id
  const { objectVersionId } = await storage.putObject({ objectKey,body })
  db.prepare(`INSERT INTO media_assets(tenant_id,asset_id,video_id,cut_version_id,asset_kind,bucket,region,object_key,
    object_version_id,sha256,size_bytes,derived_from_asset_id,derivation_recipe_version,lifecycle_status,retention_locked,
    verified_at,created_at) VALUES('test-a',?,?,?,?,?,?,?,?,?,?,?,?,'verified',0,1,1)`)
    .run(id,videoId,cutVersionId,kind,storage.bucket,storage.region,objectKey,objectVersionId,sha256(body),body.length,
      parent,parent && 'test-v1')
  return id
}
async function finalize(ctx,cut=ctx.cut,body) {
  const { cutVersionId } = cut
  const sourceAssetId = await asset(ctx,'source_video',cutVersionId)
  const proxyAssetId = await asset(ctx,'proxy_720p',cutVersionId,sourceAssetId,body)
  const result = await ctx.request(videos+'/cuts',{ cutVersionId,stage:'fine_cut',version:1,
    designatedReviewerId:'review',sourceAssetId,proxyAssetId })
  return { ...result,path:videos+'/cuts/'+cutVersionId }
}

test('回放 HEAD、全量、开放、尾部、截断及越界 Range，精确校验字节和响应头',async t => {
  const ctx = await mediaFixture(t)
  const { path } = await finalize(ctx)
  const { handle } = await ctx.request(path+'/playback',{},200,'review')
  for (const [range,status,text,contentRange] of [
    [undefined,200,'0123456789',null],['bytes=0-',206,'0123456789','bytes 0-9/10'],
    ['bytes=-4',206,'6789','bytes 6-9/10'],['bytes=4-6',206,'456','bytes 4-6/10'],
    ['bytes=8-100',206,'89','bytes 8-9/10'],['bytes=10-',416,'','bytes */10'],
    ['bytes=-0',416,'','bytes */10'],['bytes=8-2',416,'','bytes */10']]) {
    const headers = { authorization:ctx.tokens.review }
    if (range) headers.range = range
    const res = await ctx.call('/playback/'+handle,{ headers })
    assert.equal(res.status,status)
    assert.equal(res.headers.get('content-range'),contentRange)
    assert.equal(res.headers.get('content-length'),String(text.length))
    assert.equal(res.headers.get('accept-ranges'),'bytes')
    assert.equal(await res.text(),text)
  }
  const res = await ctx.call('/playback/'+handle,{ method:'HEAD',headers:{ authorization:ctx.tokens.review } })
  assert.equal(res.status,200)
  assert.equal(res.headers.get('content-length'),'10')
  assert.equal(await res.text(),'')
  const local = ctx.storage
  const proxy = ctx.db.prepare("SELECT * FROM media_assets WHERE asset_kind='proxy_720p'").get()
  const objectKey = proxy.object_key
  assert.equal((await local.getObjectRange({ objectKey,range:'bytes=20-' })).status,416)
  assert.equal((await local.getObjectRange({ objectKey,method:'HEAD' })).body.length,0)
  await assert.rejects(local.getObjectRange({ objectKey,objectVersionId:'wrong' }))
})

test('新版存在时旧句柄续签仍读原片，跨版、借用、撤权与对象版本错配立即拒绝',async t => {
  const ctx = await mediaFixture(t)
  const { request,call,tokens,storage,db } = ctx
  const old = await finalize(ctx)
  const { handle } = await request(old.path+'/playback',{},200,'review')
  const newer = await finalize(ctx,await ctx.reserve(),Buffer.from('new'))
  await request(newer.path+'/playback',{ handle },409,'review')
  const renewed = await request(old.path+'/playback',{ handle },200,'review')
  assert.equal(renewed.proxyAssetId,old.proxyAssetId)
  assert.equal(renewed.cutVersionId,old.cutVersionId)
  const read = person => call('/playback/'+renewed.handle,{ headers:{ authorization:tokens[person] } })
  assert.equal((await read('edit')).status,403)
  assert.equal(await (await read('review')).text(),'0123456789')
  const get = storage.getObjectRange
  storage.getObjectRange = async r => ({ ...await get(r),objectVersionId:'changed' })
  assert.equal((await read('review')).status,503)
  storage.getObjectRange = get
  db.exec("UPDATE media_account_grants SET revoked_at=1 WHERE person_id='review'")
  assert.equal((await read('review')).status,403)
  await request(old.path+'/playback',{ handle },403,'review')
})

test('传输中第二块版本异常，连接终止且不泄露错误版本数据',async t => {
  const ctx = await mediaFixture(t)
  const old = await finalize(ctx,ctx.cut,Buffer.alloc(2*MiB+30,42))
  const { handle } = await ctx.request(old.path+'/playback',{})
  const get = ctx.storage.getObjectRange
  ctx.storage.getObjectRange = async r => {
    const bytes = await get(r)
    if (r.range.startsWith('bytes=0-')) return bytes
    await sleep(20)
    return { ...bytes,objectVersionId:'wrong' }
  }
  await assert.rejects(async () => {
    const res = await ctx.call('/playback/'+handle,{ headers:{ authorization:ctx.tokens.edit } })
    await res.arrayBuffer()
  })
})

function deletion(ctx,assetId) {
  return { db:ctx.db,storage:ctx.storage,authorityClient:ctx.authorityClient,actor:admin,authorized:true,assetId }
}

test('删除须显式管理授权，保护未归档、保留锁、引用证据及在用派生关系',async t => {
  const ctx = await mediaFixture(t)
  const { db } = ctx
  const id = await asset(ctx,'ad_spreadsheet')
  const options = deletion(ctx,id)
  await assert.rejects(requestAssetDeletion(options),/ASSET_LOCKED/)
  db.exec("UPDATE video_cards SET archive_status='archived'")
  await assert.rejects(requestAssetDeletion({ ...options,authorized:false }),/FORBIDDEN/)
  await assert.rejects(requestAssetDeletion({ ...options,actor:{ ...admin,personId:'edit' } }),/FORBIDDEN/)
  db.exec('UPDATE media_assets SET retention_locked=1')
  await assert.rejects(requestAssetDeletion(options),/ASSET_LOCKED/)
  db.exec('UPDATE media_assets SET retention_locked=0')
  db.prepare(`INSERT INTO performance_snapshots(tenant_id,snapshot_id,video_id,source_kind,source_asset_id,
    source_fingerprint,platform,account_id,plan_id,attribution_level,window_kind,window_start,window_end,business_date,
    staging_status,created_at,confirmed_by_person_id,confirmed_at) VALUES('test-a','test-snapshot',?,'haitun_csv',?,
    'test-fingerprint','douyin','account','plan','exact_video','daily',1,2,'2026-12-21','confirmed',1,'review',1)`)
    .run(videoId,id)
  await assert.rejects(requestAssetDeletion(options),/ASSET_IN_USE/)
  const source = await asset(ctx,'source_video')
  await asset(ctx,'keyframe',null,source)
  await assert.rejects(requestAssetDeletion(deletion(ctx,source)),/ASSET_IN_USE/)
})

test('在审、存在终审历史、已发布的资产一律保护，包括关联帧',async t => {
  const ctx = await mediaFixture(t)
  const { db,request } = ctx
  const cut = await finalize(ctx)
  const frame = await asset(ctx,'keyframe',cut.cutVersionId,cut.sourceAssetId)
  async function protect() {
    db.exec("UPDATE video_cards SET archive_status='archived'")
    for (const id of [cut.sourceAssetId,cut.proxyAssetId,frame])
      await assert.rejects(requestAssetDeletion(deletion(ctx,id)),/ASSET_IN_USE/)
    db.exec("UPDATE video_cards SET archive_status='active'")
  }
  await protect()
  const { approvalId } = await request(cut.path+'/approve',{ version:2 },200,'review')
  await protect()
  await request(videos+'/publish-tasks',{ approvalId,platform:'douyin',accountId:'account' },200,'review')
  db.exec(`UPDATE publish_tasks SET status='published',actual_publisher_id='review',recorded_by_person_id='review',
    published_at=1,platform_post_id='test-post'; UPDATE cut_versions SET status='superseded'`)
  await protect()
})

test('删除有恢复期与审计，实际删除前复验权威、依赖和指定对象版本，历史记录保留',async t => {
  const ctx = await mediaFixture(t)
  const { db,storage,control } = ctx
  db.exec("UPDATE video_cards SET archive_status='archived'")
  const id = await asset(ctx,'keyframe')
  const options = deletion(ctx,id)
  const first = await requestAssetDeletion(options)
  assert.equal(first.status,'pending_delete')
  assert.ok(first.recoverUntil>=Date.now()+recoveryMs-1000)
  await assert.rejects(executeAssetDeletion(options),/RECOVERY_ACTIVE/)
  assert.equal((await restorePendingAsset(options)).status,'verified')
  await requestAssetDeletion(options)
  db.exec("UPDATE media_audit_events SET created_at=1 WHERE action='asset.delete.request'")
  control.status = 'INVALID'
  await assert.rejects(executeAssetDeletion(options),/FORBIDDEN/)
  control.status = 'VALID'
  db.exec("UPDATE video_cards SET archive_status='active'")
  await assert.rejects(executeAssetDeletion(options),/ASSET_LOCKED/)
  db.exec("UPDATE video_cards SET archive_status='archived'")
  assert.equal((await executeAssetDeletion(options)).status,'deleted')
  const row = db.prepare('SELECT * FROM media_assets').get()
  assert.equal(row.lifecycle_status,'deleted')
  await assert.rejects(storage.headObject({ objectKey:row.object_key }))
  assert.equal(db.prepare("SELECT count(*) n FROM media_audit_events WHERE action='asset.delete.execute'").get().n,1)
  await assert.rejects(storage.putObject({ objectKey:row.object_key,body:Buffer.from('reuse') }))
})

test('两个数据库连接共用磁盘预占事务，崩溃重启接管并拒绝失效代次的一切写回',async t => {
  let a,b
  t.after(() => { a?.close(); b?.close() })
  const { db,enqueue,root } = await mediaFixture(t)
  await enqueue()
  await enqueue()
  const path = join(root,'queue.sqlite')
  await backup(db,path)
  a = openDatabase(path)
  b = openDatabase(path)
  const bytes = reservationBytes(4)
  const options = { ...capacity,now:noon,leaseMs:100,systemReserveBytes:1000,salesReserveBytes:2000,maxHeavy:2 }
  const claim = (connection,owner,delta=0) => claimNextJob(connection,{ ...options,owner,
    actualFreeBytes:() => {
      assert.equal(connection.isTransaction,true)
      return 3000+2*bytes-1+delta
    } })
  const first = claim(a,'first')
  assert.equal(first.disk_reserved_bytes,bytes)
  assert.equal(first.lease_generation,1)
  assert.equal(claim(b,'second'),null)
  assert.equal(claimNextJob(b,{ ...options,maxHeavy:1 }),null)
  const second = claim(b,'second',1)
  assert.equal(second.disk_reserved_bytes,bytes)
  assert.notEqual(second.worker_job_id,first.worker_job_id)
  renewLease(a,first,{ now:noon+50,leaseMs:100 })
  assert.equal(reclaimExpiredLeases(b,noon+99),0)
  assert.throws(() => completeJob(b,second,{ now:noon+100 }),/LEASE_LOST/)
  assert.equal(reclaimExpiredLeases(a,noon+100),1)
  const recovered = claimNextJob(b,{ ...options,owner:'restarted',now:noon+101 })
  assert.equal(recovered.worker_job_id,second.worker_job_id)
  assert.equal(recovered.lease_generation,2)
  assert.equal(recovered.attempt_count,2)
  let committed = false
  assert.throws(() => completeJob(a,second,{ now:noon+102,commit:() => { committed=true } }),/LEASE_LOST/)
  assert.equal(committed,false)
  assert.throws(() => renewLease(a,second,{ now:noon+102 }),/LEASE_LOST/)
  assert.throws(() => failOrRetryJob(a,second,{ now:noon+102 }),/LEASE_LOST/)
  assert.throws(() => a.exec('UPDATE worker_jobs SET lease_generation=1'),/Stale worker lease/)
  assert.equal(completeJob(a,first,{ now:noon+120 }),'succeeded')
  assert.equal(completeJob(b,recovered,{ now:noon+120 }),'succeeded')
  assert.equal(a.prepare('SELECT sum(disk_reserved_bytes) n FROM worker_jobs').get().n,0)
})

test('UTC+8 两个保护窗左闭右开、跨窗和任务类别，资源与销售压力熔断，轻查询仍运行',async t => {
  const at = time => Date.parse('2026-12-21T'+time+':00+08:00')
  const block = (time,min=1,action='media.process') => inProtectionWindow(action,at(time),min*60000)
  for (const [before,begin,last,end] of [['21:39','21:40','22:39','22:40'],['03:09','03:10','04:29','04:30']]) {
    assert.equal(block(before),false)
    assert.equal(block(before,2),true)
    assert.equal(block(begin),true)
    assert.equal(block(last),true)
    assert.equal(block(end),false)
  }
  assert.equal(block('23:59',200),true)
  assert.equal(block('21:50',1,'media.keyframes'),true)
  assert.equal(block('03:30',1,'media.backup'),true)
  assert.equal(block('12:00'),false)
  const ctx = await mediaFixture(t)
  const { db,enqueue } = ctx
  await enqueue()
  const saved = await asset(ctx,'keyframe')
  db.exec('UPDATE media_assets SET retention_locked=1')
  for (const extra of [{ now:at('21:35') },{ now:at('03:05') },{ salesBusy:true },{ pressure:0.95 },
    { freeMemoryBytes:1 },{ actualFreeBytes:1024 },{ salesReserveBytes:capacity.actualFreeBytes }])
    assert.equal(claimNextJob(db,{ ...capacity,now:noon,...extra }),null)
  assert.equal(job(db).attempt_count,0)
  assert.equal(db.prepare('SELECT lifecycle_status FROM media_assets WHERE asset_id=?').get(saved).lifecycle_status,'verified')
  await enqueue()
  db.prepare("UPDATE worker_jobs SET action='video.read' WHERE worker_job_id=?").run(job(db).worker_job_id)
  const light = claimNextJob(db,{ now:at('22:00'),salesBusy:true,actualFreeBytes:0 })
  assert.equal(light.action,'video.read')
  assert.equal(light.disk_reserved_bytes,0)
  assert.equal(claimNextJob(db,{ ...capacity,now:at('22:40') }).action,'media.process')
})

test('持久退避到上限转死信，异常文本不入库，最后一次租约过期也转死信',async t => {
  const { db,worker,enqueue } = await mediaFixture(t)
  await enqueue()
  let now = noon
  const run = () => runOnce({ ...worker,clock:() => now,handlers:{ 'media.process':async () => { throw new Error('private') } } })
  for (const wait of [1000,2000]) {
    assert.equal(await run(),'retry')
    assert.equal(job(db).disk_reserved_bytes,0)
    assert.equal(job(db).next_attempt_at,now+wait)
    now+=wait-1
    assert.equal(await run(),null)
    now++
  }
  assert.equal(await run(),'dead_letter')
  assert.equal(job(db).dead_lettered_at,now)
  assert.equal(job(db).last_error_code,'PROCESSING_FAILED')
  assert.equal(job(db).attempt_count,3)
  assert.equal(await run(),null)
  await enqueue()
  db.exec("UPDATE worker_jobs SET max_attempts=1 WHERE status='pending'")
  claimNextJob(db,{ ...capacity,now,leaseMs:1 })
  assert.equal(reclaimExpiredLeases(db,now+1),1)
  assert.equal(job(db).last_error_code,'LEASE_EXPIRED')
  assert.equal(job(db).status,'dead_letter')
})

test('输入摘要不匹配不执行，阶段间撤权取消、留审计，失效会话不可写回',async t => {
  const ctx = await mediaFixture(t)
  const { db,worker,enqueue,control } = ctx
  await enqueue()
  db.exec("UPDATE worker_jobs SET input_snapshot_json='{}'")
  assert.equal(await runOnce(worker),null)
  assert.equal(job(db).last_error_code,'INVALID_SNAPSHOT')
  await enqueue()
  let after = false
  const revoke = async ({ checkpoint }) => {
    control.status = 'INVALID'
    await checkpoint()
    after = true
  }
  assert.equal(await runOnce({ ...worker,handlers:{ 'media.process':revoke } }),'cancelled')
  assert.equal(after,false)
  assert.equal(job(db).disk_reserved_bytes,0)
  assert.equal(db.prepare("SELECT status FROM media_audit_events WHERE action='worker.state' ORDER BY rowid DESC").get().status,'cancelled')
  control.status = 'VALID'
  await enqueue()
  const end = async ({ checkpoint }) => {
    applyEmploymentRevocation(ctx.signed(paths.revoke,{ personId:'edit' }),ctx)
    await checkpoint()
    after = true
  }
  assert.equal(await runOnce({ ...worker,handlers:{ 'media.process':end } }),'cancelled')
  assert.equal(after,false)
  assert.equal(job(db).lease_generation,2)
  assert.equal(job(db).disk_reserved_bytes,0)
})

test('启动前对象范围复验，未授权不得开始，异步提交或租约丢失不留部分写入',async t => {
  const { db,worker,enqueue } = await mediaFixture(t)
  await enqueue()
  db.exec("UPDATE worker_jobs SET project_id='unrelated'")
  let calls = 0
  assert.equal(await runOnce({ ...worker,handlers:{ 'media.process':async () => { calls++ } } }),'cancelled')
  assert.equal(calls,0)
  await enqueue()
  const token = claimNextJob(db,{ ...capacity,now:noon })
  assert.throws(() => completeJob(db,token,{ now:noon+1,commit:() => {
    db.exec('UPDATE videos SET total_plays=42')
    throw new Error('roll back')
  } }),/roll back/)
  assert.equal(db.prepare('SELECT total_plays FROM videos').get().total_plays,0)
  assert.equal(job(db).status,'running')
  db.exec("UPDATE worker_jobs SET input_snapshot_json='{}' WHERE status='running'")
  assert.throws(() => completeJob(db,token,{ now:noon+2 }),/LEASE_LOST/)
})

test('显式消费者循环、租约心跳与优雅停机，默认与未注入库均零消费',async t => {
  const { worker,db,enqueue } = await mediaFixture(t)
  await enqueue()
  const idle = createMediaWorker(loadConfig({}),{ consumerEnabled:true })
  assert.deepEqual(idle.start(),{ running:true,state:'idle',consumers:0,activeJobs:0 })
  await idle.stop()
  const entered = Promise.withResolvers(),leave = Promise.withResolvers()
  let calls = 0,now = noon
  const consumer = createMediaWorker(loadConfig({}),{ ...worker,consumerEnabled:true,clock:() => now,
    leaseMs:300,handlers:{ 'media.process':async () => {
      calls++
      entered.resolve()
      await leave.promise
    } } })
  assert.equal(consumer.start().consumers,1)
  consumer.start()
  await entered.promise
  now+=50
  const stopping = consumer.stop()
  try {
    await sleep(180)
    assert.equal(job(db).status,'running')
    assert.ok(job(db).lease_expires_at>noon+300)
  } finally { leave.resolve() }
  assert.equal((await stopping).state,'stopped')
  assert.equal(job(db).status,'succeeded')
  assert.equal(calls,1)
})

test('合并成功后 HEAD 短暂不可用，重放相同请求只回读一次且不重发 Complete',async t => {
  const { db,uploaded,finish,storage } = await mediaFixture(t)
  const id = await uploaded()
  const head = storage.headObject,complete = storage.completeMultipartUpload
  let attempts = 0
  storage.completeMultipartUpload = ref => { attempts++; return complete(ref) }
  storage.headObject = async () => { throw new Error('unavailable') }
  await finish(id,503,{},'recover')
  assert.equal(row(db).status,'completing')
  assert.equal(job(db),undefined)
  storage.headObject = head
  await finish(id,409,{},'different')
  const ok = await finish(id,200,{},'recover')
  assert.equal(ok.jobId,job(db).worker_job_id)
  assert.equal(attempts,1)
})

test('持锁提交途中刚好过期，回滚同步写入并拒绝成功标记',async t => {
  const { db,worker,enqueue } = await mediaFixture(t)
  await enqueue()
  let now = noon
  const handler = async () => () => {
    db.exec('UPDATE videos SET total_plays=100')
    now+=100
  }
  const status = await runOnce({ ...worker,clock:() => now,leaseMs:100,handlers:{ 'media.process':handler } })
  assert.equal(status,'lease_lost')
  assert.equal(db.prepare('SELECT total_plays FROM videos').get().total_plays,0)
  assert.equal(job(db).status,'running')
})

test('分片中转相同幂等键仅接收相同字节，不重复调用存储',async t => {
  const { storage,create,request,signs } = await mediaFixture(t)
  const { sessionId } = await create()
  const { parts } = await signs(sessionId)
  const put = storage.uploadPart
  let writes = 0
  storage.uploadPart = ref => { writes++; return put(ref) }
  const send = (data,status) => request(parts[0].url,Buffer.from(data),status,'edit','same-put')
  await send('test',200)
  await send('test',200)
  await send('diff',409)
  assert.equal(writes,1)
})

test('独立线程同时抢占只够一份的实际工作空间，数据库仅批准一份预占',async t => {
  const { db,enqueue,root } = await mediaFixture(t)
  await enqueue()
  await enqueue()
  const path = join(root,'concurrent.sqlite')
  await backup(db,path)
  const gate = new SharedArrayBuffer(4)
  const script = `
    import { workerData, parentPort } from 'node:worker_threads'
    import { openDatabase } from '${new URL('../server/db/connection.mjs',import.meta.url)}'
    import { claimNextJob } from '${new URL('../worker/consumer.mjs',import.meta.url)}'
    const { path,gate,options } = workerData
    const db = openDatabase(path)
    const barrier = new Int32Array(gate)
    try {
      if (Atomics.add(barrier,0,1)===0) Atomics.wait(barrier,0,1,5000)
      else Atomics.notify(barrier,0)
      if (Atomics.load(barrier,0)!==2) throw new Error('BARRIER_FAILED')
      const job = claimNextJob(db,options)
      parentPort.postMessage(job?.disk_reserved_bytes ?? 0)
    } finally { db.close() }
  `
  const bytes = reservationBytes(4)
  const options = { ...capacity,actualFreeBytes:bytes+3000,systemReserveBytes:2000,salesReserveBytes:1000,
    maxHeavy:2,now:noon }
  async function contender() {
    const thread = new Worker(new URL('data:text/javascript,'+encodeURIComponent(script)),{ workerData:{ path,gate,options } })
    const [[reserved],[code]] = await Promise.all([once(thread,'message'),once(thread,'exit')])
    assert.equal(code,0)
    return reserved
  }
  const results = await Promise.all([contender(),contender()])
  assert.deepEqual(results.sort((a,b) => a-b),[0,bytes])
})



