import { randomUUID } from 'node:crypto'
import { classifyLink } from '../../shared/parsers/cloud-links.mjs'
import { publicationActors } from '../../shared/domain/schedule.mjs'
import { objectPolicy } from '../auth/object-policy.mjs'
import { lastDecision,latest,lockedPair } from './editing.mjs'
import { allowed,check,clean,conflict,found,ids,integer,permit,principal,receipt,shape,version,video } from './workflow.mjs'

function approved(ctx,id,approvalId) {
  const cut = latest(ctx,id)
  conflict(cut?.stage==='fine_cut' && cut.status==='approved','APPROVAL_REQUIRED')
  const row = lastDecision(ctx,cut)
  const pair = lockedPair(ctx,cut)
  conflict(row?.decision==='approved' && row.approval_id===approvalId && row.source_asset_id===pair.sourceAssetId
    && row.source_sha256===pair.sourceSha256 && row.proxy_asset_id===pair.proxyAssetId
    && row.proxy_sha256===pair.proxySha256,'STALE_APPROVAL')
  return row
}
export function create(ctx,{ videoId },b) {
  shape(b,['platform','accountId','approvalId'])
  const { platform,accountId,approvalId } = b
  ids(platform,accountId,approvalId)
  const card = video(ctx,videoId,'publish.create')
  permit(ctx,{ scope:'newTask',videoId,platform,accountId },'publish.create')
  const decision = approved(ctx,videoId,approvalId)
  const { db,tenant,now } = ctx
  const taskId = randomUUID()
  conflict(!db.prepare('SELECT 1 FROM publish_tasks WHERE tenant_id=? AND video_id=? AND platform=? AND account_id=?')
    .get(tenant,videoId,platform,accountId),'DUPLICATE_TASK')
  db.prepare(`INSERT INTO publish_tasks(tenant_id,publish_task_id,video_id,approval_id,source_asset_id,source_sha256,
    platform,account_id,publish_policy_mode,status,version,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,'pending',1,?,?)`)
    .run(tenant,taskId,videoId,approvalId,decision.source_asset_id,decision.source_sha256,platform,accountId,
      card.publish_policy_mode,now,now)
  return receipt(taskId,{ taskId,approvalId,platform,accountId,publishPolicyMode:card.publish_policy_mode,version:1 })
}

function target(ctx,taskId,action) {
  const task = found(ctx.db.prepare('SELECT * FROM publish_tasks WHERE tenant_id=? AND publish_task_id=?')
    .get(ctx.tenant,taskId))
  const scope = { videoId:task.video_id,accountId:task.account_id,platform:task.platform,publishTaskId:taskId }
  const grant = permit(ctx,scope,action)
  if (action!=='video.read') {
    const decision = approved(ctx,task.video_id,task.approval_id)
    conflict(decision.source_asset_id===task.source_asset_id && decision.source_sha256===task.source_sha256,'STALE_APPROVAL')
  }
  return { task,scope,grant }
}

export function claim(ctx,{ taskId },b) {
  shape(b,['version'])
  const { task } = target(ctx,taskId,'publish.claim')
  version(b.version,task.version)
  conflict(ctx.db.prepare(`UPDATE publish_tasks SET assigned_publisher_id=?,version=version+1,updated_at=?
    WHERE tenant_id=? AND publish_task_id=? AND status='pending' AND assigned_publisher_id IS NULL AND version=?`)
    .run(ctx.person,ctx.now,ctx.tenant,taskId,b.version).changes===1)
  return receipt(taskId,{ taskId,version:b.version+1 })
}

function platformUrl(input,platform) {
  check(typeof input==='string' && input.length<=2048)
  const url = URL.parse(input)
  check(url && url.protocol==='https:' && !url.port && !url.username && !url.password && !url.search && !url.hash
    && /^\/[\w~/-]+$/.test(url.pathname) && url.href===input && !/1[3-9]\d{9}(?!\d)/.test(url.pathname))
  const link = classifyLink(url.hostname,url.pathname)
  check(url.hostname==='example.invalid' || link.kind==='post' && link.platform===platform)
  return url.href
}

export function record(ctx,{ taskId },b) {
  shape(b,['version','actualPublisherId','publishedAt','reason'],['platformPostId','platformUrl'])
  const { task,scope,grant } = target(ctx,taskId,'receipt.write')
  version(b.version,task.version)
  const { db,person,tenant,now } = ctx
  const { actualPublisherId:publisher,publishedAt,platformPostId:postId=null } = b
  const correction = task.status==='published'
  allowed(publisher===task.assigned_publisher_id)
  const actual = objectPolicy(db,principal(ctx,publisher),scope)
  allowed(actual.allowedActions.includes(correction ? 'publish.correct' : 'publish.execute'))
  const accounts = [task.account_id]
  const role = actual.domainRoles.find(r => ['ops','boss','editor'].includes(r))
  const recorder = person===publisher ? role : grant.domainRoles.find(r => ['ops','editor'].includes(r))
  allowed(recorder)
  publicationActors({ stage:'release',publisherId:publisher,accountId:task.account_id },
    { id:publisher,role,publishAccounts:accounts },{ id:person,role:recorder,recordAccounts:accounts })
  check(integer(publishedAt,1)<=now)
  const url = b.platformUrl==null ? null : platformUrl(b.platformUrl,task.platform)
  if (postId!==null) {
    ids(postId)
    check(!/^1[3-9]\d{9}$/.test(postId))
  }
  check(postId || url)
  const reason = clean(b.reason)
  if (correction) {
    conflict(task.actual_publisher_id===publisher && task.published_at===publishedAt,'IMMUTABLE_PUBLISHER')
    conflict(task.platform_post_id!==postId || task.platform_url!==url,'UNCHANGED_RECEIPT')
  }
  const revisionNo = db.prepare(`SELECT coalesce(max(revision_no),0)+1 n FROM publish_receipt_revisions
    WHERE tenant_id=? AND publish_task_id=?`).get(tenant,taskId).n
  db.prepare(`INSERT INTO publish_receipt_revisions(tenant_id,publish_task_id,revision_no,actual_publisher_id,
    recorded_by_person_id,platform_post_id,platform_url,reason,created_at) VALUES(?,?,?,?,?,?,?,?,?)`)
    .run(tenant,taskId,revisionNo,publisher,person,postId,url,reason,now)
  conflict(db.prepare(`UPDATE publish_tasks SET status='published',actual_publisher_id=?,recorded_by_person_id=?,
    platform_post_id=?,platform_url=?,published_at=?,version=version+1,updated_at=?
    WHERE tenant_id=? AND publish_task_id=? AND version=?`)
    .run(publisher,person,postId,url,publishedAt,now,tenant,taskId,b.version).changes===1)
  if (correction) {
    // Invalidate unconfirmed ad candidates bound to the superseded publish receipt revision.
    const stale = db.prepare(`SELECT snapshot_id FROM performance_snapshots
      WHERE tenant_id=? AND video_id=? AND platform=? AND account_id=? AND staging_status='candidate'`)
      .all(tenant,task.video_id,task.platform,task.account_id)
    for (const { snapshot_id:sid } of stale) {
      db.prepare(`UPDATE performance_snapshots SET staging_status='rejected' WHERE tenant_id=? AND snapshot_id=? AND staging_status='candidate'`)
        .run(tenant,sid)
      db.prepare(`UPDATE financial_metrics SET staging_status='rejected' WHERE tenant_id=? AND snapshot_id=? AND staging_status='candidate'`)
        .run(tenant,sid)
    }
  }
  return receipt(taskId,{ taskId,revisionNo,version:b.version+1 })
}
export function revisions(ctx,{ taskId }) {
  const { task } = target(ctx,taskId,'video.read')
  const revisions = ctx.db.prepare(`SELECT revision_no revisionNo,actual_publisher_id actualPublisherId,
    recorded_by_person_id recordedByPersonId,platform_post_id platformPostId,platform_url platformUrl,reason,
    created_at createdAt FROM publish_receipt_revisions WHERE tenant_id=? AND publish_task_id=? ORDER BY revision_no`)
    .all(ctx.tenant,taskId)
  return { taskId,version:task.version,publishedAt:task.published_at,revisions }
}
