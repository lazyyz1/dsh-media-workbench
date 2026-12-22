// Schema 4 already stores the business receipts for video.create / schedule.write.
// Legacy cards have no manuscript gate. Staff never infer it from the presence of
// a manuscript, since on-site footage can also have a reference text.
export function intake(db,tenant,id) {
  const row=db.prepare("SELECT status FROM media_audit_events WHERE tenant_id=? AND action='video.create' AND object_id=? ORDER BY rowid DESC LIMIT 1")
    .get(tenant,id)
    ?? db.prepare(`SELECT e.status FROM remake_requests r JOIN media_audit_events e
      ON e.tenant_id=r.tenant_id AND e.action='remake.spawn' AND e.object_id=r.remake_id
      WHERE r.tenant_id=? AND r.child_video_id=? AND r.status='created' LIMIT 1`).get(tenant,id)
  const result=row && JSON.parse(row.status).result
  if (row && (result?.videoId!==id || result.manuscriptRequired!==undefined && typeof result.manuscriptRequired!=='boolean'))
    throw Error('Invalid video creation receipt')
  return {manuscriptRequired:result?.manuscriptRequired===true,shootAt:result?.shootAt ?? null}
}

export function lastRevision(db,tenant,id) {
  return db.prepare('SELECT revision_no revisionNo,review_status reviewStatus,author_person_id authorPersonId,'+
    'created_at createdAt FROM manuscript_revisions WHERE tenant_id=? AND video_id=? ORDER BY revision_no DESC LIMIT 1')
    .get(tenant,id) ?? null
}

export const revisionKey=(id,no)=>id+':'+no
export const shootTime=(creation,schedule)=>Object.hasOwn(schedule ?? {},'shootAt') ? schedule.shootAt : creation.shootAt

export function reservedRawVersion(db,tenant,videoId,cutVersionId) {
  const row=db.prepare("SELECT status FROM media_audit_events WHERE tenant_id=? AND action='cut.reserve' AND object_id=? ORDER BY rowid DESC LIMIT 1")
    .get(tenant,cutVersionId)
  const result=row && JSON.parse(row.status).result
  return result?.videoId===videoId && result.cutVersionId===cutVersionId && Number.isSafeInteger(result.rawVersion) ?
    result.rawVersion : null
}
