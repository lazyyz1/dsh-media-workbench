import { productionHistory } from './production-history.mjs'
import { reviewExtras } from './editing.mjs'
import { attachLabels } from './person-labels.mjs'
import { intake,lastRevision,reservedRawVersion,revisionKey,shootTime } from './production-state.mjs'
import { readReason } from './return-reason.mjs'
import { hasPreview } from '../storage/frame-preview.mjs'
import { objectPolicy,reviewMandate } from '../auth/object-policy.mjs'
import { allowed,evidence,found,permit } from './workflow.mjs'
import { normalizeSelection } from './archive-scope.mjs'
import { performance,organicReports } from './performance.mjs'
import { labels } from './rules.mjs'
import { buildExternalWritingBrief } from '../../shared/contracts/dossier-v2.mjs'
import { sha256 } from '../../shared/contracts/office-identity-v1.mjs'

const scope = 'tenant_id=? AND video_id=?'
const cards = `SELECT v.video_id videoId,v.version,v.project_id projectId,v.business_line businessLine,
  v.account_id accountId,destination_id destinationId,topic_title topicTitle,business_date businessDate,
  assigned_shooter_id assignedShooterId,assigned_editor_id assignedEditorId,assigned_reviewer_id assignedReviewerId,
  publish_policy_mode publishPolicyMode,archive_status archiveStatus,parent_video_id parentVideoId,
  scheduled_date scheduledDate,edit_window_start_min editWindowStartMin,edit_window_end_min editWindowEndMin
  FROM videos v JOIN video_cards c USING(tenant_id,video_id)`

function accounts({db,tenant,person,actor}) {
  return db.prepare(`SELECT DISTINCT project_id projectId,business_line businessLine,account_id accountId,platform
    FROM media_account_grants JOIN media_platform_accounts USING(tenant_id,account_id)
    WHERE tenant_id=? AND person_id=? AND employment_epoch=? AND grant_version=? AND authz_version=?
    AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>?) ORDER BY project_id,account_id`)
    .all(tenant,person,actor.employmentEpoch,actor.grantVersion,actor.authzVersion,Date.now())
}

function syncState({db,tenant},id,full) {
  const key = [tenant,id]
  const binding = db.prepare(`SELECT status,binding_id bindingId,last_observed_revision revision,
    last_attempted_video_version attemptedVersion,last_complete_video_version completeVersion,
    last_complete_revision completeRevision,updated_at updatedAt FROM dossier_bindings_v2 WHERE `+scope).get(...key) ?? null
  const operation = db.prepare(`SELECT status,operation_id operationId,lease_generation generation,updated_at updatedAt
    FROM external_operations WHERE `+scope).get(...key) ?? null
  const jobs = db.prepare(`SELECT status,job_id jobId,video_version videoVersion,created_at createdAt FROM outbox_jobs
    WHERE ${scope} AND action='dossier.sync' ORDER BY created_at DESC,rowid DESC`).all(...key)
  const latest = jobs[0]
  const status = ['CREATE_UNKNOWN','MANUAL_REVIEW'].includes(operation?.status) ? operation.status :
    binding?.status==='partial' ? 'partial' :
    latest && latest.status!=='succeeded' ? latest.status :
    operation && operation.status!=='VERIFIED' ? operation.status :
    binding?.status ?? operation?.status ?? latest?.status ?? 'idle'
  if (!full) return {status}
  const conflicts = []
  if (operation && binding?.status==='partial') {
    const last = db.prepare(`SELECT result_json FROM external_operation_attempts WHERE tenant_id=? AND operation_id=?
      AND step='sync' ORDER BY attempt_id DESC LIMIT 1`).get(tenant,operation.operationId)
    const data = last && JSON.parse(last.result_json)
    for (const item of Array.isArray(data?.conflicts) ? data.conflicts : []) {
      if (/^[a-z][a-z0-9_.-]{0,80}$/i.test(item?.anchorId) && /^[a-z_]{1,80}$/i.test(item?.reason))
        conflicts.push({anchorId:item.anchorId,reason:item.reason})
    }
    if (data?.commentsUnknown) conflicts.push({anchorId:'document',reason:'comments_unknown'})
  }
  return {status,binding,operation,jobs,conflicts}
}

function tasks(ctx,id,full) {
  const {db,actor,tenant} = ctx
  const rows = db.prepare(`SELECT publish_task_id taskId,platform,account_id accountId,publish_policy_mode publishPolicyMode,
    assigned_publisher_id assignedPublisherId,actual_publisher_id actualPublisherId,recorded_by_person_id recordedByPersonId,
    published_at publishedAt,status,version,approval_id approvalId
    ${ctx.original?',created_at createdAt,updated_at updatedAt,platform_post_id platformPostId':''}
    FROM publish_tasks WHERE ${scope} ORDER BY created_at`).all(tenant,id)
  return rows.flatMap(task => {
    const target = {videoId:id,accountId:task.accountId,platform:task.platform,publishTaskId:task.taskId}
    const grant = objectPolicy(db,actor,target)
    if (!grant.allowedActions.includes('video.read')) return []
    const allowedActions = grant.allowedActions.filter(a=>a==='publish.claim')
    if (grant.allowedActions.includes('receipt.write') && task.assignedPublisherId) {
      const publisher = db.prepare(`SELECT tenant_id tenantId,person_id personId,employment_epoch employmentEpoch,
        grant_version grantVersion,authz_version authzVersion FROM media_principals WHERE tenant_id=? AND person_id=?`)
        .get(tenant,task.assignedPublisherId)
      const action = task.status==='published' ? 'publish.correct' : 'publish.execute'
      if (objectPolicy(db,publisher,target).allowedActions.includes(action)) allowedActions.push('receipt.write')
    }
    const revisions = db.prepare(`SELECT revision_no revisionNo,actual_publisher_id actualPublisherId,
      recorded_by_person_id recordedByPersonId,platform_post_id platformPostId,platform_url platformUrl,reason,
      created_at createdAt FROM publish_receipt_revisions WHERE tenant_id=? AND publish_task_id=? ORDER BY revision_no`)
      .all(tenant,task.taskId)
    return [{...task,allowedActions,revisionCount:revisions.length,...full && {revisions}}]
  })
}

function cuts(ctx,card,grant,full) {
  const {db,tenant,actor,person} = ctx
  const key = [tenant,card.videoId]
  const video = {project_id:card.projectId,business_line:card.businessLine,account_id:card.accountId,
    video_id:card.videoId,assigned_reviewer_id:card.assignedReviewerId}
  const rows = db.prepare(`SELECT cut_version_id,cut_no,stage,status,version,editor_person_id,designated_reviewer_id,
    proxy_asset_id,source_asset_id FROM cut_versions WHERE ${scope} ORDER BY cut_no DESC`+(full ? '' : ' LIMIT 1')).all(...key)
  return rows.map((row,i) => {
    const cutVersionId = row.cut_version_id
    const args = [...key,cutVersionId]
    const transcript = db.prepare(`SELECT transcript_id transcriptId,source,format,duration_ms durationMs,
      json_array_length(segments_json) segmentCount,content_sha256 contentSha256,created_at createdAt
      FROM transcript_assets WHERE ${scope} AND cut_version_id=? AND is_active=1`).get(...args) ?? null
    if (transcript) transcript.asrSkipped = transcript.source==='editor_upload'
    const cut = {cutVersionId,cutNo:row.cut_no,stage:row.stage,status:row.status,version:row.version,
      designatedReviewerId:row.designated_reviewer_id,transcript}
    if(ctx.original){
      cut.editorPersonId=row.editor_person_id
      cut.durationMs=row.source_asset_id?db.prepare(`SELECT duration_ms FROM media_assets WHERE tenant_id=? AND video_id=?
        AND cut_version_id=? AND asset_id=? AND asset_kind='source_video' AND lifecycle_status='verified'`)
        .get(...args,row.source_asset_id)?.duration_ms??null:null
      const submitted=db.prepare(`SELECT created_at submittedAt FROM media_audit_events WHERE tenant_id=?
        AND action='cut.upload' AND object_id=? AND json_valid(status)
        AND json_extract(status,'$.result.videoId')=? ORDER BY rowid DESC LIMIT 1`).get(tenant,cutVersionId,card.videoId)
      cut.submittedAt=submitted?.submittedAt??null
    }
    if (ctx.enhanced) {
      const raw=reservedRawVersion(db,tenant,card.videoId,cutVersionId)
      const current=card.handoff?.rawVersion
      const counts=db.prepare(`SELECT count(*) openNoteCount,count(*) FILTER(WHERE severity='must_fix') openMustFixCount
        FROM review_notes WHERE ${scope} AND cut_version_id=? AND status='open'`).get(...args)
      const approval=db.prepare(`SELECT approval_id,decision FROM approvals WHERE ${scope} AND cut_version_id=?
        ORDER BY approval_version DESC LIMIT 1`).get(...args)
      Object.assign(cut,counts,{sourceBound:row.source_asset_id!=null,
        rawBindingStatus:!Number.isSafeInteger(raw) || !current ? 'unknown' :
          raw===current && card.handoff.status==='accepted' ? 'current' : 'stale',
        approvalId:approval?.approval_id ?? null,approvalDecision:approval?.decision ?? null,
        returnReason:approval?.decision==='rejected' ? readReason(ctx,'review.return',approval.approval_id,card.videoId) : null,
        actingForReview:!i && grant.allowedActions.includes('review.note') &&
          typeof reviewMandate(db,actor,video,video,row,grant.domainRoles,Date.now())==='string'})
      if (!i && cut.sourceBound && cut.rawBindingStatus==='current' &&
          hasPreview(ctx,{videoId:card.videoId,cutVersionId})) cut.hasPreview=true
    }
    if (!full) return cut
    const actions = i ? [] : grant.allowedActions.filter(a=>/^(review\.|approval\.|delegation\.|transcript\.)/.test(a))
    const proxy = row.proxy_asset_id && db.prepare(`SELECT 1 FROM media_assets WHERE ${scope} AND cut_version_id=?
      AND asset_id=? AND derived_from_asset_id=? AND asset_kind='proxy_720p' AND lifecycle_status='verified'`)
      .get(...args,row.proxy_asset_id,row.source_asset_id)
    if (proxy && card.archiveStatus!=='frozen_revoked' && row.status!=='revoked_frozen' &&
        (reviewMandate(db,actor,video,video,row,grant.domainRoles,Date.now())!==undefined ||
          grant.domainRoles.includes('editor') && row.editor_person_id===person && card.assignedEditorId===person))
      actions.push('playback.issue')
    if (!i && grant.allowedActions.includes('cut.upload') && row.editor_person_id===person &&
        row.status==='uploaded' && !row.source_asset_id && !row.proxy_asset_id &&
        evidence(ctx,'cut.reserve',cutVersionId)?.rawVersion===card.handoff?.rawVersion) {
      actions.push('upload.initiate')
      cut.sessions = db.prepare(`SELECT upload_session_id sessionId,status,expected_size_bytes expectedSizeBytes,
        expires_at expiresAt FROM upload_sessions WHERE ${scope} AND cut_version_id=? AND uploader_person_id=?
        AND employment_epoch=? AND grant_version=? AND authz_version=? AND status IN ('initiated','uploading','completing','completed')
        AND (expires_at>? OR status='completed') ORDER BY created_at DESC`).all(...args,person,actor.employmentEpoch,
          actor.grantVersion,actor.authzVersion,Date.now())
    }
    cut.notes = db.prepare(`SELECT note_id noteId,timecode_ms timecodeMs,severity,body,status,waiver_reason waiverReason,
      author_person_id authorPersonId,resolved_by_person_id resolvedByPersonId
      ${ctx.original?',created_at createdAt,updated_at updatedAt':''} FROM review_notes
      WHERE ${scope} AND cut_version_id=? ORDER BY timecode_ms`).all(...args)
    cut.delegations = []
    if (!i && row.status==='ready_for_review') {
      const now = Date.now()
      const delegates = db.prepare(`SELECT delegation_id delegationId,acting_reviewer_person_id personId,
        delegator_person_id delegatorId,employment_epoch employmentEpoch,grant_version grantVersion,
        authz_version authzVersion,expires_at expiresAt FROM acting_reviewer_delegations
        WHERE ${scope} AND cut_version_id=? AND revoked_at IS NULL AND created_at<=? AND expires_at>?`).all(...args,now,now)
      for (const d of delegates) {
        const deputy = {...d,tenantId:tenant}
        const roles = objectPolicy(db,deputy,{videoId:card.videoId}).domainRoles
        if (reviewMandate(db,deputy,video,video,row,roles,now)===d.delegationId)
          cut.delegations.push({delegationId:d.delegationId,actingReviewerId:d.personId,delegatorId:d.delegatorId,expiresAt:d.expiresAt})
      }
    }
    cut.approval = db.prepare(`SELECT approval_id approvalId,approval_version approvalVersion,decision,
      reviewer_person_id reviewerId,created_at createdAt FROM approvals WHERE ${scope} AND cut_version_id=?
      ORDER BY approval_version DESC LIMIT 1`).get(...args) ?? null
    if (ctx.enhanced) reviewExtras(ctx,card.videoId,cut)
    if (ctx.enhanced && cut.rawBindingStatus!=='current') {
      delete cut.sessions
      return {...cut,allowedActions:actions.filter(a=>a!=='transcript.upload' && a!=='upload.initiate')}
    }
    return {...cut,allowedActions:actions}
  })
}

function revisionView(ctx,id,row) {
  if (!row) return null
  const returnReason=['draft','superseded'].includes(row.reviewStatus) ?
    readReason(ctx,'manuscript.review',revisionKey(id,row.revisionNo),id) : null
  return {...row,reviewStatus:row.reviewStatus==='draft' && returnReason ? 'returned' : row.reviewStatus,returnReason}
}

function summary(ctx,card,grant,full) {
  const {db,tenant} = ctx
  const id = card.videoId
  if(ctx.original) card.creatorPersonId=db.prepare('SELECT creator_person_id FROM video_cards WHERE '+scope).get(tenant,id).creator_person_id
  const handoff = db.prepare(`SELECT handoff_id handoffId,raw_version rawVersion,status,accepted_at acceptedAt,
    created_at createdAt FROM shoot_handoffs WHERE ${scope} ORDER BY raw_version DESC LIMIT 1`).get(tenant,id) ?? null
  const versions = cuts(ctx,{...card,handoff},grant,full)
  const schedule=evidence(ctx,'schedule.write',id)
  if (ctx.enhanced) {
    card.production=productionHistory(ctx,id,full)
    if (card.parentVideoId && !objectPolicy(db,ctx.actor,{videoId:card.parentVideoId}).allowedActions.includes('video.read'))card.parentVideoId=null
    const creation=intake(db,tenant,id)
    card.manuscriptRequired=creation.manuscriptRequired
    card.shootAt=shootTime(creation,schedule)
    card.latestManuscript=revisionView(ctx,id,lastRevision(db,tenant,id))
    if (handoff) handoff.returnReason=handoff.status==='rejected' ? readReason(ctx,'handoff.reject',handoff.handoffId,id) : null
  }
  const {canViewFunds} = grant
  const allowedActions = ctx.enhanced && versions[0]?.rawBindingStatus!=='current' ?
    grant.allowedActions.filter(a=>a!=='transcript.upload') : grant.allowedActions
  return {...card,label:labels[card.destinationId],allowedActions,canViewFunds,handoff,
    due:schedule?.due ?? null,latestCut:versions[0] ?? null,...full && {cuts:versions},
    publishTasks:tasks(ctx,id,full),sync:syncState(ctx,id,full)}
}

export function workbenchScopes(ctx) {
  const {db,tenant,actor} = ctx
  const access = objectPolicy(db,actor,{scope:'center'})
  allowed(access.domainRoles.length)
  return accounts(ctx).flatMap(account=>{
    const {allowedActions} = objectPolicy(db,actor,{...account,scope:'project'})
    return allowedActions.length ? [{...account,allowedActions}] : []
  })
}

export function list(ctx,{destinationId}) {
  const {db,tenant,actor}=ctx
  const scopes=workbenchScopes(ctx)
  const rows = db.prepare(cards+` WHERE v.tenant_id=? AND (? IS NULL OR destination_id=?)
    ORDER BY business_date DESC,c.created_at DESC,v.video_id`).all(tenant,destinationId ?? null,destinationId ?? null)
  const videos = []
  for (const row of rows) {
    const grant = objectPolicy(db,actor,{videoId:row.videoId})
    if (grant.allowedActions.includes('video.read')) videos.push(summary(ctx,row,grant,false))
  }
  return {videos,scopes,allowedActions:[...new Set(scopes.flatMap(s=>s.allowedActions))]}
}

// A completed document is scoped to the inputs of one verified run. New
// daily reports or sales feedback do not increment the card's version.
function archiveCoverage(ctx,card,sales) {
  const {binding}=card.sync
  if (!binding?.completeVersion || binding.status!=='synced') return
  const row=ctx.db.prepare(`SELECT w.input_snapshot_json raw,w.input_sha256 hash
    FROM worker_jobs w JOIN media_audit_events a ON a.tenant_id=w.tenant_id AND a.person_id=w.person_id
      AND a.action='pipeline.complete' AND a.object_id=w.worker_job_id AND a.status='synced'
    WHERE w.tenant_id=? AND w.video_id=? AND w.video_version=? AND w.account_id=?
      AND w.project_id=? AND w.business_line=? AND w.action='dossier.sync' AND w.status='succeeded'
    ORDER BY a.rowid DESC LIMIT 1`).get(ctx.tenant,card.videoId,binding.completeVersion,card.accountId,card.projectId,card.businessLine)
  if(!row || sha256(row.raw)!==row.hash)return
  const snapshot=JSON.parse(row.raw)
  if(snapshot.tenantId!==ctx.tenant || snapshot.videoId!==card.videoId)return
  const films=card.performance.filter(p=>p.windowKind==='daily' && p.attributionLevel==='exact_video')
  const selected=normalizeSelection(snapshot)
  const matched=films.filter(p=>selected.snapshotIds.includes(p.snapshotId)).map(x=>x.snapshotId)
  const organic=organicReports(ctx,card.videoId)
  card.sync.coverage={
    reports:films.length,included:matched.length,sales:sales.length,
    includedSales:sales.filter(r=>selected.salesSummaryIds.includes(r.summaryId)).length,
    ...matched.length===1 && {snapshotId:matched[0]},
    ...matched.length>1 && {snapshotIds:matched},
    ...organic.length>0 && {organic:organic.length,includedOrganic:organic.filter(r=>selected.organicReportIds.includes(r.reportId)).length}
  }
}

export function detail(ctx,{videoId}) {
  const {db,actor,tenant} = ctx
  const key = [tenant,videoId]
  const card = found(db.prepare(cards+' WHERE v.tenant_id=? AND v.video_id=?').get(...key))
  const grant = permit(ctx,{videoId},'video.read')
  const data = summary(ctx,card,grant,true)
  const can = action=>grant.allowedActions.includes(action)
  data.manuscripts = db.prepare(`SELECT revision_no revisionNo,review_status reviewStatus,author_person_id authorPersonId,
    created_at createdAt FROM manuscript_revisions WHERE ${scope} ORDER BY revision_no DESC`).all(...key)
  if (ctx.enhanced) data.manuscripts=data.manuscripts.map(m=>revisionView(ctx,videoId,m))
  data.remakes = db.prepare(`SELECT remake_id remakeId,changed_variable changedVariable,hypothesis,status,child_video_id childVideoId
    FROM remake_requests WHERE tenant_id=? AND parent_video_id=? ORDER BY created_at DESC`).all(...key)
  if(ctx.enhanced)for (const r of data.remakes) {
    if(r.childVideoId && !card.production.relations.some(x=>x.kind==='child'&&x.videoId===r.childVideoId)) r.childVideoId=null
  }
  data.briefs = db.prepare(`SELECT export_id exportId,source_manuscript_rev sourceManuscriptRev,source_version sourceVersion,
    content_sha256 contentSha256,status,approved_at approvedAt,exported_at exportedAt
    FROM external_brief_exports WHERE ${scope} ORDER BY created_at DESC`).all(...key)
  for (const b of data.briefs) {
    if (can('brief.preview')) {
      const record = evidence(ctx,'brief.preview',b.exportId)
      if (record?.videoId===videoId) {
        const safe = buildExternalWritingBrief({videoId,skeleton:record.skeleton})
        if (sha256(JSON.stringify(safe))===b.contentSha256) b.preview = safe
      }
    }
    b.stale = b.status==='invalidated' || b.sourceVersion!==card.version || b.sourceManuscriptRev!==data.manuscripts[0]?.revisionNo
  }
  const proposed=ctx.enhanced && data.latestCut?.status==='ready_for_review' &&
    data.latestCut.rawBindingStatus==='current' && can('review.note')
  const available=can('publish.create') && (data.latestCut?.status==='approved'||proposed) ? accounts(ctx)
    .filter(a=>a.projectId===card.projectId && a.businessLine===card.businessLine &&
      !data.publishTasks.some(t=>t.accountId===a.accountId) &&
      objectPolicy(db,actor,{...a,scope:'newTask',videoId}).allowedActions.includes('publish.create')) : []
  data.publishAccounts=data.latestCut?.status==='approved'?available:[]
  if (proposed) data.reviewAccounts=available
  if (data.canViewFunds) {
    data.performance = performance(ctx,{videoId}).snapshots
    const sales = db.prepare(`SELECT summary_id summaryId,platform,account_id accountId,business_date businessDate,platform_adds platformAdds,
      net_new_leads netNewLeads,valid_consults validConsults,closed_deals closedDeals FROM sales_quality_summaries
      JOIN short_links USING(tenant_id,video_id,short_link_id) WHERE ${scope} ORDER BY business_date DESC`).all(...key)
      .filter(({accountId,platform})=>objectPolicy(db,actor,{videoId,accountId,
        ...accountId!==card.accountId && {platform}}).canViewFunds)
    if(ctx.enhanced) archiveCoverage(ctx,data,sales)
    data.sales=sales.map(({summaryId,...summary})=>summary)
  }
  return data
}

export function workbenchList(ctx,params) {
  const result=list({...ctx,enhanced:true},params)
  attachLabels(ctx,result.videos)
  return result
}

export function workbenchDetail(ctx,params) {
  const result=detail({...ctx,enhanced:true},params)
  attachLabels(ctx,[result])
  return result
}
