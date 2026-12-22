import { randomUUID } from 'node:crypto'
import { buildExternalWritingBrief } from '../../shared/contracts/dossier-v2.mjs'
import { sha256 } from '../../shared/contracts/office-identity-v1.mjs'
import { addRevision,createCard } from './videos.mjs'
import { check,clean,conflict,evidence,found,halted,parse,receipt,shape,version,video } from './workflow.mjs'

export function submit(ctx,{ videoId },b) {
  shape(b,['version','changedVariable','hypothesis'])
  const card = video(ctx,videoId,'remake.submit')
  version(b.version,card.version)
  const variable = clean(b.changedVariable,48).normalize('NFKC')
  check(/^[\p{L}][\p{L}\p{N}_ -]*$/u.test(variable) && !/[\r\n]|和|及|与|还有|同时|以及|或者|\b(?:and|or|plus)\b/i.test(b.changedVariable),
    'SINGLE_VARIABLE_REQUIRED')
  const hypothesis = clean(b.hypothesis,1000)
  const remakeId = randomUUID()
  ctx.db.prepare(`INSERT INTO remake_requests(tenant_id,remake_id,parent_video_id,changed_variable,hypothesis,
    status,created_at,updated_at) VALUES(?,?,?,?,?,'submitted',?,?)`)
    .run(ctx.tenant,remakeId,videoId,variable,hypothesis,ctx.now,ctx.now)
  return receipt(remakeId,{ remakeId,parentVideoId:videoId,version:card.version,status:'submitted',
    requestSha256:sha256(JSON.stringify([variable,hypothesis])) })
}

function request(ctx,remakeId,expected,action,status) {
  const row = found(ctx.db.prepare('SELECT * FROM remake_requests WHERE tenant_id=? AND remake_id=?')
    .get(ctx.tenant,remakeId))
  const card = video(ctx,row.parent_video_id,action)
  version(expected,card.version)
  const original = evidence(ctx,'remake.submit',remakeId)
  conflict(row.status===status && original?.version===expected && original.parentVideoId===card.video_id
    && original.requestSha256===sha256(JSON.stringify([row.changed_variable,row.hypothesis])),'REMAKE_CONFLICT')
  return { row,card }
}
export function approveRemake(ctx,{ remakeId },b) {
  shape(b,['version'])
  request(ctx,remakeId,b.version,'remake.approve','submitted')
  ctx.db.prepare("UPDATE remake_requests SET status='approved',updated_at=? WHERE tenant_id=? AND remake_id=?")
    .run(ctx.now,ctx.tenant,remakeId)
  return receipt(remakeId,{ remakeId,status:'approved' })
}
export function spawn(ctx,{ remakeId },b) {
  shape(b,['version','contentMarkdown','businessDate','topicTitle','assignedShooterId','assignedEditorId'],
    ['assignedReviewerId','publishPolicyMode'])
  const { row,card } = request(ctx,remakeId,b.version,'remake.spawn','approved')
  conflict(evidence(ctx,'remake.approve',remakeId)?.status==='approved','REMAKE_CONFLICT')
  const videoId = createCard(ctx,{ projectId:card.project_id,businessLine:card.business_line,accountId:card.account_id,
    destinationId:card.destination_id,businessDate:b.businessDate,topicTitle:b.topicTitle,
    assignedShooterId:b.assignedShooterId,assignedEditorId:b.assignedEditorId,assignedReviewerId:b.assignedReviewerId,
    publishPolicyMode:b.publishPolicyMode ?? card.publish_policy_mode },row)
  conflict(ctx.db.prepare(`UPDATE remake_requests SET child_video_id=?,status='created',updated_at=?
    WHERE tenant_id=? AND remake_id=? AND status='approved' AND child_video_id IS NULL`)
    .run(videoId,ctx.now,ctx.tenant,remakeId).changes===1)
  const revision = addRevision(ctx,videoId,ctx.manuscript,remakeId)
  return receipt(remakeId,{ videoId,remakeId,version:1,manuscriptRequired:true,...revision })
}

function latestManuscript(ctx,id) {
  return ctx.db.prepare(`SELECT revision_no,content_markdown,content_sha256 FROM manuscript_revisions
    WHERE tenant_id=? AND video_id=? ORDER BY revision_no DESC LIMIT 1`).get(ctx.tenant,id)
}
function build(videoId,skeleton) {
  const payload = parse(() => buildExternalWritingBrief({ videoId,skeleton }),'INVALID_BRIEF')
  check(payload.skeleton.length>0 && skeleton.length===payload.skeleton.length,'INVALID_BRIEF')
  return payload
}
export function preview(ctx,{ videoId },b) {
  shape(b,['version','skeleton'])
  const card = video(ctx,videoId,'brief.preview')
  version(b.version,card.version)
  const manuscript = latestManuscript(ctx,videoId)
  conflict(manuscript && sha256(manuscript.content_markdown)===manuscript.content_sha256,'MANUSCRIPT_REQUIRED')
  const payload = build(videoId,b.skeleton)
  const json = JSON.stringify(payload),contentSha256 = sha256(json),exportId = randomUUID()
  ctx.db.prepare(`INSERT INTO external_brief_exports(tenant_id,export_id,video_id,source_manuscript_rev,
    source_version,content_sha256,payload_json,status,created_at) VALUES(?,?,?,?,?,?,?,'previewed',?)`)
    .run(ctx.tenant,exportId,videoId,manuscript.revision_no,card.version,contentSha256,json,ctx.now)
  return receipt(exportId,{ exportId,videoId,sourceVersion:card.version,sourceManuscriptRev:manuscript.revision_no,
    manuscriptSha256:manuscript.content_sha256,contentSha256,skeleton:b.skeleton,status:'previewed' },{ payload })
}
function transition(ctx,{ exportId },b,exporting) {
  shape(b,['contentSha256'])
  check(typeof b.contentSha256==='string' && /^[0-9a-f]{64}$/.test(b.contentSha256))
  const { db,tenant,now } = ctx
  const row = found(db.prepare('SELECT * FROM external_brief_exports WHERE tenant_id=? AND export_id=?')
    .get(tenant,exportId))
  const card = video(ctx,row.video_id,exporting ? 'brief.export' : 'brief.approve')
  conflict(row.status===(exporting ? 'approved' : 'previewed'),'BRIEF_STATE')
  const latest = latestManuscript(ctx,row.video_id)
  const preview = evidence(ctx,'brief.preview',exportId)
  const approval = exporting && evidence(ctx,'brief.approve',exportId)
  const payload = preview && build(preview.videoId,preview.skeleton)
  const fresh = preview && preview.videoId===card.video_id && preview.sourceVersion===row.source_version
    && card.version===row.source_version && preview.sourceManuscriptRev===row.source_manuscript_rev
    && latest?.revision_no===row.source_manuscript_rev && latest.content_sha256===preview.manuscriptSha256
    && sha256(latest.content_markdown)===preview.manuscriptSha256 && preview.contentSha256===row.content_sha256
    && sha256(row.payload_json)===row.content_sha256 && JSON.stringify(payload)===row.payload_json
    && (!exporting || approval?.contentSha256===row.content_sha256 && approval.exportId===exportId)
  if (!fresh) {
    db.prepare("UPDATE external_brief_exports SET status='invalidated' WHERE tenant_id=? AND export_id=?")
      .run(tenant,exportId)
    return halted(exportId,'BRIEF_STALE')
  }
  conflict(row.content_sha256===b.contentSha256,'BRIEF_DIGEST_MISMATCH')
  if (exporting) {
    db.prepare("UPDATE external_brief_exports SET status='exported',exported_at=? WHERE tenant_id=? AND export_id=?")
      .run(now,tenant,exportId)
  } else {
    db.prepare(`UPDATE external_brief_exports SET status='approved',approved_at=?,approved_by_person_id=?
      WHERE tenant_id=? AND export_id=?`).run(now,ctx.person,tenant,exportId)
  }
  return receipt(exportId,{ exportId,contentSha256:row.content_sha256,status:exporting ? 'exported' : 'approved' },
    exporting ? { payload } : undefined)
}
export const approveBrief = (ctx,p,b) => transition(ctx,p,b,false)
export const exportBrief = (ctx,p,b) => transition(ctx,p,b,true)
