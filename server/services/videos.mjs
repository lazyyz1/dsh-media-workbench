import { randomUUID } from 'node:crypto'
import { sha256 } from '../../shared/contracts/office-identity-v1.mjs'
import { assignCrew,scheduleEdit } from '../../shared/domain/schedule.mjs'
import { normalizeText,readManuscripts } from '../../shared/parsers/manuscript.mjs'
import { parseHandoffLink } from '../../shared/parsers/cloud-links.mjs'
import { objectPolicy } from '../auth/object-policy.mjs'
import { deny } from '../auth/office-verifier.mjs'
import { createCredentialVault } from '../security/credential-vault.mjs'
import { intake,lastRevision,revisionKey,shootTime } from './production-state.mjs'
import { returnReason } from './return-reason.mjs'
import { sourceInfo } from './production-history.mjs'
import { allowed,bump,check,clean,conflict,date,evidence,found,ids,integer,parse,permit,principal,receipt,shape,version,video } from './workflow.mjs'

const destinations = new Map([['duanzong_b','DZ'],['duanzong_c','TG'],['shanshi_b','SS']])
function policy(mode) {
  check(['editor_publish','ops_publish','mixed'].includes(mode))
  return mode
}

function issueNumber(ctx,prefix,day) {
  const { db,tenant } = ctx
  const code = day.slice(2).replaceAll('-','')
  const key = [tenant,prefix,code]
  // The v3 sequence trigger rejects a non-advancing INSERT even on UPSERT.
  const old = db.prepare(`SELECT last_sequence FROM video_number_sequences
    WHERE tenant_id=? AND ip_prefix=? AND date_code=?`).get(...key)
  let seq = old?.last_sequence ?? 0
  let id
  do {
    conflict(++seq<=999999,'SEQUENCE_EXHAUSTED')
    id = `${ctx.videoPrefix}${prefix}-${code}-${String(seq).padStart(2,'0')}`
  } while (db.prepare(`SELECT 1 FROM videos WHERE tenant_id=? AND video_id=?
    UNION ALL SELECT 1 FROM protected_feishu_resources WHERE resource_type='video_code' AND resource_id=?`).get(tenant,id,id))
  if (old) db.prepare(`UPDATE video_number_sequences SET last_sequence=?
    WHERE tenant_id=? AND ip_prefix=? AND date_code=?`).run(seq,...key)
  else db.prepare('INSERT INTO video_number_sequences VALUES(?,?,?,?)').run(...key,seq)
  return id
}

export function requireRole(ctx,id,person,...roles) {
  const actor = principal(ctx,person)
  const verified = ctx.selections?.get(person)
  allowed(verified && Object.keys(actor).every(k=>actor[k]===verified[k]))
  const policy = objectPolicy(ctx.db,actor,typeof id==='string' ? {videoId:id} : id)
  allowed(policy.domainRoles.some(r => roles.includes(r)))
  return actor
}

export function createCard(ctx,b,parent=null) {
  shape(b,['projectId','businessLine','accountId','destinationId','businessDate','topicTitle',
    'assignedShooterId','assignedEditorId'],['assignedReviewerId','publishPolicyMode'])
  const { projectId,businessLine,accountId,assignedShooterId:shooter,assignedEditorId:editor,
    assignedReviewerId:reviewer=null,destinationId } = b
  ids(projectId,businessLine,accountId,shooter,editor)
  check(shooter!==editor && destinations.has(destinationId))
  const title = clean(b.topicTitle,200)
  const mode = policy(b.publishPolicyMode===undefined ? 'mixed' : b.publishPolicyMode)
  const day = date(b.businessDate)
  const { db,tenant,person,now } = ctx
  permit(ctx,{ scope:'project',projectId,businessLine,accountId },'video.create')
  const id = issueNumber(ctx,destinations.get(destinationId),day)
  db.prepare(`INSERT INTO videos(tenant_id,video_id,project_id,business_line,account_id) VALUES(?,?,?,?,?)`)
    .run(tenant,id,projectId,businessLine,accountId)
  const project = { scope:'project',projectId,businessLine,accountId }
  requireRole(ctx,project,shooter,'shooter')
  requireRole(ctx,project,editor,'editor')
  if (reviewer!==null) requireRole(ctx,project,reviewer,'acting_reviewer','ops','boss')
  assignCrew({ id },{ id:shooter,role:'shooter' },{ id:editor,role:'editor' })
  db.prepare(`INSERT INTO video_cards(tenant_id,video_id,destination_id,topic_title,business_date,creator_person_id,
    assigned_shooter_id,assigned_editor_id,assigned_reviewer_id,parent_video_id,remake_variable,
    publish_policy_mode,archive_status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,'active',?,?)`)
    .run(tenant,id,destinationId,title,day,person,shooter,editor,reviewer,parent?.parent_video_id ?? null,
      parent?.changed_variable ?? null,mode,now,now)
  return id
}

export function createVideo(ctx,params,b) {
  const {manuscriptRequired,shootAt,contentMarkdown,existingFootage,shootSession,...data}=b
  check(manuscriptRequired===undefined || typeof manuscriptRequired==='boolean')
  check(existingFootage===undefined || existingFootage===true && manuscriptRequired===false)
  if (shootSession!==undefined) check(clean(shootSession,36)===shootSession && /^[\p{L}\d _-]+$/u.test(shootSession) &&
    !/预算|花费|消耗金额|投流金额|[0-9一二三四五六七八九十百千万两]+(?:元|块|豆)/.test(shootSession.normalize('NFKC').replace(/\s/gu,'')))
  check(contentMarkdown===undefined || manuscriptRequired===true && ctx.manuscript)
  if (shootAt!==undefined && shootAt!==null) wallTime(shootAt)
  const videoId = createCard(ctx,data)
  const revision=ctx.manuscript ? addRevision(ctx,videoId,ctx.manuscript) : null
  return receipt(videoId,{ videoId,version:1,...manuscriptRequired!==undefined && {manuscriptRequired},
    ...existingFootage && {existingFootage},...shootSession && {shootSession},
    ...shootAt!==undefined && {shootAt},...revision && {revisionNo:revision.revisionNo,contentSha256:revision.contentSha256} })
}
export function changePolicy(ctx,{ videoId },b) {
  shape(b,['version','publishPolicyMode'])
  const card = video(ctx,videoId,'policy.write')
  version(b.version,card.version)
  const mode = policy(b.publishPolicyMode)
  ctx.db.prepare('UPDATE video_cards SET publish_policy_mode=?,updated_at=? WHERE tenant_id=? AND video_id=?')
    .run(mode,ctx.now,ctx.tenant,videoId)
  return receipt(videoId,{ version:bump(ctx,videoId),publishPolicyMode:mode })
}

const wallMinute = (day,n) => day+'T'+String(Math.floor(n/60)).padStart(2,'0')+':'+String(n%60).padStart(2,'0')
function wallTime(value) {
  check(typeof value==='string' && /^20\d\d-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d$/.test(value))
  date(value.slice(0,10))
}
export function readSchedule(ctx,{ videoId }) {
  const card = video(ctx,videoId)
  return { version:card.version,scheduledDate:card.scheduled_date,editWindowStartMin:card.edit_window_start_min,
    editWindowEndMin:card.edit_window_end_min,due:evidence(ctx,'schedule.write',videoId)?.due ?? null }
}
export function schedule(ctx,{ videoId },b) {
  shape(b,['version','scheduledDate','editWindowStartMin','editWindowEndMin','due'],['shootAt'])
  const card = video(ctx,videoId,'schedule.write')
  version(b.version,card.version)
  const { scheduledDate:day,editWindowStartMin:start,editWindowEndMin:end,due } = b
  const prior=evidence(ctx,'schedule.write',videoId)
  const shootAt=b.shootAt===undefined ? shootTime(intake(ctx.db,ctx.tenant,videoId),prior) : b.shootAt
  const trackShoot=shootAt!==null || b.shootAt===null || Object.hasOwn(prior ?? {},'shootAt')
  if (shootAt!==null) wallTime(shootAt)
  if (day!==null) date(day)
  if (due!==null) {
    wallTime(due)
    check((!day || due.slice(0,10)>=day) && (!shootAt || due>=shootAt))
  }
  if (shootAt && day) check(day>=shootAt.slice(0,10))
  if (start!==null || end!==null) {
    check(day && integer(start)<integer(end) && end<=1440)
    const editorId = card.assigned_editor_id
    const cards = ctx.db.prepare(`SELECT * FROM video_cards WHERE tenant_id=? AND assigned_editor_id=?
      AND scheduled_date=? AND archive_status='active' AND edit_window_start_min IS NOT NULL`)
      .all(ctx.tenant,editorId,day).map(r => ({ id:r.video_id,editorId,stage:'edit',
        editSlot:wallMinute(day,r.edit_window_start_min),minutes:r.edit_window_end_min-r.edit_window_start_min }))
    const role = objectPolicy(ctx.db,ctx.actor,{ videoId }).domainRoles.find(r => ['ops','boss'].includes(r))
    try {
      scheduleEdit(cards,{ id:videoId,editorId,stage:'edit',slot:shootAt },{ id:ctx.person,role },wallMinute(day,start),due,end-start)
    } catch (error) {
      if (error.message==='Editor conflict') deny(409,'EDITOR_CONFLICT')
      deny(400,'INVALID_INTERVAL')
    }
  }
  ctx.db.prepare(`UPDATE video_cards SET scheduled_date=?,edit_window_start_min=?,edit_window_end_min=?,
    updated_at=? WHERE tenant_id=? AND video_id=?`).run(day,start,end,ctx.now,ctx.tenant,videoId)
  return receipt(videoId,{ scheduledDate:day,editWindowStartMin:start,editWindowEndMin:end,due,
    ...trackShoot && {shootAt},version:bump(ctx,videoId) })
}

export function parseManuscript(input) {
  const text = clean(parse(() => normalizeText(input)),64000)
  check(text.split('\n').length<=2000 && text.split('\n').every(line => line.length<=4096))
  check(parse(() => readManuscripts(text)).length===1,'INVALID_MANUSCRIPT')
  return { text,hash:sha256(text) }
}

export function addRevision(ctx,id,content,source=null) {
  const { db,tenant } = ctx
  if (source!==null) {
    ids(source)
    check(db.prepare(`SELECT 1 FROM remake_requests WHERE tenant_id=? AND child_video_id=?
      AND remake_id=? AND status='created'`).get(tenant,id,source))
  }
  const no = db.prepare(`SELECT coalesce(max(revision_no),0)+1 n FROM manuscript_revisions
    WHERE tenant_id=? AND video_id=?`).get(tenant,id).n
  db.prepare(`UPDATE manuscript_revisions SET review_status='superseded' WHERE tenant_id=? AND video_id=?
    AND review_status<>'superseded'`).run(tenant,id)
  db.prepare(`INSERT INTO manuscript_revisions(tenant_id,video_id,revision_no,content_markdown,content_sha256,
    author_person_id,review_status,source_remake_id,created_at) VALUES(?,?,?,?,?,?,'submitted',?,?)`)
    .run(tenant,id,no,content.text,content.hash,ctx.person,source,ctx.now)
  return { revisionNo:no,contentSha256:content.hash }
}

export function manuscript(ctx,{ videoId },b) {
  shape(b,['version','contentMarkdown'],['sourceRemakeId'])
  version(b.version,video(ctx,videoId,'manuscript.write').version)
  const revision = addRevision(ctx,videoId,ctx.manuscript,b.sourceRemakeId)
  return receipt(videoId,{ ...revision,version:bump(ctx,videoId) })
}

export function reviewManuscript(ctx,{videoId,revisionNo},b) {
  shape(b,['version','decision'],['reason'])
  check(/^[1-9]\d*$/.test(revisionNo))
  const n=integer(Number(revisionNo),1)
  const approved=b.decision==='approved'
  check(approved ? !Object.hasOwn(b,'reason') : b.decision==='returned')
  const {db,tenant}=ctx
  version(b.version,video(ctx,videoId).version)
  const latest=lastRevision(db,tenant,videoId)
  conflict(latest?.revisionNo===n && latest.reviewStatus==='submitted','MANUSCRIPT_CONFLICT')
  permit(ctx,{videoId},'manuscript.review')
  const reason=approved ? null : returnReason(b.reason)
  const row=db.prepare('SELECT content_markdown,content_sha256 FROM manuscript_revisions WHERE tenant_id=? AND video_id=? AND revision_no=?')
    .get(tenant,videoId,n)
  conflict(sha256(row.content_markdown)===row.content_sha256,'INVALID_MANUSCRIPT')
  // A returned revision is no longer submitted. Schema 4 calls this draft.
  conflict(db.prepare("UPDATE manuscript_revisions SET review_status=? WHERE tenant_id=? AND video_id=? AND revision_no=? AND review_status='submitted'")
    .run(approved ? 'approved' : 'draft',tenant,videoId,n).changes===1)
  return receipt(revisionKey(videoId,n),{videoId,revisionNo:n,reviewStatus:b.decision,returnReason:reason,
    contentSha256:row.content_sha256,version:bump(ctx,videoId)})
}
export function manuscripts(ctx,{ videoId }) {
  const card = video(ctx,videoId)
  const revisions = ctx.db.prepare(`SELECT revision_no revisionNo,content_markdown contentMarkdown,
    content_sha256 contentSha256,review_status reviewStatus,author_person_id authorPersonId,
    source_remake_id sourceRemakeId,created_at createdAt FROM manuscript_revisions
    WHERE tenant_id=? AND video_id=? ORDER BY revision_no`).all(ctx.tenant,videoId)
  return { version:card.version,revisions }
}

export function manuscriptRevision(ctx,{videoId,revisionNo}) {
  const card = video(ctx,videoId)
  check(/^[1-9]\d*$/.test(revisionNo))
  const row = found(ctx.db.prepare(`SELECT revision_no revisionNo,content_markdown contentMarkdown
    FROM manuscript_revisions WHERE tenant_id=? AND video_id=? AND revision_no=?`)
    .get(ctx.tenant,videoId,integer(Number(revisionNo),1)))
  return {videoId,version:card.version,...row}
}

export function handoff(ctx,{ videoId },b) {
  shape(b,['rawVersion','shareText'],['sceneAnchor','replaceConfirmed'])
  const { db,tenant,person,now } = ctx
  const card = video(ctx,videoId)
  const old = db.prepare(`SELECT raw_version,handoff_id FROM shoot_handoffs
    WHERE tenant_id=? AND video_id=? ORDER BY raw_version DESC LIMIT 1`).get(tenant,videoId)
  permit(ctx,{ videoId },old ? 'handoff.repair' : 'handoff.submit')
  conflict(integer(b.rawVersion)===(old?.raw_version ?? 0))
  if(b.sceneAnchor!==undefined) {
    ids(b.sceneAnchor)
    const anchor=video(ctx,b.sceneAnchor)
    const fields=['project_id','business_line','account_id','destination_id','assigned_shooter_id','assigned_editor_id']
    allowed(anchor.assigned_shooter_id===ctx.person && anchor.archive_status==='active' && fields.every(k=>anchor[k]===card[k]))
    const anchorInfo=sourceInfo(ctx,b.sceneAnchor),info=sourceInfo(ctx,videoId)
    const shot=c=>shootTime(intake(db,tenant,c.video_id),evidence(ctx,'schedule.write',c.video_id))
    const moment=shot(card)
    conflict(info.shootSession===anchorInfo.shootSession && moment===shot(anchor) && (moment || card.business_date===anchor.business_date) &&
      (info.shootSession || moment),'SHOOT_SESSION_CHANGED')
    check(old ? b.replaceConfirmed===true : b.replaceConfirmed===undefined)
  } else check(b.replaceConfirmed===undefined)
  check(Buffer.byteLength(JSON.stringify(b))<=16384,'BODY_TOO_LARGE')
  if (typeof b.shareText==='string' && /http:\/\//i.test(b.shareText)) deny(400,'HTTPS_REQUIRED')
  const { cleanUrl,passcode } = parse(() => parseHandoffLink(b.shareText,{offline:ctx.offline}),'INVALID_SHARE')
  check(parseHandoffLink(cleanUrl,{offline:ctx.offline}).cleanUrl===cleanUrl,'INVALID_SHARE')
  db.prepare(`UPDATE shoot_handoffs SET status='superseded',superseded_at=? WHERE tenant_id=? AND video_id=?
    AND status IN ('submitted','accepted')`).run(now,tenant,videoId)
  if (old) db.prepare(`UPDATE media_credentials SET revoked_at=? WHERE tenant_id=? AND object_type='shoot_handoff'
    AND object_id=? AND revoked_at IS NULL`).run(now,tenant,old.handoff_id)
  const handoffId = randomUUID(), rawVersion = b.rawVersion+1
  db.prepare(`INSERT INTO shoot_handoffs(tenant_id,video_id,raw_version,handoff_id,shooter_person_id,
    assigned_editor_id,share_url,status,created_at) VALUES(?,?,?,?,?,?,?,'submitted',?)`)
    .run(tenant,videoId,rawVersion,handoffId,person,card.assigned_editor_id,cleanUrl,now)
  if (passcode) {
    const vault = createCredentialVault({ db,keys:ctx.credentialKeys,keyVersion:ctx.credentialKeyVersion })
    try { vault.write(ctx.actor,{ objectType:'shoot_handoff',objectId:handoffId },passcode) }
    catch { deny(503,'CREDENTIAL_UNAVAILABLE') }
  }
  return receipt(handoffId,{ videoId,handoffId,rawVersion,...b.sceneAnchor && {sceneAnchor:b.sceneAnchor} })
}

export function accept(ctx,{ videoId,handoffId },b) {
  shape(b,['rawVersion'])
  const card = video(ctx,videoId)
  allowed(card.assigned_editor_id===ctx.person)
  const handoff = ctx.db.prepare(`SELECT * FROM shoot_handoffs WHERE tenant_id=? AND video_id=?
    ORDER BY raw_version DESC LIMIT 1`).get(ctx.tenant,videoId)
  conflict(handoff?.handoff_id===handoffId && handoff.raw_version===integer(b.rawVersion,1) && handoff.status==='submitted')
  permit(ctx,{ videoId,handoffId,rawVersion:b.rawVersion },'handoff.accept')
  ctx.db.prepare(`UPDATE shoot_handoffs SET accepted_by_editor_id=?,accepted_at=?,status='accepted'
    WHERE tenant_id=? AND handoff_id=?`).run(ctx.person,ctx.now,ctx.tenant,handoffId)
  return receipt(handoffId,{ videoId,handoffId,rawVersion:b.rawVersion,status:'accepted' })
}

export function rejectHandoff(ctx,{videoId,handoffId},b) {
  shape(b,['rawVersion','reason'])
  const rawVersion=integer(b.rawVersion,1)
  const card=video(ctx,videoId)
  allowed(card.assigned_editor_id===ctx.person)
  const {db,tenant,now}=ctx
  const current=db.prepare('SELECT handoff_id,raw_version,status FROM shoot_handoffs WHERE tenant_id=? AND video_id=? ORDER BY raw_version DESC LIMIT 1')
    .get(tenant,videoId)
  conflict(current?.handoff_id===handoffId && current.raw_version===rawVersion && ['submitted','accepted'].includes(current.status))
  permit(ctx,{videoId,handoffId,rawVersion},'handoff.reject')
  const reason=returnReason(b.reason)
  conflict(db.prepare("UPDATE shoot_handoffs SET status='rejected' WHERE tenant_id=? AND video_id=? AND handoff_id=? AND raw_version=? AND status=?")
    .run(tenant,videoId,handoffId,rawVersion,current.status).changes===1)
  db.prepare("UPDATE media_credentials SET revoked_at=? WHERE tenant_id=? AND object_type='shoot_handoff' AND object_id=? AND revoked_at IS NULL")
    .run(now,tenant,handoffId)
  return receipt(handoffId,{videoId,handoffId,rawVersion,status:'rejected',returnReason:reason})
}
