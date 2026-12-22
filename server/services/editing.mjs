import { randomUUID } from 'node:crypto'
import { reviewMandate } from '../auth/object-policy.mjs'
import { requireRole } from './videos.mjs'
import { allowed,bump,check,clean,conflict,evidence,found,ids,integer,permit,receipt,shape,version,video } from './workflow.mjs'

export function latest(ctx,videoId) {
  return ctx.db.prepare('SELECT * FROM cut_versions WHERE tenant_id=? AND video_id=? ORDER BY cut_no DESC LIMIT 1')
    .get(ctx.tenant,videoId)
}
function current(ctx,{ videoId,cutVersionId }) {
  const cut = latest(ctx,videoId)
  conflict(cut?.cut_version_id===cutVersionId)
  return cut
}
function raw(ctx,id,no) {
  const handoff = ctx.db.prepare(`SELECT raw_version FROM shoot_handoffs WHERE tenant_id=? AND video_id=?
    AND status='accepted' AND accepted_by_editor_id=?`).get(ctx.tenant,id,ctx.person)
  conflict(handoff && handoff.raw_version===no,'STALE_HANDOFF')
}

export function reserve(ctx,{ videoId },b) {
  shape(b,['stage','rawVersion'])
  check(['rough_cut','fine_cut'].includes(b.stage))
  video(ctx,videoId,'cut.upload')
  raw(ctx,videoId,integer(b.rawVersion,1))
  const { db,tenant,now } = ctx
  const old = latest(ctx,videoId)
  const cutNo = (old?.cut_no ?? 0)+1,cutVersionId = randomUUID()
  if (old) {
    db.prepare(`UPDATE cut_versions SET status='superseded',updated_at=?,version=version+1
      WHERE tenant_id=? AND cut_version_id=?`).run(now,tenant,old.cut_version_id)
    db.prepare(`UPDATE acting_reviewer_delegations SET revoked_at=? WHERE tenant_id=?
      AND cut_version_id=? AND revoked_at IS NULL`).run(now,tenant,old.cut_version_id)
    db.prepare(`UPDATE publish_tasks SET status='cancelled',version=version+1,updated_at=?
      WHERE tenant_id=? AND video_id=? AND status='pending'`).run(now,tenant,videoId)
  }
  db.prepare(`INSERT INTO cut_versions(tenant_id,cut_version_id,video_id,cut_no,stage,editor_person_id,
    status,version,created_at,updated_at) VALUES(?,?,?,?,?,?,'uploaded',1,?,?)`)
    .run(tenant,cutVersionId,videoId,cutNo,b.stage,ctx.person,now,now)
  return receipt(cutVersionId,{ videoId,cutVersionId,cutNo,stage:b.stage,rawVersion:b.rawVersion,version:1,
    videoVersion:bump(ctx,videoId) })
}

function pair(ctx,cut,sourceId,proxyId) {
  const lookup = ctx.db.prepare(`SELECT * FROM media_assets WHERE tenant_id=? AND video_id=?
    AND cut_version_id=? AND asset_id=? AND asset_kind=? AND lifecycle_status='verified'`)
  const key = [ctx.tenant,cut.video_id,cut.cut_version_id]
  const source = lookup.get(...key,sourceId,'source_video')
  const proxy = lookup.get(...key,proxyId,'proxy_720p')
  conflict(source && proxy && proxy.derived_from_asset_id===source.asset_id && source.size_bytes>0
    && proxy.size_bytes>0,'ASSET_CONFLICT')
  return { sourceAssetId:sourceId,sourceSha256:source.sha256,proxyAssetId:proxyId,proxySha256:proxy.sha256 }
}

export function lockedPair(ctx,cut) {
  const assets = pair(ctx,cut,cut.source_asset_id,cut.proxy_asset_id)
  const original = evidence(ctx,'cut.upload',cut.cut_version_id)
  conflict(original && original.videoId===cut.video_id && original.stage===cut.stage &&
    original.designatedReviewerId===cut.designated_reviewer_id &&
    Object.keys(assets).every(k => assets[k]===original[k]),'ASSET_CONFLICT')
  return assets
}

export function reviewableUpload(ctx,p) {
  const cut = current(ctx,p)
  allowed(cut.editor_person_id===ctx.person)
  const reservation = evidence(ctx,'cut.reserve',p.cutVersionId)
  conflict(cut.status==='uploaded' && cut.stage==='fine_cut' && !cut.source_asset_id && !cut.proxy_asset_id &&
    reservation?.videoId===p.videoId && reservation.stage===cut.stage)
  raw(ctx,p.videoId,reservation.rawVersion)
  const assets = ctx.db.prepare(`SELECT s.asset_id source,p.asset_id proxy FROM media_assets s
    JOIN media_assets p USING(tenant_id,video_id,cut_version_id)
    WHERE s.tenant_id=? AND s.video_id=? AND s.cut_version_id=? AND s.asset_kind='source_video'
      AND p.asset_kind='proxy_720p' AND p.derived_from_asset_id=s.asset_id
      AND s.lifecycle_status='verified' AND p.lifecycle_status='verified'`).get(ctx.tenant,p.videoId,p.cutVersionId)
  conflict(assets,'ASSET_CONFLICT')
  pair(ctx,cut,assets.source,assets.proxy)
}

export function finalize(ctx,{ videoId },b) {
  shape(b,['stage','cutVersionId','version','sourceAssetId','proxyAssetId'],['designatedReviewerId'])
  const { cutVersionId,stage,designatedReviewerId:reviewer=null } = b
  ids(cutVersionId,b.sourceAssetId,b.proxyAssetId)
  video(ctx,videoId,'cut.upload')
  const cut = current(ctx,{ videoId,cutVersionId })
  allowed(cut.editor_person_id===ctx.person)
  version(b.version,cut.version)
  conflict(cut.status==='uploaded' && !cut.source_asset_id && !cut.proxy_asset_id && cut.stage===stage)
  const reservation = evidence(ctx,'cut.reserve',cutVersionId)
  conflict(reservation && reservation.stage===stage && reservation.videoId===videoId)
  raw(ctx,videoId,reservation.rawVersion)
  if (stage==='fine_cut') requireRole(ctx,videoId,reviewer,'acting_reviewer','ops','boss')
  else check(reviewer===null)
  const assets = pair(ctx,cut,b.sourceAssetId,b.proxyAssetId)
  const status = stage==='fine_cut' ? 'ready_for_review' : 'uploaded'
  ctx.db.prepare(`UPDATE cut_versions SET status=?,source_asset_id=?,proxy_asset_id=?,designated_reviewer_id=?,
    version=version+1,updated_at=? WHERE tenant_id=? AND cut_version_id=?`)
    .run(status,b.sourceAssetId,b.proxyAssetId,reviewer,ctx.now,ctx.tenant,cutVersionId)
  return receipt(cutVersionId,{ videoId,cutVersionId,stage,designatedReviewerId:reviewer,...assets,status,
    cutNo:cut.cut_no,version:cut.version+1,videoVersion:bump(ctx,videoId) })
}

// Evidence IDs cross the text privacy filter. Avoid accidental phone-shaped
// digit runs (including across UUID separators) without relaxing that filter.
export function transcriptIdForEvidence(next=randomUUID) {
  for (let attempt=0;attempt<8;attempt++) {
    const id = next()
    if (!/\d{10}/.test(id.replaceAll('-',''))) return id
  }
  throw new Error('TRANSCRIPT_ID_UNAVAILABLE')
}

export function uploadTranscript(ctx,p,b) {
  shape(b,['format','content','version'])
  permit(ctx,p,'transcript.upload')
  const cut = current(ctx,p)
  version(b.version,cut.version)
  const { db,tenant,now,transcript:t } = ctx
  const { videoId,cutVersionId } = p
  raw(ctx,videoId,evidence(ctx,'cut.reserve',cutVersionId)?.rawVersion)
  const transcriptId = transcriptIdForEvidence()
  db.prepare(`UPDATE transcript_assets SET is_active=0 WHERE tenant_id=? AND video_id=? AND cut_version_id=?
    AND is_active=1`).run(tenant,videoId,cutVersionId)
  db.prepare(`INSERT INTO transcript_assets(tenant_id,transcript_id,video_id,cut_version_id,source,format,
    uploader_person_id,content_text,segments_json,content_sha256,duration_ms,is_active,created_at)
    VALUES(?,?,?,?,'editor_upload',?,?,?,?,?,?,1,?)`)
    .run(tenant,transcriptId,videoId,cutVersionId,t.format,ctx.person,t.contentText,JSON.stringify(t.segments),
      t.contentSha256,t.durationMs,now)
  db.prepare('UPDATE cut_versions SET version=version+1,updated_at=? WHERE tenant_id=? AND cut_version_id=?')
    .run(now,tenant,cutVersionId)
  return receipt(transcriptId,{ transcriptId,source:'editor_upload',asrSkipped:true,format:t.format,
    contentSha256:t.contentSha256,durationMs:t.durationMs,version:cut.version+1,videoVersion:bump(ctx,videoId) })
}

export function transcript(ctx,{ videoId,cutVersionId }) {
  video(ctx,videoId)
  const row = found(ctx.db.prepare(`SELECT t.transcript_id transcriptId,t.source,t.format,t.duration_ms durationMs,
    t.content_sha256 contentSha256,t.created_at createdAt,t.uploader_person_id uploaderPersonId,c.version
    FROM transcript_assets t JOIN cut_versions c USING(tenant_id,video_id,cut_version_id)
    WHERE t.tenant_id=? AND t.video_id=? AND t.cut_version_id=? AND t.is_active=1`).get(ctx.tenant,videoId,cutVersionId))
  return { videoId,cutVersionId,...row,asrSkipped:row.source==='editor_upload' }
}

export function note(ctx,p,b) {
  shape(b,['severity','timecodeMs','body'])
  permit(ctx,p,'review.note')
  const cut = current(ctx,p)
  const { db,tenant,now } = ctx
  const time = integer(b.timecodeMs)
  const duration = db.prepare('SELECT duration_ms FROM media_assets WHERE tenant_id=? AND asset_id=?')
    .get(tenant,cut.source_asset_id)?.duration_ms
  check((duration==null || time<=duration) && ['must_fix','suggestion','note'].includes(b.severity))
  const noteId = randomUUID()
  db.prepare(`INSERT INTO review_notes(tenant_id,note_id,video_id,cut_version_id,author_person_id,
    timecode_ms,severity,body,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,'open',?,?)`)
    .run(tenant,noteId,p.videoId,p.cutVersionId,ctx.person,time,b.severity,clean(b.body,2000),now,now)
  return receipt(noteId,{ noteId,status:'open' })
}
export function resolveNote(ctx,{ noteId,...p },b) {
  shape(b,['status'],['waiverReason'])
  permit(ctx,p,'review.note')
  check(b.status==='waived' || b.status==='resolved' && b.waiverReason===undefined)
  const reason = b.status==='waived' ? clean(b.waiverReason) : null
  conflict(ctx.db.prepare(`UPDATE review_notes SET status=?,waiver_reason=?,resolved_by_person_id=?,updated_at=?
    WHERE tenant_id=? AND video_id=? AND cut_version_id=? AND note_id=? AND status='open'`)
    .run(b.status,reason,ctx.person,ctx.now,ctx.tenant,p.videoId,p.cutVersionId,noteId).changes===1)
  return receipt(noteId,{ noteId,status:b.status })
}

export function delegate(ctx,p,b) {
  shape(b,['actingReviewerId','expiresAt'])
  permit(ctx,p,'delegation.write')
  const { db,tenant,now } = ctx
  check(integer(b.expiresAt)>now && b.expiresAt<=now+7*86400000 && b.actingReviewerId!==ctx.person)
  const actor = requireRole(ctx,p.videoId,b.actingReviewerId,'acting_reviewer')
  conflict(!db.prepare(`SELECT 1 FROM acting_reviewer_delegations WHERE tenant_id=? AND cut_version_id=?
    AND acting_reviewer_person_id=? AND revoked_at IS NULL AND expires_at>?`)
    .get(tenant,p.cutVersionId,actor.personId,now),'ALREADY_DELEGATED')
  const delegationId = randomUUID()
  db.prepare(`INSERT INTO acting_reviewer_delegations(tenant_id,delegation_id,video_id,cut_version_id,
    delegator_person_id,acting_reviewer_person_id,employment_epoch,grant_version,authz_version,expires_at,
    created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)`).run(tenant,delegationId,p.videoId,p.cutVersionId,ctx.person,
      actor.personId,actor.employmentEpoch,actor.grantVersion,actor.authzVersion,b.expiresAt,now)
  return receipt(delegationId,{ delegationId,expiresAt:b.expiresAt })
}
export function undelegate(ctx,{ delegationId,...p },b) {
  shape(b,[])
  permit(ctx,p,'delegation.write')
  conflict(ctx.db.prepare(`UPDATE acting_reviewer_delegations SET revoked_at=? WHERE tenant_id=? AND video_id=?
    AND cut_version_id=? AND delegation_id=? AND revoked_at IS NULL`)
    .run(ctx.now,ctx.tenant,p.videoId,p.cutVersionId,delegationId).changes===1)
  return receipt(delegationId,{ delegationId,revokedAt:ctx.now })
}

export function lastDecision(ctx,cut) {
  return ctx.db.prepare(`SELECT * FROM approvals WHERE tenant_id=? AND video_id=? AND cut_version_id=?
    ORDER BY approval_version DESC LIMIT 1`).get(ctx.tenant,cut.video_id,cut.cut_version_id)
}

// The caller holds BEGIN IMMEDIATE. State and both asset fingerprints are read
// again here after the online authority check. No mutable client snapshot is used.
function decision(ctx,p,b,revoke) {
  shape(b,['version'])
  const { db,tenant,now,actor } = ctx
  const { videoId,cutVersionId } = p
  const card = video(ctx,videoId)
  const cut = current(ctx,p)
  version(b.version,cut.version)
  conflict(cut.stage==='fine_cut' && cut.status===(revoke ? 'approved' : 'ready_for_review'),'CUT_NOT_REVIEWABLE')
  const prior = lastDecision(ctx,cut)
  let delegation = null
  if (revoke) {
    permit(ctx,p,'approval.revoke')
    conflict(prior?.decision==='approved')
  } else {
    const grant = permit(ctx,p,'review.note')
    conflict(!db.prepare(`SELECT 1 FROM review_notes WHERE tenant_id=? AND video_id=? AND cut_version_id=?
      AND severity='must_fix' AND status='open'`).get(tenant,videoId,cutVersionId),'OPEN_MUST_FIX')
    permit(ctx,p,'review.approve')
    delegation = reviewMandate(db,actor,card,card,cut,grant.domainRoles,Date.now())
    allowed(delegation!==undefined)
  }
  // Revocation must remain possible even if the media are no longer available.
  const assets = revoke ? { sourceAssetId:prior.source_asset_id,sourceSha256:prior.source_sha256,
    proxyAssetId:prior.proxy_asset_id,proxySha256:prior.proxy_sha256 } : lockedPair(ctx,cut)
  const approvalId = randomUUID(),approvalVersion = (prior?.approval_version ?? 0)+1
  const decision = revoke ? 'revoked' : 'approved'
  db.prepare(`INSERT INTO approvals(tenant_id,approval_id,video_id,cut_version_id,source_asset_id,source_sha256,
    proxy_asset_id,proxy_sha256,reviewer_person_id,acting_delegation_id,review_authz_version,approval_version,
    decision,idempotency_key,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run(tenant,approvalId,videoId,cutVersionId,assets.sourceAssetId,assets.sourceSha256,assets.proxyAssetId,
      assets.proxySha256,actor.personId,delegation,actor.authzVersion,approvalVersion,decision,ctx.key,now)
  conflict(db.prepare(`UPDATE cut_versions SET status=?,version=version+1,updated_at=?
    WHERE tenant_id=? AND cut_version_id=? AND version=?`)
    .run(revoke ? 'revoked_frozen' : 'approved',now,tenant,cutVersionId,b.version).changes===1)
  if (revoke) {
    db.prepare("UPDATE video_cards SET archive_status='frozen_revoked',updated_at=? WHERE tenant_id=? AND video_id=?")
      .run(now,tenant,videoId)
    db.prepare(`UPDATE publish_tasks SET status='frozen_revoked',version=version+1,updated_at=?
      WHERE tenant_id=? AND video_id=? AND status='pending'`).run(now,tenant,videoId)
  }
  return receipt(approvalId,{ approvalId,approvalVersion,decision,version:cut.version+1,videoVersion:bump(ctx,videoId) })
}
export const approve = (ctx,p,b) => decision(ctx,p,b,false)
export const revoke = (ctx,p,b) => decision(ctx,p,b,true)
