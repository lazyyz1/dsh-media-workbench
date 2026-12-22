import { checkAuthority } from '../auth/authorization.mjs'
import { allowed,bump,check,clean,conflict,ids,permit,principal,receipt,shape,version,video } from './workflow.mjs'
import { reviewableUpload } from './editing.mjs'
import { requireRole } from './videos.mjs'

const reviewRoles = ['acting_reviewer','ops','boss']
const crew = {shooters:['shooter'],editors:['editor'],reviewers:reviewRoles}

export function label(personId,displayName) {
  if (displayName && /^[\p{L}\p{M}\d ·_-]{1,48}$/u.test(displayName)) {
    try { return {personId,displayName:clean(displayName,48)} } catch { /* unsafe label: ID only */ }
  }
  return {personId}
}

// One bounded local query. Do not fan out online requests to every employee.
function options({db,tenant,person},scope,fields,cut=null) {
  const now = Date.now()
  const rows = db.prepare(`SELECT DISTINCT p.person_id personId,l.display_name displayName,r.role
    FROM media_principals p
    JOIN media_role_grants r USING(tenant_id,person_id,employment_epoch,grant_version,authz_version)
    JOIN media_account_grants a USING(tenant_id,person_id,employment_epoch,grant_version,authz_version,project_id,business_line)
    LEFT JOIN crew_display_labels l USING(tenant_id,person_id,employment_epoch)
    WHERE p.tenant_id=? AND r.project_id=? AND r.business_line=? AND a.account_id=?
      AND (r.video_id IS NULL OR r.video_id=?) AND p.employment_status='active'
      AND json_type(p.plugin_roles)='array' AND EXISTS(SELECT 1 FROM json_each(p.plugin_roles) WHERE value='member')
      AND r.revoked_at IS NULL AND a.revoked_at IS NULL
      AND (r.expires_at IS NULL OR r.expires_at>?) AND (a.expires_at IS NULL OR a.expires_at>?)
      AND r.role IN (SELECT value FROM json_each(?))
      AND (? IS NULL OR (p.person_id<>? AND NOT EXISTS(SELECT 1 FROM acting_reviewer_delegations d
        WHERE d.tenant_id=p.tenant_id AND d.cut_version_id=? AND d.acting_reviewer_person_id=p.person_id
          AND d.revoked_at IS NULL AND d.expires_at>?)))
    ORDER BY p.person_id,r.role LIMIT 1000`).all(tenant,scope.projectId,scope.businessLine,scope.accountId,
      scope.videoId ?? null,now,now,JSON.stringify(Object.values(fields).flat()),cut,person,cut,now)
  return Object.fromEntries(Object.entries(fields).map(([field,roles])=>{
    const people = new Map()
    for (const {personId,displayName,role} of rows) {
      if (roles.includes(role)) people.set(personId,label(personId,displayName))
      if (people.size===200) break
    }
    return [field,[...people.values()]]
  }))
}

export function crewOptions(ctx,p) {
  permit(ctx,{...p,scope:'project'},'video.create')
  return {...p,...options(ctx,p,crew)}
}
export function reviewerOptions(ctx,p) {
  const scope = permit(ctx,p,'cut.upload')
  reviewableUpload(ctx,p)
  return {...p,...options(ctx,scope,{reviewers:reviewRoles})}
}
export function delegateOptions(ctx,p) {
  const scope = permit(ctx,p,'delegation.write')
  return {...p,...options(ctx,scope,{delegates:['acting_reviewer']},p.cutVersionId)}
}

// Once footage or a cut exists the handoff history pins both participants.
// Reassign only a still unsubmitted card, with the same project checks used
// on creation. The SQLite write lock also covers the overlap check.
export function reassign(ctx,{videoId},body) {
  shape(body,['version','assignedShooterId','assignedEditorId'],['assignedReviewerId'])
  const {assignedShooterId:shooter,assignedEditorId:editor,assignedReviewerId:reviewer=null}=body
  ids(shooter,editor)
  check(shooter!==editor)
  const card=video(ctx,videoId,'crew.write')
  version(body.version,card.version)
  const scope={scope:'project',projectId:card.project_id,businessLine:card.business_line,accountId:card.account_id}
  permit(ctx,scope,'video.create')
  requireRole(ctx,scope,shooter,'shooter')
  requireRole(ctx,scope,editor,'editor')
  if(reviewer!==null)requireRole(ctx,scope,reviewer,...reviewRoles)
  if (card.edit_window_start_min!=null && editor!==card.assigned_editor_id) {
    conflict(!ctx.db.prepare(`SELECT 1 FROM video_cards WHERE tenant_id=? AND video_id<>? AND assigned_editor_id=?
      AND archive_status='active' AND scheduled_date=? AND edit_window_start_min<? AND edit_window_end_min>?`)
      .get(ctx.tenant,videoId,editor,card.scheduled_date,card.edit_window_end_min,card.edit_window_start_min),'EDITOR_CONFLICT')
  }
  conflict(ctx.db.prepare(`UPDATE video_cards SET assigned_shooter_id=?,assigned_editor_id=?,assigned_reviewer_id=?,
    updated_at=? WHERE tenant_id=? AND video_id=? AND archive_status='active'
      AND NOT EXISTS(SELECT 1 FROM shoot_handoffs WHERE tenant_id=? AND video_id=?)
      AND NOT EXISTS(SELECT 1 FROM cut_versions WHERE tenant_id=? AND video_id=?)`)
    .run(shooter,editor,reviewer,ctx.now,ctx.tenant,videoId,ctx.tenant,videoId,ctx.tenant,videoId).changes===1)
  return receipt(videoId,{videoId,assignedShooterId:shooter,assignedEditorId:editor,assignedReviewerId:reviewer,
    version:bump(ctx,videoId)})
}

// Only the selected subjects are checked online, before the write lock.
// The service then compares these exact epochs and versions and re-runs objectPolicy.
export async function checkSelections(ctx,{action,params},b) {
  let ids
  if (action==='video.create' || action==='remake.spawn' || action==='crew.write') {
    let scope = action==='crew.write' ? permit(ctx,params,action) : b
    if (action==='remake.spawn') {
      const row = ctx.db.prepare('SELECT parent_video_id FROM remake_requests WHERE tenant_id=? AND remake_id=?')
        .get(ctx.tenant,params.remakeId)
      scope = permit(ctx,{videoId:row?.parent_video_id},action)
    }
    const {projectId,businessLine,accountId} = scope
    permit(ctx,{scope:'project',projectId,businessLine,accountId},'video.create')
    ids = [b.assignedShooterId,b.assignedEditorId]
    if (b.assignedReviewerId!=null) ids.push(b.assignedReviewerId)
  } else if (action==='cut.upload' && b.stage==='fine_cut' || action==='delegation.write') {
    permit(ctx,params,action)
    ids = [action==='cut.upload' ? b.designatedReviewerId : b.actingReviewerId]
  } else return
  const people = [...new Set(ids)].map(id=>principal(ctx,id))
  await Promise.all(people.map(async actor=>{
    allowed(await checkAuthority(ctx.authorityClient,actor,'media.read'))
  }))
  return new Map(people.map(actor=>[actor.personId,actor]))
}
