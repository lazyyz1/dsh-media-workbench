import { sha256 } from '../../shared/contracts/office-identity-v1.mjs'
import { audit } from '../auth/session-service.mjs'
import { approvePipeline } from '../ai/approvals.mjs'
import { budgetMonth } from '../ai/cost-ledger.mjs'
import { conflict } from './workflow.mjs'

// An explicit sync may join an already approved run, or reproject a settled
// analysis. It may not create a bill, select another employee's approval, or
// substitute a different attribution window. Both queues share the API lock.
export function approvedDispatch(db,actor,video,jobId,now) {
  const {tenantId:tenant,personId:person,employmentEpoch,grantVersion,authzVersion} = actor
  const videoId = video.video_id
  const prior = db.prepare(`SELECT * FROM worker_jobs WHERE tenant_id=? AND person_id=?
    AND employment_epoch=? AND grant_version=? AND authz_version=? AND video_id=? AND video_version=?
    AND project_id=? AND business_line=? AND account_id=? AND action='dossier.sync'
    AND json_type(input_snapshot_json,'$.jobs.video_story_analysis')='text'
    AND json_type(input_snapshot_json,'$.jobs.policy_risk_review')='text'
    ORDER BY created_at DESC,rowid DESC LIMIT 1`)
    .get(tenant,person,employmentEpoch,grantVersion,authzVersion,videoId,video.version,
      video.project_id,video.business_line,video.account_id)
  if (!prior || prior.revoked_at!==null || ['cancelled','dead_letter'].includes(prior.status)) return 'approval_required'
  conflict(sha256(prior.input_snapshot_json)===prior.input_sha256,'INVALID_SNAPSHOT')
  let workerId = prior.worker_job_id
  let status = prior.status
  if (status==='succeeded') {
    const input = JSON.parse(prior.input_snapshot_json)
    const { result } = approvePipeline({ db,actor,tenant,person,now,key:'dossier/'+jobId },
      {videoId,cutVersionId:input.cutVersionId},{
        videoVersion:video.version,cutVersion:input.cutVersion,budgetMonth:budgetMonth(now),tasks:[],
        reuseWorkerJobId:input.reuseWorkerJobId ?? workerId,
        ...input.jobs.campaign_review_v1 && { reuseCampaignWorkerJobId:input.reuseCampaignWorkerJobId ?? workerId },
        ...input.snapshotIds ? {snapshotIds:input.snapshotIds,salesSummaryIds:input.salesSummaryIds,
          organicReportIds:input.organicReportIds} : {snapshotId:input.snapshotId,salesSummaryId:input.salesSummaryId},
      })
    workerId = result.workerJobId
    status = 'pending'
  }
  // Keep the immutable association in the audit trail. Multiple idempotency
  // keys may watch one worker, but they cannot multiply the approved charges.
  audit(db,actor,'dossier.dispatch',workerId,jobId,now)
  return status
}

const tracking = `tenant_id=? AND person_id=? AND video_id=? AND video_version=?
  AND employment_epoch=? AND grant_version=? AND authz_version=? AND action='dossier.sync'
  AND status IN ('pending','retry','running') AND job_id IN (
    SELECT status FROM media_audit_events WHERE tenant_id=? AND person_id=? AND action='dossier.dispatch' AND object_id=?)`
const args = job => [job.tenant_id,job.person_id,job.video_id,job.video_version,job.employment_epoch,
  job.grant_version,job.authz_version,job.tenant_id,job.person_id,job.worker_job_id]

export function activeDispatch(db,job) {
  return db.prepare('SELECT job_id FROM outbox_jobs WHERE '+tracking+' ORDER BY rowid LIMIT 1')
    .get(...args(job))?.job_id
}

export function publishDispatchState(db,job,status) {
  // A handler returning normally is not proof that the canonical document and
  // the selected tables were confirmed. Require the real pipeline's receipt.
  if (status==='succeeded' && activeDispatch(db,job)) {
    const verified = db.prepare(`SELECT 1 FROM dossier_bindings_v2 b WHERE tenant_id=? AND video_id=?
      AND dossier_kind='canonical' AND status='synced' AND last_complete_video_version=?
      AND EXISTS(SELECT 1 FROM media_audit_events e WHERE e.tenant_id=b.tenant_id AND e.person_id=?
        AND e.action='pipeline.complete' AND e.object_id=? AND e.status='synced')`)
      .get(job.tenant_id,job.video_id,job.video_version,job.person_id,job.worker_job_id)
    if (!verified) throw new Error('UNVERIFIED_DISPATCH')
  }
  db.prepare('UPDATE outbox_jobs SET status=? WHERE '+tracking).run(status,...args(job))
}
