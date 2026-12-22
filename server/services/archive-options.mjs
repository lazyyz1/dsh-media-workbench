import {video,permit,conflict,check,integer} from './workflow.mjs'
import {budgetMonth} from '../ai/cost-ledger.mjs'
import {rules,approvePipeline} from '../ai/approvals.mjs'
import {sha256} from '../../shared/contracts/office-identity-v1.mjs'
import {normalizeSelection} from './archive-scope.mjs'
import {insights} from './performance.mjs'
import {objectPolicy} from '../auth/object-policy.mjs'

function state(ctx,videoId){
  const {db,actor,tenant,person}=ctx
  const card=video(ctx,videoId,'dossier.sync')
  permit(ctx,{videoId},'funds.write')
  const primary={scope:'project',projectId:card.project_id,businessLine:card.business_line,accountId:card.account_id}
  const rights=objectPolicy(db,actor,primary)
  const canBudget=rights.allowedActions.includes('video.create') && rights.allowedActions.includes('funds.write')
  const month=budgetMonth()
  const budget=canBudget ? db.prepare(`SELECT budget_fen budgetFen,settled_fen settledFen,reserved_fen reservedFen,version
    FROM project_budgets WHERE tenant_id=? AND project_id=? AND budget_month=?`).get(tenant,card.project_id,month):null
const history=db.prepare(`SELECT worker_job_id id,input_snapshot_json raw,input_sha256 hash,status,attempt_count attempt FROM worker_jobs
    WHERE tenant_id=? AND person_id=? AND video_id=? AND video_version=? AND employment_epoch=? AND grant_version=?
    AND authz_version=? AND action='dossier.sync' AND revoked_at IS NULL
    AND json_type(input_snapshot_json,'$.jobs.video_story_analysis')='text'
    ORDER BY created_at DESC,rowid DESC`).all(tenant,person,videoId,card.version,actor.employmentEpoch,actor.grantVersion,actor.authzVersion)
  const {banned,pacing}=rules(db,tenant)
  const active=banned.status==='ACTIVE' && banned.rules.some(r=>['启用','生效','active'].includes(r.values['生效状态']))
  const latest=history[0]
  const prior=latest && sha256(latest.raw)===latest.hash && JSON.parse(latest.raw)
  const approved=!!prior && ['running','retry','pending'].includes(latest.status)
  const stale=approved && (prior.bannedId!==banned.snapshotId || prior.pacingId!==(pacing.snapshotId??null))
  const cancelId=approved && latest.status==='pending' && !latest.attempt &&
    !db.prepare("SELECT 1 FROM media_audit_events WHERE tenant_id=? AND action='dossier.dispatch' AND object_id=?").get(tenant,latest.id)
    ?latest.id:null
  const billing=db.prepare(`SELECT ai_job_id id,status,revoked_at FROM ai_jobs WHERE tenant_id=? AND video_id=? AND video_version=?
    AND job_kind IN ('ai','asr')`).all(tenant,videoId,card.version)
  const paid=new Set(billing.filter(x=>x.status==='SETTLED' && x.revoked_at==null).map(x=>x.id))
  const usable=history.find(row=>{
    if(row.status!=='succeeded'||sha256(row.raw)!==row.hash)return false
    const v=JSON.parse(row.raw)
    return !v.reuseWorkerJobId && v.bannedId===banned.snapshotId && v.pacingId===(pacing.snapshotId??null) &&
      paid.has(v.jobs.video_story_analysis) && paid.has(v.jobs.policy_risk_review)
  })
  const needsReview=billing.some(r=>['SUBMIT_INTENT_RECORDED','SUBMIT_UNKNOWN','SUBMITTED','QUERYING','RECONCILIATION_REQUIRED','BUDGET_RESERVED'].includes(r.status)) ||
    !usable && history.some(r=>r.status==='dead_letter' && Object.values(JSON.parse(r.raw).jobs).some(id=>paid.has(id)))
  return {card,month,budget:budget??null,canBudget,active,approved,stale,cancelId,needsReview,reuse:usable?.id??null,prior,
    findReusableCampaign(scopeHash,cutVersionId,transcript){
      if(!scopeHash || !transcript)return null
      const hit=history.find(row=>{
        if(row.status!=='succeeded'||sha256(row.raw)!==row.hash)return false
        const v=JSON.parse(row.raw)
        return !v.reuseCampaignWorkerJobId && v.scopeHash===scopeHash && v.cutVersionId===cutVersionId
          && v.transcriptId===transcript.transcript_id && (!v.transcriptHash || v.transcriptHash===transcript.content_sha256)
          && v.bannedId===banned.snapshotId && v.pacingId===(pacing.snapshotId??null)
          && v.jobs?.campaign_review_v1 && paid.has(v.jobs.campaign_review_v1)
      })
      return hit?.id ?? null
    }}
}

export function cancel(ctx,{videoId},{workerJobId,version,...rest}){
  const {card,cancelId,prior}=state(ctx,videoId)
  conflict(!Object.keys(rest).length && !!cancelId && workerJobId===cancelId && card.version===version,'APPROVAL_CHANGED')
  const {db,tenant,now,person}=ctx
  conflict(db.prepare(`UPDATE worker_jobs SET status='cancelled',revoked_at=?,updated_at=?
    WHERE tenant_id=? AND worker_job_id=? AND person_id=? AND status='pending' AND attempt_count=0 AND revoked_at IS NULL`)
    .run(now,now,tenant,cancelId,person).changes===1,'APPROVAL_CHANGED')
  if(!prior.reuseWorkerJobId){
    for(const id of Object.values(prior.jobs)){
      conflict(db.prepare(`UPDATE ai_jobs SET status='CANCELLED',revoked_at=?,updated_at=?,version=version+1
        WHERE tenant_id=? AND person_id=? AND ai_job_id=? AND status='APPROVED' AND revoked_at IS NULL`)
        .run(now,now,tenant,person,id).changes===1,'APPROVAL_CHANGED')
    }
  }
  return {objectId:cancelId,result:{videoId,status:'cancelled'}}
}

export function archiveState(ctx,videoId){
  return state(ctx,videoId)
}

export function options(ctx,{videoId}){
  const {card,month,budget,canBudget,active,approved,stale,cancelId,needsReview,reuse,prior}=state(ctx,videoId)
  const {feedback,organic}=insights(ctx,{videoId})
  const allow=r=>objectPolicy(ctx.db,ctx.actor,{videoId,accountId:r.accountId,
    ...r.accountId!==card.account_id && {platform:r.platform}}).allowedActions.includes('funds.write')
  const select=prior ? normalizeSelection(prior):normalizeSelection({})
  const reports=ctx.db.prepare(`SELECT snapshot_id snapshotId,account_id accountId,platform FROM performance_snapshots
    WHERE tenant_id=? AND video_id=? AND staging_status='confirmed' AND attribution_level='exact_video' AND window_kind='daily'`)
    .all(ctx.tenant,videoId).filter(allow).map(r=>r.snapshotId)
  const sales=feedback.filter(allow).map(({summaryId,platform,accountId,businessDate,netNewLeads,trackingCode})=>
    ({summaryId,platform,accountId,businessDate,netNewLeads,trackingCode}))
  const natural=organic.filter(r=>r.stagingStatus==='confirmed' && allow(r))
  return {videoId,version:card.version,month,budget,canBudget,active,approved,stale,cancelId,needsReview,reusable:!!reuse,sales,natural,reports,
    selection:{snapshotIds:select.snapshotIds.filter(id=>reports.includes(id)),
      salesSummaryIds:select.salesSummaryIds.filter(id=>sales.some(s=>s.summaryId===id)),
      organicReportIds:select.organicReportIds.filter(id=>natural.some(s=>s.reportId===id))}}
}
export function approve(ctx,params,body){
  const {month,active,approved,needsReview,reuse,budget}=state(ctx,params.videoId)
  conflict(!approved,'APPROVAL_PENDING')
  conflict(!needsReview,'RECONCILIATION_REQUIRED')
  conflict(active,'BANNED_WORDS_UNAVAILABLE')
  check(body.budgetMonth===month && Array.isArray(body.tasks) && Array.isArray(body.snapshotIds)
    && Array.isArray(body.salesSummaryIds) && Array.isArray(body.organicReportIds)
    && !['reuseWorkerJobId','snapshotId','salesSummaryId','ad'].some(key=>Object.hasOwn(body,key)),'INVALID_SELECTION')
  if(reuse)check(!body.tasks.length,'REUSE_AVAILABLE')
  else {
    check(body.tasks.length>=2 && body.tasks.every(x=>x && ['video_story_analysis','policy_risk_review','doubao_asr'].includes(x.task)))
    const cap=body.tasks.reduce((n,x)=>integer(n+integer(x.approvedLimitFen,1)),0)
    conflict(budget && budget.budgetFen-budget.reservedFen-budget.settledFen>=cap,'BUDGET_EXCEEDED')
  }
  return approvePipeline(ctx,params,{...body,...reuse && {reuseWorkerJobId:reuse}})
}
