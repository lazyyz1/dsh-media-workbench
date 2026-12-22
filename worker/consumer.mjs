import { randomUUID } from 'node:crypto'
import { sha256 } from '../shared/contracts/office-identity-v1.mjs'
import { transaction } from '../server/db/connection.mjs'
import { audit } from '../server/auth/session-service.mjs'
import { createAuthorityClient, checkAuthority } from '../server/auth/authorization.mjs'
import { objectPolicy } from '../server/auth/object-policy.mjs'
import { activeDispatch,publishDispatchState } from '../server/services/dossier-dispatch.mjs'
import { assessSchedule } from './scheduler.mjs'

const actorOf = job => ({ tenantId:job.tenant_id,personId:job.person_id,employmentEpoch:job.employment_epoch,
  grantVersion:job.grant_version,authzVersion:job.authz_version })
const guard = `tenant_id=? AND worker_job_id=? AND status='running' AND lease_owner=? AND lease_generation=?
  AND lease_expires_at>? AND revoked_at IS NULL AND input_snapshot_json=? AND input_sha256=?`
const args = (job,now) => [job.tenant_id,job.worker_job_id,job.lease_owner,job.lease_generation,now,
  job.input_snapshot_json,job.input_sha256]
const release = 'lease_owner=NULL,lease_expires_at=NULL,disk_reserved_bytes=0'
function fenced(ok) {
  if (!ok) throw new Error('LEASE_LOST')
}
function event(db,job,status,now) {
  if (job.action==='dossier.sync') publishDispatchState(db,job,status)
  if (status==='dead_letter' && job.action==='dossier.sync' && sha256(job.input_snapshot_json)===job.input_sha256) {
    const rows = db.prepare(`UPDATE ai_jobs SET status='RECONCILIATION_REQUIRED',updated_at=?,version=version+1
      WHERE tenant_id=? AND person_id=? AND video_id=? AND video_version=?
      AND status IN ('SUBMIT_INTENT_RECORDED','SUBMITTED','SUBMIT_UNKNOWN','QUERYING')
      AND ai_job_id IN (SELECT value FROM json_each(?,'$.jobs')) RETURNING ai_job_id`)
      .all(now,job.tenant_id,job.person_id,job.video_id,job.video_version,job.input_snapshot_json)
    for (const row of rows) audit(db,actorOf(job),'ai.state',row.ai_job_id,'RECONCILIATION_REQUIRED',now)
  }
  audit(db,actorOf(job),'worker.state',job.worker_job_id,status,now)
}
// An online denial can arrive before the office revocation event. Fence only
// approvals attached to this exact worker input, without touching settled charges.
function stopPaidJobs(db,job,now) {
  if (job.action!=='dossier.sync' || sha256(job.input_snapshot_json)!==job.input_sha256) return
  const rows = db.prepare(`UPDATE ai_jobs SET revoked_at=?,updated_at=?,version=version+1,
    status=CASE WHEN status IN ('APPROVED','BUDGET_RESERVED') THEN 'CANCELLED'
      ELSE 'RECONCILIATION_REQUIRED' END
    WHERE tenant_id=? AND person_id=? AND video_id=? AND video_version=? AND employment_epoch=?
      AND grant_version=? AND authz_version=? AND revoked_at IS NULL
      AND status NOT IN ('SUCCEEDED','FAILED','CANCELLED','SETTLED')
      AND ai_job_id IN (SELECT value FROM json_each(?,'$.jobs')) RETURNING ai_job_id,status`)
    .all(now,now,job.tenant_id,job.person_id,job.video_id,job.video_version,job.employment_epoch,
      job.grant_version,job.authz_version,job.input_snapshot_json)
  for (const row of rows) audit(db,actorOf(job),'ai.state',row.ai_job_id,row.status,now)
}
function expired(db,now) {
  const rows = db.prepare(`UPDATE worker_jobs SET ${release},updated_at=?,last_error_code='LEASE_EXPIRED',
    status=CASE WHEN attempt_count>=max_attempts THEN 'dead_letter' ELSE 'retry' END,
    dead_lettered_at=CASE WHEN attempt_count>=max_attempts THEN ? END,next_attempt_at=?
    WHERE status='running' AND lease_expires_at<=? RETURNING *`).all(now,now,now,now)
  for (const job of rows) event(db,job,job.status,now)
  return rows.length
}
export function reclaimExpiredLeases(db,now=Date.now()) {
  return transaction(db,() => expired(db,now))
}

function snapshot(job) {
  if (sha256(job.input_snapshot_json)!==job.input_sha256) throw new Error('INVALID_SNAPSHOT')
  const input = JSON.parse(job.input_snapshot_json)
  if (job.action.startsWith('media.') && (!Number.isSafeInteger(input.sizeBytes) || input.sizeBytes<=0 ||
    input.sizeBytes>10000*16*1024**2)) throw new Error('INVALID_SNAPSHOT')
  return Object.freeze(input)
}

export function claimNextJob(db,options={}) {
  const { owner=randomUUID(),leaseMs=60000,handlers } = options
  if (!owner || !Number.isSafeInteger(leaseMs) || leaseMs<1) throw new Error('INVALID_LEASE')
  return transaction(db,() => {
    const now = options.now ?? (options.clock ?? Date.now)()
    expired(db,now)
    const queue = db.prepare(`SELECT * FROM worker_jobs WHERE status IN ('pending','retry')
      AND revoked_at IS NULL AND coalesce(next_attempt_at,0)<=? ORDER BY created_at,rowid`).all(now)
    for (const job of queue) {
      if (handlers && (!Object.hasOwn(handlers,job.action) || typeof handlers[job.action]!=='function')) continue
      let input
      try { input = snapshot(job) } catch {
        db.prepare(`UPDATE worker_jobs SET status='dead_letter',dead_lettered_at=?,updated_at=?,${release},
          last_error_code='INVALID_SNAPSHOT' WHERE tenant_id=? AND worker_job_id=?`)
          .run(now,now,job.tenant_id,job.worker_job_id)
        event(db,job,'dead_letter',now)
        continue
      }
      // The linked executor requires both a prior paid approval and a distinct
      // sync request. Standalone screenshot approvals do not write a dossier.
      if (options.requireDispatch && job.action==='dossier.sync' &&
        input.jobs?.video_story_analysis && !activeDispatch(db,job)) continue
      const workRoot = handlers?.[job.action]?.workRoot ?? options.workRoot
      const decision = assessSchedule(db,job.action,input,now,{ ...options,workRoot })
      if (!decision.ok) {
        const waitCode = 'WAIT_' + decision.reason
        if (job.last_error_code !== waitCode) {
          db.prepare(`UPDATE worker_jobs SET last_error_code=?,updated_at=? WHERE tenant_id=? AND worker_job_id=? AND status IN ('pending','retry')`)
            .run(waitCode,now,job.tenant_id,job.worker_job_id)
        }
        continue
      }
      const reserved = decision.reservedBytes
      const lease = db.prepare(`UPDATE worker_jobs SET status='running',lease_generation=lease_generation+1,
        attempt_count=attempt_count+1,lease_owner=?,lease_expires_at=?,disk_reserved_bytes=?,updated_at=?,
        last_error_code=CASE WHEN last_error_code LIKE 'WAIT_%' THEN NULL ELSE last_error_code END,
        next_attempt_at=NULL WHERE tenant_id=? AND worker_job_id=? AND status IN ('pending','retry')
        RETURNING *`).get(owner,now+leaseMs,reserved,now,job.tenant_id,job.worker_job_id)
      fenced(lease)
      event(db,lease,'running',now)
      return Object.freeze(lease)
    }
    return null
  })
}

export function renewLease(db,job,{ leaseMs=60000,now,clock=Date.now }={}) {
  transaction(db,() => {
    const at = now ?? clock()
    fenced(Number.isSafeInteger(leaseMs) && leaseMs>0 && db.prepare(`UPDATE worker_jobs SET
      lease_expires_at=max(lease_expires_at,?),updated_at=? WHERE ${guard}`).run(at+leaseMs,at,...args(job,at)).changes)
  })
}

function local(db,job,input,now) {
  const row = db.prepare(`SELECT * FROM worker_jobs WHERE ${guard}`).get(...args(job,now))
  fenced(row && ['action','person_id','employment_epoch','grant_version','authz_version','video_id','video_version',
    'project_id','business_line','account_id','idempotency_key'].every(k => row[k]===job[k]))
  const media = job.action==='media.process'
  const target = { videoId:job.video_id,projectId:job.project_id,businessLine:job.business_line,accountId:job.account_id,
    cutVersionId:input.cutVersionId,rawVersion:input.rawVersion }
  const action = media ? 'cut.upload' : job.action
  if (!objectPolicy(db,actorOf(job),target).allowedActions.includes(action) ||
    !db.prepare('SELECT 1 FROM videos WHERE tenant_id=? AND video_id=? AND version=?')
      .get(job.tenant_id,job.video_id,job.video_version)) throw new Error('JOB_FORBIDDEN')
  if (media) {
    const valid = db.prepare(`SELECT 1 FROM upload_sessions u JOIN cut_versions c USING(tenant_id,video_id,cut_version_id)
      WHERE tenant_id=? AND video_id=? AND cut_version_id=? AND c.status='uploaded' AND c.version=?
      AND c.source_asset_id IS NULL AND c.proxy_asset_id IS NULL AND c.editor_person_id=?
      AND u.upload_session_id=? AND u.status='completed' AND u.asset_kind='source_video'
      AND u.uploader_person_id=? AND u.employment_epoch=? AND u.grant_version=? AND u.authz_version=?
      AND u.bucket=? AND u.region=? AND u.object_key=? AND u.expected_size_bytes=?
      AND EXISTS(SELECT 1 FROM media_audit_events e WHERE e.tenant_id=u.tenant_id AND e.person_id=u.uploader_person_id
        AND e.object_id=u.upload_session_id AND e.action='upload.receipt' AND json_valid(e.status)
        AND json_extract(e.status,'$.result.objectVersionId')=?)`)
      .get(job.tenant_id,job.video_id,input.cutVersionId,input.cutVersion,job.person_id,input.sessionId,job.person_id,
        job.employment_epoch,job.grant_version,job.authz_version,input.bucket,input.region,input.objectKey,input.sizeBytes,
        input.objectVersionId)
    if (!valid || !input.rawVersion || !input.objectVersionId || job.idempotency_key!==input.sessionId)
      throw new Error('JOB_FORBIDDEN')
  }
  return action
}

export function completeJob(db,job,{ commit,now,clock=Date.now }={}) {
  return transaction(db,() => {
    const at = now ?? clock()
    local(db,job,snapshot(job),at)
    if (commit && commit()?.then) throw new Error('ASYNC_COMMIT')
    const finish = now ?? clock()
    fenced(db.prepare(`UPDATE worker_jobs SET status='succeeded',updated_at=?,last_error_code=NULL,${release}
      WHERE ${guard}`).run(finish,...args(job,finish)).changes)
    event(db,job,'succeeded',finish)
    return 'succeeded'
  })
}

export function failOrRetryJob(db,job,{ now,revoked=false,clock=Date.now }={}) {
  return transaction(db,() => {
    const at = now ?? clock()
    const status = revoked ? 'cancelled' : job.attempt_count>=job.max_attempts ? 'dead_letter' : 'retry'
    const delay = Math.min(300000,1000*2**(job.attempt_count-1))
    fenced(db.prepare(`UPDATE worker_jobs SET status=?,updated_at=?,revoked_at=?,next_attempt_at=?,dead_lettered_at=?,
      last_error_code=?,${release} WHERE ${guard}`).run(status,at,revoked ? at : null,status==='retry' ? at+delay : null,
      status==='dead_letter' ? at : null,revoked ? 'JOB_FORBIDDEN' : 'PROCESSING_FAILED',...args(job,at)).changes)
    if (revoked) stopPaidJobs(db,job,at)
    event(db,job,status,at)
    return status
  })
}

export async function runOnce(options) {
  const { db,handlers,config={},leaseMs=60000,clock=Date.now } = options
  if (!db || !handlers) throw new Error('CONSUMER_CONFIGURATION_REQUIRED')
  const job = claimNextJob(db,options)
  if (!job) return null
  const client = options.authorityClient ?? createAuthorityClient(config,'media-worker')
  const input = snapshot(job)
  const controller = new AbortController()
  const heartbeat = setInterval(() => {
    try { renewLease(db,job,{ leaseMs,clock }) } catch { controller.abort() }
  },Math.max(1,Math.floor(leaseMs/3)))
  async function checkpoint() {
    if (options.blocked?.()) controller.abort()
    controller.signal.throwIfAborted()
    const action = local(db,job,input,clock())
    if (!await checkAuthority(client,actorOf(job),action)) throw new Error('JOB_FORBIDDEN')
    if (options.blocked?.()) controller.abort()
    controller.signal.throwIfAborted()
    local(db,job,input,clock())
  }
  function reserveOutput(slot,sha256) {
    return transaction(db,() => {
      local(db,job,input,clock())
      const action = 'media.output.'+slot
      const prior = db.prepare(`SELECT status FROM media_audit_events WHERE tenant_id=? AND object_id=? AND action=?`)
        .get(job.tenant_id,job.worker_job_id,action)
      if (prior) {
        const recorded = JSON.parse(prior.status)
        if (recorded.sha256!==sha256) throw new Error('OUTPUT_CHANGED')
        return { id:recorded.id,recover:true }
      }
      const id = randomUUID()
      audit(db,actorOf(job),action,job.worker_job_id,JSON.stringify({ id,sha256 }),clock())
      return { id,recover:false }
    })
  }
  try {
    options.onClaim?.()
    await checkpoint()
    const commit = await handlers[job.action]({ job,input,checkpoint,reserveOutput,signal:controller.signal })
    await checkpoint()
    return completeJob(db,job,{ commit:typeof commit==='function' ? commit : undefined,clock })
  } catch (error) {
    try { return failOrRetryJob(db,job,{ revoked:error?.message==='JOB_FORBIDDEN',clock }) }
    catch (failure) {
      if (failure.message!=='LEASE_LOST') throw failure
      const current = db.prepare('SELECT status FROM worker_jobs WHERE tenant_id=? AND worker_job_id=?')
        .get(job.tenant_id,job.worker_job_id)
      return current?.status==='cancelled' ? 'cancelled' : 'lease_lost'
    }
  } finally { clearInterval(heartbeat) }
}
