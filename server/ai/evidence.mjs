import { sha256 } from '../../shared/contracts/office-identity-v1.mjs'
import { lockedPair,latest } from '../services/editing.mjs'
import { conflict,evidence,found } from '../services/workflow.mjs'
import { assertLiveJob } from './cost-ledger.mjs'

export const taskHash = (input,task) => sha256(JSON.stringify([task,input]))
export function asset(db,scope,id,kind) {
  const a = db.prepare(`SELECT * FROM media_assets WHERE tenant_id=? AND video_id=? AND cut_version_id=?
    AND asset_id=? AND asset_kind=? AND lifecycle_status='verified' AND size_bytes>0`)
    .get(scope.tenantId,scope.videoId,scope.cutVersionId,id,kind)
  conflict(a && (kind==='ad_screenshot' || a.derived_from_asset_id===scope.sourceAssetId),'INVALID_EVIDENCE')
  return a
}

export function currentCut(db,scope) {
  const { tenantId:tenant,videoId,cutVersionId } = scope
  const ctx = { tenant,db }
  const cut = latest(ctx,videoId)
  const original = evidence(ctx,'cut.reserve',cutVersionId)
  conflict(cut?.cut_version_id===cutVersionId && original?.videoId===videoId &&
    !['superseded','revoked_frozen'].includes(cut.status) &&
    db.prepare(`SELECT 1 FROM shoot_handoffs h JOIN video_cards c USING(tenant_id,video_id)
      WHERE tenant_id=? AND video_id=? AND h.raw_version=? AND h.status='accepted'
      AND h.accepted_by_editor_id=? AND c.assigned_editor_id=? AND c.archive_status='active'`)
      .get(tenant,videoId,original.rawVersion,cut.editor_person_id,cut.editor_person_id),'STALE_CUT')
  lockedPair(ctx,cut)
  const source = found(db.prepare('SELECT * FROM media_assets WHERE tenant_id=? AND asset_id=?').get(tenant,cut.source_asset_id))
  conflict(source.duration_ms>0,'MISSING_DURATION')
  return { cut,source }
}

export function activeTranscript(db,scope) {
  const { cut,source } = currentCut(db,scope)
  const t = db.prepare('SELECT * FROM transcript_assets WHERE tenant_id=? AND video_id=? AND cut_version_id=? AND is_active=1')
    .get(scope.tenantId,scope.videoId,scope.cutVersionId)
  if (!t) return null
  const rows = JSON.parse(t.segments_json)
  const timed = t.format!=='txt'
  let duration = null
  conflict(Array.isArray(rows) && rows.length && rows.every((r,i) => {
    if (r.index!==i+1 || typeof r.text!=='string' || !r.text.trim()) return false
    if (!timed) return r.startMs===null && r.endMs===null
    duration = Math.max(duration ?? 0,r.endMs)
    return Number.isSafeInteger(r.startMs) && Number.isSafeInteger(r.endMs) &&
      r.startMs>=(rows[i-1]?.startMs ?? 0) && r.endMs>r.startMs && r.endMs<=source.duration_ms+250
  }) && rows.map(r => r.text).join('\n')===t.content_text && sha256(t.content_text)===t.content_sha256 &&
    duration===t.duration_ms,'INVALID_TRANSCRIPT')
  if (t.source==='editor_upload') {
    const receipt = evidence({ db,tenant:scope.tenantId },'transcript.upload',t.transcript_id)
    conflict(t.uploader_person_id===cut.editor_person_id && ['srt','vtt','txt'].includes(t.format) &&
      receipt?.source===t.source && receipt.contentSha256===t.content_sha256 && receipt.durationMs===duration &&
      receipt.format===t.format && receipt.version<=cut.version,'INVALID_TRANSCRIPT')
  } else {
    const record = db.prepare("SELECT status FROM media_audit_events WHERE tenant_id=? AND action='asr.result' AND object_id=?")
      .get(scope.tenantId,t.transcript_id)
    const result = record && JSON.parse(record.status)
    conflict(result?.contentHash===t.content_sha256 && result.cutVersionId===scope.cutVersionId &&
      Math.abs(result.durationMs-source.duration_ms)<=500,'INVALID_TRANSCRIPT')
    conflict(t.source==='doubao_asr' && db.prepare(`SELECT 1 FROM ai_jobs WHERE tenant_id=? AND video_id=?
      AND ai_job_id=? AND job_kind='asr' AND status='SETTLED' AND revoked_at IS NULL`)
      .get(scope.tenantId,scope.videoId,t.transcript_id),'INVALID_TRANSCRIPT')
  }
  return t
}

export function reusableApproval(db,actor,videoId,videoVersion,workerId) {
  const row = db.prepare(`SELECT * FROM worker_jobs WHERE tenant_id=? AND worker_job_id=? AND video_id=?
    AND video_version=? AND person_id=? AND employment_epoch=? AND grant_version=? AND authz_version=?
    AND action='dossier.sync' AND status='succeeded' AND revoked_at IS NULL`)
    .get(actor.tenantId,workerId,videoId,videoVersion,actor.personId,actor.employmentEpoch,actor.grantVersion,actor.authzVersion)
  conflict(row && sha256(row.input_snapshot_json)===row.input_sha256,'STALE_ANALYSIS')
  const original = JSON.parse(row.input_snapshot_json)
  conflict(!original.reuseWorkerJobId && original.jobs.video_story_analysis && original.jobs.policy_risk_review,'STALE_ANALYSIS')
  return original
}

export function reusableCampaignApproval(db,actor,videoId,videoVersion,workerId,scopeHash) {
  const row = db.prepare(`SELECT * FROM worker_jobs WHERE tenant_id=? AND worker_job_id=? AND video_id=?
    AND video_version=? AND person_id=? AND employment_epoch=? AND grant_version=? AND authz_version=?
    AND action='dossier.sync' AND status='succeeded' AND revoked_at IS NULL`)
    .get(actor.tenantId,workerId,videoId,videoVersion,actor.personId,actor.employmentEpoch,actor.grantVersion,actor.authzVersion)
  conflict(row && sha256(row.input_snapshot_json)===row.input_sha256,'STALE_ANALYSIS')
  const original = JSON.parse(row.input_snapshot_json)
  conflict(!original.reuseCampaignWorkerJobId && original.jobs.campaign_review_v1 && original.scopeHash && original.scopeHash===scopeHash,'STALE_ANALYSIS')
  return original
}

export function paidScope(db,j,task,workerId=null,{ pulling=false }={}) {
  assertLiveJob(db,j)
  const row = db.prepare(`SELECT w.* FROM worker_jobs w WHERE tenant_id=? AND video_id=? AND person_id=?
    AND action='dossier.sync' AND video_version=? AND revoked_at IS NULL
    AND ((status='running' AND lease_expires_at>?) OR (status='retry' AND ?=1))
    AND json_extract(input_snapshot_json,?)=? AND (? IS NULL OR worker_job_id=?)`)
    .get(j.tenant_id,j.video_id,j.person_id,j.video_version,Date.now(),Number(pulling),'$.jobs.'+task,j.ai_job_id,workerId,workerId)
  conflict(row && sha256(row.input_snapshot_json)===row.input_sha256,'APPROVAL_MISMATCH')
  const input = JSON.parse(row.input_snapshot_json)
  let approved = input
  if (input.reuseWorkerJobId && ['video_story_analysis','policy_risk_review'].includes(task)) {
    approved = reusableApproval(db,{ tenantId:j.tenant_id,personId:j.person_id,employmentEpoch:j.employment_epoch,
      grantVersion:j.grant_version,authzVersion:j.authz_version },j.video_id,j.video_version,input.reuseWorkerJobId)
    conflict(j.status==='SETTLED' && approved.jobs[task]===j.ai_job_id
      && ['cutVersionId','cutVersion','sourceAssetId','frames','transcriptId','manuscriptHash','bannedId','pacingId']
        .every(k => JSON.stringify(input[k])===JSON.stringify(approved[k])),'STALE_ANALYSIS')
  } else if (input.reuseCampaignWorkerJobId && task==='campaign_review_v1') {
    approved = reusableCampaignApproval(db,{ tenantId:j.tenant_id,personId:j.person_id,employmentEpoch:j.employment_epoch,
      grantVersion:j.grant_version,authzVersion:j.authz_version },j.video_id,j.video_version,input.reuseCampaignWorkerJobId,input.scopeHash)
    conflict(j.status==='SETTLED' && approved.jobs.campaign_review_v1===j.ai_job_id
      && ['cutVersionId','cutVersion','sourceAssetId','frames','transcriptId','manuscriptHash','bannedId','pacingId','scopeHash']
        .every(k => JSON.stringify(input[k])===JSON.stringify(approved[k])),'STALE_ANALYSIS')
  }
  const { cut } = currentCut(db,input)
  conflict(input.tenantId===j.tenant_id && input.videoId===j.video_id && input.sourceAssetId===cut.source_asset_id &&
    input.cutVersion===cut.version && taskHash(approved,task)===j.input_sha256 &&
    ['authz_version','employment_epoch','grant_version','project_id'].every(k => j[k]===row[k]),'APPROVAL_MISMATCH')
  return input
}

export async function readImage(storage,row,signal) {
  const { object_key:objectKey,object_version_id:objectVersionId,size_bytes:size } = row
  conflict(storage.bucket===row.bucket && storage.region===row.region && size<=8*1024**2,'INVALID_IMAGE')
  const response = await storage.getObjectRange({ objectKey,objectVersionId,range:'bytes=0-'+(size-1),signal })
  const bytes = response.body
  conflict(response.status===206 && response.objectVersionId===objectVersionId && response.contentRange==='bytes 0-'+(size-1)+'/'+size &&
    Buffer.isBuffer(bytes) && bytes.length===size && sha256(bytes)===row.sha256,'INVALID_EVIDENCE')
  const jpeg = bytes.subarray(0,3).toString('hex')==='ffd8ff' && bytes.subarray(-2).toString('hex')==='ffd9'
  conflict(jpeg || bytes.subarray(0,8).toString('hex')==='89504e470d0a1a0a','INVALID_IMAGE')
  return { id:row.asset_id,bytes,mime:jpeg?'image/jpeg':'image/png' }
}
