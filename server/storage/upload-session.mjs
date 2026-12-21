import { randomUUID } from 'node:crypto'
import { sha256 } from '../../shared/contracts/office-identity-v1.mjs'
import { transaction } from '../db/connection.mjs'
import { audit } from '../auth/session-service.mjs'
import { localSession, requireAuthorized } from '../auth/authorization.mjs'
import { deny } from '../auth/office-verifier.mjs'
import { allowed, check, conflict, evidence, found, ids, integer, permit, shape, version } from '../services/workflow.mjs'
import { assertCompletion, assertStorageAdapter, listAllParts, maxParts, MiB, objectVersion, validEtag } from './storage-contract.mjs'

const open = ['initiated','uploading']
const reference = row => ({ objectKey:row.object_key,uploadId:row.provider_upload_id })
const partLength = (row,n) => Math.min(row.part_size_bytes,row.expected_size_bytes-(n-1)*row.part_size_bytes)
const scope = row => [row.tenant_id,row.upload_session_id,row.session_version]
const lock = 'tenant_id=? AND upload_session_id=? AND session_version=?'

function terminal(db,row,status,now) {
  const updated = db.prepare(`UPDATE upload_sessions SET status=?,session_version=session_version+1,updated_at=?
    WHERE ${lock} AND status IN ('initiated','uploading','completing')`).run(status,now,...scope(row))
  if (updated.changes) audit(db,{ tenantId:row.tenant_id,personId:row.uploader_person_id },
    'upload.state',row.upload_session_id,status,now)
  return updated.changes
}

function owner(ctx) {
  const { actor,db,tenant,sessionId } = ctx
  const row = found(db.prepare(`SELECT * FROM upload_sessions WHERE tenant_id=? AND upload_session_id=?
    AND uploader_person_id=?`).get(tenant,sessionId,actor.personId))
  allowed(row.employment_epoch===actor.employmentEpoch && row.grant_version===actor.grantVersion &&
    row.authz_version===actor.authzVersion && row.status!=='revoked')
  return row
}

function target(ctx,{ videoId,cutVersionId,cutVersion,videoVersion,rawVersion }) {
  const { db,tenant,person } = ctx
  localSession(ctx.req,db)
  ids(videoId,cutVersionId)
  const cut = found(db.prepare(`SELECT c.*,v.version video_version FROM cut_versions c JOIN videos v
    USING(tenant_id,video_id) WHERE tenant_id=? AND video_id=? AND cut_version_id=?`).get(tenant,videoId,cutVersionId))
  const reservation = evidence(ctx,'cut.reserve',cutVersionId)
  allowed(reservation?.videoId===videoId && cut.editor_person_id===person)
  permit(ctx,{ videoId,cutVersionId,rawVersion:reservation.rawVersion },'cut.upload')
  version(cutVersion,cut.version)
  if (videoVersion!==undefined) version(videoVersion,cut.video_version)
  conflict((rawVersion===undefined || reservation.rawVersion===rawVersion) && cut.status==='uploaded' &&
    !cut.source_asset_id && !cut.proxy_asset_id,'CUT_LOCKED')
  return { videoId,cutVersionId,cutVersion,videoVersion:cut.video_version,rawVersion:reservation.rawVersion }
}

function current(ctx,states=open) {
  const row = owner(ctx)
  const initial = found(evidence(ctx,'upload.initiate',ctx.sessionId))
  allowed(initial.videoId===row.video_id && initial.cutVersionId===row.cut_version_id &&
    row.bucket===ctx.storage.bucket && row.region===ctx.storage.region && row.asset_kind==='source_video')
  target(ctx,initial)
  conflict(states.includes(row.status) && (row.status==='completed' || row.expires_at>Date.now()),'SESSION_CLOSED')
  if (ctx.version!==undefined) version(ctx.version,row.session_version)
  return row
}

function replay(ctx) {
  const prior = ctx.db.prepare('SELECT status FROM media_audit_events WHERE tenant_id=? AND audit_id=?')
    .get(ctx.tenant,ctx.auditId)
  if (!prior) return
  const receipt = JSON.parse(prior.status)
  conflict(receipt.requestHash===ctx.requestHash,'IDEMPOTENCY_CONFLICT')
  return receipt.result
}

function record(ctx,result) {
  const { tenant,person,auditId,action,requestHash } = ctx
  ctx.db.prepare('INSERT INTO media_audit_events VALUES(?,?,?,?,?,?,?)').run(tenant,person,auditId,action,
    result.sessionId,JSON.stringify({ requestHash,result }),Date.now())
  return result
}

async function authorize(ctx) {
  await requireAuthorized(ctx.req,{ ...ctx,action:'cut.upload',sensitive:true })
}

async function initiate(ctx,b) {
  shape(b,['videoId','cutVersionId','cutVersion','expectedSizeBytes'],['partSizeBytes','assetKind','videoVersion'])
  const { tenant,db,storage,actor } = ctx
  const { expectedSizeBytes:size,partSizeBytes:part=8*MiB,assetKind='source_video' } = b
  check(assetKind==='source_video' && integer(part,8*MiB)<=16*MiB && integer(size,1)<=part*maxParts)
  const expectedPartCount = Math.ceil(size/part)
  const binding = target(ctx,b)
  const prior = replay(ctx)
  if (prior) return prior
  const { videoId,cutVersionId } = binding
  const objectKey = `tenants/${tenant}/videos/${videoId}/cuts/${cutVersionId}/${assetKind}/${randomUUID()}`
  const { uploadId } = await storage.initiateMultipartUpload({ objectKey })
  if (!uploadId) deny(503,'STORAGE_UNAVAILABLE')
  const sessionId = randomUUID()
  try {
    await authorize(ctx)
    return transaction(db,() => {
      target(ctx,binding)
      conflict(!replay(ctx),'IDEMPOTENCY_CONFLICT')
      const now = Date.now(), expiresAt = now+86400000
      db.prepare(`INSERT INTO upload_sessions VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'[]',1,?,'initiated',?,?)`)
        .run(tenant,sessionId,videoId,cutVersionId,assetKind,ctx.person,actor.employmentEpoch,actor.grantVersion,
          actor.authzVersion,storage.bucket,storage.region,objectKey,uploadId,size,part,expectedPartCount,expiresAt,now,now)
      return record(ctx,{ ...binding,sessionId,sessionVersion:1,status:'initiated',partSizeBytes:part,expectedPartCount,expiresAt })
    })
  } catch (error) {
    await storage.abortMultipartUpload({ objectKey,uploadId }).catch(() => {})
    throw error
  }
}

async function signParts(ctx,b) {
  shape(b,['sessionVersion','partNumbers'])
  const row = current(ctx)
  const numbers = b.partNumbers
  check(Array.isArray(numbers) && numbers.length>0 && numbers.length<=8 && new Set(numbers).size===numbers.length &&
    (row.expected_part_count===1 || numbers.length<row.expected_part_count) &&
    numbers.every(n => Number.isInteger(n) && n>=1 && n<=row.expected_part_count),'INVALID_PARTS')
  const expiresAt = Math.min(Date.now()+60000,row.expires_at)
  const parts = []
  for (const partNumber of numbers) {
    current(ctx)
    const contentLength = partLength(row,partNumber)
    const signed = await ctx.storage.signUploadPart({ ...reference(row),partNumber,contentLength,expiresAt })
    const ticket = /^\/media\/api\/v1\/uploads\/parts\/([a-f0-9-]{36})$/.exec(signed.url)?.[1]
    if (!ticket) deny(503,'INVALID_PART_TICKET')
    const url = `/media/api/v1/uploads/sessions/${ctx.sessionId}/parts/${partNumber}/${ticket}`
    parts.push({ partNumber,contentLength,expiresAt,url })
  }
  const result = transaction(ctx.db,() => {
    current(ctx)
    const prior = replay(ctx)
    if (prior) return prior
    ctx.db.prepare(`UPDATE upload_sessions SET status='uploading',updated_at=? WHERE ${lock}`).run(Date.now(),...scope(row))
    return record(ctx,{ sessionId:ctx.sessionId,sessionVersion:row.session_version,status:'uploading' })
  })
  return { ...result,parts }
}

async function receivePart(ctx,params,readBytes) {
  const { req } = ctx
  const partNumber = Number(params.partNumber)
  const row = current(ctx,['uploading'])
  check(String(partNumber)===params.partNumber && Number.isInteger(partNumber) && partNumber>=1 &&
    partNumber<=row.expected_part_count && !req.headers['content-encoding'] &&
    req.headers['content-length']===String(partLength(row,partNumber)),'INVALID_PART')
  const body = await readBytes(req,partLength(row,partNumber))
  await authorize(ctx)
  current(ctx,['uploading'])
  ctx.requestHash = sha256(ctx.requestHash+sha256(body))
  const prior = replay(ctx)
  if (prior) return prior
  try {
    await ctx.storage.uploadPart({ ...reference(row),ticket:params.ticket,partNumber,body })
  } catch { deny(409,'PART_REJECTED') }
  return transaction(ctx.db,() => {
    current(ctx,['uploading'])
    return record(ctx,{ sessionId:ctx.sessionId,partNumber })
  })
}

function enqueue(ctx,row,head) {
  const { db,tenant,actor,sessionId } = ctx
  const { cutVersion,rawVersion,videoVersion } = evidence(ctx,'upload.initiate',sessionId)
  const video = db.prepare('SELECT * FROM videos WHERE tenant_id=? AND video_id=?').get(tenant,row.video_id)
  const jobId = randomUUID(), now = Date.now()
  const input = JSON.stringify({ sessionId,cutVersion,rawVersion,cutVersionId:row.cut_version_id,
    objectKey:row.object_key,objectVersionId:head.objectVersionId,bucket:row.bucket,region:row.region,
    sizeBytes:row.expected_size_bytes })
  db.prepare(`INSERT INTO worker_jobs(tenant_id,worker_job_id,video_id,person_id,employment_epoch,grant_version,
    authz_version,video_version,idempotency_key,action,project_id,business_line,account_id,input_snapshot_json,
    input_sha256,status,disk_reserved_bytes,attempt_count,max_attempts,created_at,updated_at)
    VALUES(?,?,?,?,?,?,?,?,?,'media.process',?,?,?,?,?,'pending',0,0,3,?,?)`)
    .run(tenant,jobId,row.video_id,actor.personId,actor.employmentEpoch,actor.grantVersion,actor.authzVersion,
      videoVersion,sessionId,video.project_id,video.business_line,video.account_id,input,sha256(input),now,now)
  return record(ctx,{ sessionId,sessionVersion:row.session_version+1,status:'completed',jobId })
}

async function complete(ctx,b) {
  // Browser receipts are never part of the provider's merge request.
  shape(b,['sessionVersion'],['parts','etag'])
  const { db,storage } = ctx
  const row = current(ctx,[...open,'completing'])
  const ref = reference(row)
  if (row.status==='completing') {
    const receipt = evidence(ctx,'upload.receipt',ctx.sessionId)
    conflict(receipt && receipt.auditId===ctx.auditId && receipt.requestHash===ctx.requestHash,'MERGE_UNCONFIRMED')
    return confirm(ctx,row,receipt.objectVersionId)
  }
  const parts = await listAllParts(storage,ref)
  conflict(parts.length===row.expected_part_count && parts.every((p,i) => p.partNumber===i+1 &&
    p.sizeBytes===partLength(row,i+1) && validEtag(p.etag)),
  'INCOMPLETE_PARTS')
  await authorize(ctx)
  transaction(db,() => {
    current(ctx)
    db.prepare(`UPDATE upload_sessions SET status='completing',uploaded_parts_json=?,updated_at=? WHERE ${lock}`)
      .run(JSON.stringify(parts),Date.now(),...scope(row))
    audit(db,ctx.actor,'upload.merge',ctx.sessionId,'completing',Date.now())
  })
  let receipt
  try {
    receipt = assertCompletion(await storage.completeMultipartUpload({ ...ref,parts }))
    objectVersion(receipt.objectVersionId)
  } catch {
    await storage.headObject(ref).catch(() => {})
    deny(503,'MERGE_UNCONFIRMED')
  }
  // Persist only the checked receipt. Recovery never replays a provider-side merge.
  const result = { auditId:ctx.auditId,requestHash:ctx.requestHash,objectVersionId:receipt.objectVersionId }
  transaction(db,() => {
    current(ctx,['completing'])
    audit(db,ctx.actor,'upload.receipt',ctx.sessionId,JSON.stringify({ result }),Date.now())
  })
  return confirm(ctx,row,result.objectVersionId)
}

async function confirm(ctx,row,objectVersionId) {
  const { db,storage } = ctx
  const head = await storage.headObject({ ...reference(row),objectVersionId })
  conflict(head.status===200 && head.sizeBytes===row.expected_size_bytes &&
    head.objectVersionId===objectVersionId,'OBJECT_MISMATCH')
  await authorize(ctx)
  return transaction(db,() => {
    current(ctx,['completing'])
    conflict(terminal(db,row,'completed',Date.now()))
    ctx.requireWritable?.()
    return enqueue(ctx,row,head)
  })
}

async function abort(ctx,b) {
  shape(b,['sessionVersion'])
  const row = current(ctx)
  await ctx.storage.abortMultipartUpload(reference(row))
  return transaction(ctx.db,() => {
    current(ctx)
    conflict(terminal(ctx.db,row,'aborted',Date.now()))
    return record(ctx,{ sessionId:ctx.sessionId,status:'aborted',sessionVersion:row.session_version+1 })
  })
}

async function progress(ctx) {
  const row = current(ctx,['initiated','uploading','completing','completed'])
  const parts = open.includes(row.status) ? await listAllParts(ctx.storage,reference(row)) : JSON.parse(row.uploaded_parts_json)
  current(ctx,[row.status])
  const uploadedParts = parts.map(p => p.partNumber)
  conflict(new Set(uploadedParts).size===parts.length && parts.every(p => Number.isInteger(p.partNumber) &&
    p.partNumber>=1 && p.partNumber<=row.expected_part_count && p.sizeBytes===partLength(row,p.partNumber) &&
    validEtag(p.etag)),'INVALID_PARTS')
  const job = ctx.db.prepare(`SELECT worker_job_id,status FROM worker_jobs WHERE tenant_id=? AND
    person_id=? AND idempotency_key=?`).get(ctx.tenant,ctx.person,ctx.sessionId)
  const assets = job?.status==='succeeded' ? evidence(ctx,'media.verified',job.worker_job_id) : undefined
  return { sessionId:ctx.sessionId,sessionVersion:row.session_version,videoId:row.video_id,
    cutVersionId:row.cut_version_id,expectedSizeBytes:row.expected_size_bytes,partSizeBytes:row.part_size_bytes,
    expectedPartCount:row.expected_part_count,uploadedParts,expiresAt:row.expires_at,status:row.status,jobStatus:job?.status,...assets }
}

export async function uploadWorkflow(env,route,actor,{ key,digest,body,readBytes }) {
  const { db,storage } = env
  assertStorageAdapter(storage)
  const { action,params } = route
  const { tenantId:tenant,personId:person } = actor
  const ctx = { ...env,tenant,person,actor,action,sessionId:params.sessionId,version:body?.sessionVersion,
    auditId:sha256(JSON.stringify(['workflow',tenant,person,key])),
    requestHash:sha256(JSON.stringify([actor,action,params,digest])) }
  try {
    if (ctx.sessionId) owner(ctx)
    await authorize(ctx)
    if (action!=='upload.progress') ctx.requireWritable?.()
    if (action==='upload.put') return await receivePart(ctx,params,readBytes)
    if (action==='upload.progress') return await progress(ctx)
    if (action==='upload.initiate') return await initiate(ctx,body)
    const prior = replay(ctx)
    if (prior && action!=='upload.parts') {
      const row = owner(ctx)
      target(ctx,evidence(ctx,'upload.initiate',ctx.sessionId))
      conflict(row.status===prior.status)
      return prior
    }
    if (action==='upload.parts') return await signParts(ctx,body)
    if (action==='upload.complete') return await complete(ctx,body)
    if (action==='upload.abort') return await abort(ctx,body)
    deny(404,'NOT_FOUND')
  } catch (error) {
    if (ctx.sessionId && error.status===403) transaction(db,() => {
      const row = db.prepare('SELECT * FROM upload_sessions WHERE tenant_id=? AND upload_session_id=? AND uploader_person_id=?')
        .get(tenant,ctx.sessionId,person)
      if (row && row.employment_epoch===actor.employmentEpoch && row.grant_version===actor.grantVersion &&
        row.authz_version===actor.authzVersion) terminal(db,row,'revoked',Date.now())
    })
    throw error
  }
}

export async function reapExpiredUploadSessions(db,storage,now=Date.now()) {
  const rows = db.prepare(`SELECT * FROM upload_sessions WHERE bucket=? AND region=? AND expires_at<=?
    AND status IN ('initiated','uploading','completing') ORDER BY expires_at`).all(storage.bucket,storage.region,now)
  let expired = 0
  for (const row of rows) {
    await storage.abortMultipartUpload(reference(row))
    expired+=transaction(db,() => terminal(db,row,'expired',now))
  }
  return expired
}
