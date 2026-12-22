import {objectPolicy} from '../auth/object-policy.mjs'
import {evidence} from './workflow.mjs'
import {reservedRawVersion} from './production-state.mjs'

// Never reconstruct a creative relationship from a matching title or a name.
// Only a persisted two-way remake relationship may cross the card boundary.
function relations({db,tenant,actor},id) {
  const records=db.prepare(`SELECT c.video_id videoId,c.topic_title topicTitle,r.changed_variable changedVariable,
    CASE WHEN r.parent_video_id=? THEN 'child' ELSE 'parent' END kind
    FROM remake_requests r JOIN video_cards child ON child.tenant_id=r.tenant_id
      AND child.video_id=r.child_video_id AND child.parent_video_id=r.parent_video_id
    JOIN video_cards c ON c.tenant_id=r.tenant_id
      AND c.video_id=CASE WHEN r.parent_video_id=? THEN r.child_video_id ELSE r.parent_video_id END
    WHERE r.tenant_id=? AND r.status='created' AND (r.parent_video_id=? OR r.child_video_id=?)
    ORDER BY r.created_at,c.video_id`).all(id,id,tenant,id,id)
  return records.filter(row=>objectPolicy(db,actor,{videoId:row.videoId}).allowedActions.includes('video.read'))
}

export function sourceInfo(ctx,id) {
  const creation=evidence(ctx,'video.create',id)
  if (creation?.videoId!==id) return {existingFootage:false,shootSession:null}
  return {existingFootage:creation.existingFootage===true,shootSession:creation.shootSession ?? null}
}

// Input has already passed video.read. Only version metadata is projected,
// never handoff data, draft bodies, financial values or a raw audit document.
export function productionHistory(ctx,id,full) {
  const {db,tenant}=ctx,key=[tenant,id]
  const {createdAt,archive}=db.prepare('SELECT created_at createdAt,archive_status archive FROM video_cards WHERE tenant_id=? AND video_id=?').get(...key)
  const cuts=db.prepare(`SELECT cut_version_id cutVersionId,cut_no cutNo,stage,created_at reservedAt,status FROM cut_versions
    WHERE tenant_id=? AND video_id=? ORDER BY cut_no DESC`).all(...key)
  const decisions=db.prepare(`SELECT cut_version_id cutVersionId,decision,created_at createdAt FROM approvals
    WHERE tenant_id=? AND video_id=? ORDER BY approval_version,created_at`).all(...key)
  const latest=cuts[0]
  let finishedAt=null
  if (archive!=='frozen_revoked' && latest?.status==='approved') {
    const approval=decisions.findLast(d=>d.cutVersionId===latest.cutVersionId)
    const raw=reservedRawVersion(db,tenant,id,latest.cutVersionId)
    const accepted=db.prepare(`SELECT raw_version rawVersion,status FROM shoot_handoffs
      WHERE tenant_id=? AND video_id=? ORDER BY raw_version DESC LIMIT 1`).get(...key)
    if(approval?.decision==='approved' && accepted?.status==='accepted' && raw===accepted.rawVersion &&
      createdAt>0 && approval.createdAt>=createdAt) finishedAt=approval.createdAt
  }
  const result={...sourceInfo(ctx,id),createdAt,finishedAt,elapsedMs:finishedAt==null?null:finishedAt-createdAt,
    reviewCount:decisions.filter(d=>d.decision!=='revoked').length,
    returnCount:decisions.filter(d=>d.decision==='rejected').length}
  if(full) {
    const submitted=db.prepare(`SELECT object_id id,created_at at FROM media_audit_events WHERE tenant_id=?
      AND action='cut.upload' AND json_valid(status) AND json_extract(status,'$.result.videoId')=?
      AND json_extract(status,'$.result.cutVersionId')=object_id`).all(...key)
    const times=new Map(submitted.map(s=>[s.id,s.at]))
    result.timeline=cuts.map(c=>({...c,submittedAt:times.get(c.cutVersionId)??null,
      decisions:decisions.filter(d=>d.cutVersionId===c.cutVersionId).map(({decision,createdAt})=>({decision,createdAt}))}))
    result.relations=relations(ctx,id)
  }
  return result
}
