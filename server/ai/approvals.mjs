import { randomUUID } from 'node:crypto'
import { sha256 } from '../../shared/contracts/office-identity-v1.mjs'
import { check,conflict,date,ids,permit,receipt,shape,version,video } from '../services/workflow.mjs'
import { normalizeSelection,resolveSelection } from '../services/archive-scope.mjs'
import { insertApproval } from './cost-ledger.mjs'
import { activeTranscript,asset,currentCut,taskHash,reusableApproval,reusableCampaignApproval } from './evidence.mjs'
import { readActiveRules } from '../feishu/kb-rules-reader.mjs'

export function rules(db,tenantId) {
  const read = ruleKind => readActiveRules({ db,tenantId,ruleKind })
  return { banned:read('banned_words'),pacing:read('pacing_rules') }
}

export function approvedManuscript(db,scope) {
  const row = db.prepare(`SELECT * FROM manuscript_revisions WHERE tenant_id=? AND video_id=?
    ORDER BY revision_no DESC LIMIT 1`).get(scope.tenantId,scope.videoId)
  if (row?.review_status!=='approved') return null
  conflict(sha256(row.content_markdown)===row.content_sha256,'INVALID_MANUSCRIPT')
  return row
}

// The immutable worker input pins the entire permitted evidence set. No provider, URL,
// raw prompt, financial values or credentials are accepted as part of the queue payload.
export function approvePipeline(ctx,{ videoId,cutVersionId },body) {
  shape(body,['videoVersion','cutVersion','budgetMonth','tasks'],['ad','snapshotId','salesSummaryId','reuseWorkerJobId','reuseCampaignWorkerJobId','snapshotIds','salesSummaryIds','organicReportIds'])
  const { db,actor,tenant:tenantId,now } = ctx
  const card = video(ctx,videoId,'dossier.sync')
  permit(ctx,{ videoId,cutVersionId },'funds.write')
  version(body.videoVersion,card.version)
  const base = { tenantId,videoId,cutVersionId,cutVersion:body.cutVersion }
  const { cut,source } = currentCut(db,base)
  version(body.cutVersion,cut.version)
  base.sourceAssetId = source.asset_id
  const transcript = activeTranscript(db,base)
  const jobs = {}
  check(Array.isArray(body.tasks) && body.tasks.length<=4)
  const reuseWorkerJobId = body.reuseWorkerJobId ?? null
  const reuseCampaignWorkerJobId = body.reuseCampaignWorkerJobId ?? null
  if (reuseWorkerJobId!==null) {
    ids(reuseWorkerJobId)
    check(body.tasks.every(b=>b?.task==='campaign_review_v1') && body.tasks.length<=1 && !body.ad && transcript)
    const prior = reusableApproval(db,actor,videoId,card.version,reuseWorkerJobId)
    conflict(prior.transcriptId===transcript.transcript_id && prior.cutVersionId===cutVersionId &&
      (!prior.transcriptHash || prior.transcriptHash===transcript.content_sha256),'STALE_ANALYSIS')
    for (const name of ['video_story_analysis','policy_risk_review']) jobs[name] = prior.jobs[name]
  } else check(body.tasks.length>0)
  for (const bill of body.tasks) {
    shape(bill,['task','estimatedFen','approvedLimitFen'])
    check(['video_story_analysis','policy_risk_review','campaign_review_v1','ad_snapshot_extract','doubao_asr'].includes(bill.task)
      && typeof bill.task==='string' && !jobs[bill.task])
    jobs[bill.task] = randomUUID()
  }
  const story = !!jobs.video_story_analysis
  check(story===!!jobs.policy_risk_review && !!jobs.doubao_asr===(story && !transcript) &&
    !!body.ad===!!jobs.ad_snapshot_extract,'TASK_SCOPE_MISMATCH')
  const lookup = kind => db.prepare(`SELECT asset_id FROM media_assets WHERE tenant_id=? AND video_id=?
    AND cut_version_id=? AND asset_kind=? AND lifecycle_status='verified' AND derived_from_asset_id=? ORDER BY rowid`)
    .all(tenantId,videoId,cutVersionId,kind,source.asset_id).map(a => a.asset_id)
  const frames = story ? lookup('keyframe') : []
  if (story) conflict(frames.length===4,'FOUR_FRAMES_REQUIRED')
  const audio = jobs.doubao_asr ? lookup('audio_64k') : []
  if (jobs.doubao_asr) conflict(audio.length===1,'AUDIO_REQUIRED')
  const { ad=null,snapshotId=null,salesSummaryId=null } = body
  if (ad) {
    shape(ad,['assetId','platform','planId','creativeId','businessDate'])
    ids(ad.assetId,ad.platform,ad.planId,ad.creativeId)
    date(ad.businessDate)
    asset(db,base,ad.assetId,'ad_screenshot')
    check(db.prepare('SELECT 1 FROM media_platform_accounts WHERE tenant_id=? AND platform=? AND account_id=?')
      .get(tenantId,ad.platform,card.account_id),'UNKNOWN_ACCOUNT')
  }
  if (snapshotId!==null) {
    ids(snapshotId)
    check(story && db.prepare(`SELECT 1 FROM performance_snapshots WHERE tenant_id=? AND video_id=? AND account_id=?
      AND snapshot_id=? AND window_kind='daily' AND staging_status='confirmed' AND attribution_level='exact_video'`)
      .get(tenantId,videoId,card.account_id,snapshotId),'UNCONFIRMED_METRICS')
  }
  if (salesSummaryId!==null) {
    ids(salesSummaryId)
    check(story && db.prepare(`SELECT 1 FROM sales_quality_summaries JOIN short_links USING(tenant_id,video_id,short_link_id)
      WHERE tenant_id=? AND video_id=? AND account_id=? AND summary_id=?`).get(tenantId,videoId,card.account_id,salesSummaryId))
  }
  const multi=['snapshotIds','salesSummaryIds','organicReportIds'].some(k=>Object.hasOwn(body,k))
  const selection=normalizeSelection(body)
  if (multi) check(story && cut.stage==='fine_cut' && cut.status==='approved','APPROVAL_REQUIRED')
  const scope=story?resolveSelection(ctx,card,selection):null
  if (reuseCampaignWorkerJobId!==null) {
    ids(reuseCampaignWorkerJobId)
    check(!jobs.campaign_review_v1 && multi && scope?.scopeHash && transcript,'TASK_SCOPE_MISMATCH')
    const priorCampaign = reusableCampaignApproval(db,actor,videoId,card.version,reuseCampaignWorkerJobId,scope.scopeHash)
    conflict(priorCampaign.transcriptId===transcript.transcript_id && priorCampaign.cutVersionId===cutVersionId &&
      (!priorCampaign.transcriptHash || priorCampaign.transcriptHash===transcript.content_sha256),'STALE_ANALYSIS')
    jobs.campaign_review_v1 = priorCampaign.jobs.campaign_review_v1
  }
  const { banned,pacing } = rules(db,tenantId)
  // Human confirmation can advance the table projection without changing the cut or the video.
  const last = db.prepare(`SELECT max(json_extract(input_snapshot_json,'$.projectionVersion')) n FROM worker_jobs
    WHERE tenant_id=? AND video_id=? AND action='dossier.sync'`).get(tenantId,videoId).n
  const projectionVersion = Math.max(card.version,(last ?? 0)+1)
  const input = { ...base,jobs,frames,ad,audioId:audio[0] ?? null,snapshotId,salesSummaryId,reuseWorkerJobId,
    ...reuseCampaignWorkerJobId && { reuseCampaignWorkerJobId },projectionVersion,
    ...multi && {...selection,scopeHash:scope.scopeHash},
    manuscriptHash:approvedManuscript(db,base)?.content_sha256 ?? null,
    transcriptId:transcript?.transcript_id ?? jobs.doubao_asr ?? null,transcriptHash:transcript?.content_sha256 ?? null,
    bannedId:banned.snapshotId ?? null,pacingId:pacing.snapshotId ?? null }
  for (const bill of body.tasks)
    insertApproval(ctx,card,body.budgetMonth,bill,jobs[bill.task],taskHash(input,bill.task))
  const workerJobId = randomUUID()
  const json = JSON.stringify(input)
  db.prepare(`INSERT INTO worker_jobs(tenant_id,worker_job_id,video_id,person_id,employment_epoch,grant_version,
    authz_version,video_version,idempotency_key,action,project_id,business_line,account_id,input_snapshot_json,
    input_sha256,status,disk_reserved_bytes,attempt_count,max_attempts,created_at,updated_at)
    VALUES(?,?,?,?,?,?,?,?,?,'dossier.sync',?,?,?,?,?,'pending',0,0,3,?,?)`)
    .run(tenantId,workerJobId,videoId,ctx.person,actor.employmentEpoch,actor.grantVersion,actor.authzVersion,
      card.version,ctx.key,card.project_id,card.business_line,card.account_id,json,sha256(json),now,now)
  return receipt(workerJobId,{ workerJobId,jobs,asrSkipped:transcript?.source==='editor_upload' })
}
