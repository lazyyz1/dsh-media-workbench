import { identifier } from '../../shared/contracts/office-identity-v1.mjs'
import { assertWritable, ProtectedResourceError } from '../feishu/kb-targets.mjs'
import { intake,lastRevision,reservedRawVersion } from '../services/production-state.mjs'

const empty = () => ({ domainRoles:[], canViewFunds:false, allowedActions:[] })
const versions = actor => [actor.tenantId,actor.personId,actor.employmentEpoch,actor.grantVersion,actor.authzVersion]

// A simultaneous production role is a subject-wide veto, including on a different project.
function liveGrants(db, actor, video, now) {
  const args = [now,...versions(actor),now,now]
  if (video) args.push(video.project_id,video.business_line,video.account_id,video.video_id)
  return db.prepare(`SELECT r.role,r.video_id,a.can_view_funds,
    EXISTS(SELECT 1 FROM media_role_grants b WHERE b.tenant_id=p.tenant_id AND b.person_id=p.person_id
      AND b.employment_epoch=p.employment_epoch AND b.grant_version=p.grant_version AND b.authz_version=p.authz_version
      AND b.revoked_at IS NULL AND (b.expires_at IS NULL OR b.expires_at>?) AND b.role IN ('shooter','editor')) blocked
    FROM media_principals p
    JOIN media_role_grants r USING(tenant_id,person_id,employment_epoch,grant_version,authz_version)
    JOIN media_account_grants a USING(tenant_id,person_id,employment_epoch,grant_version,authz_version,project_id,business_line)
    WHERE tenant_id=? AND person_id=? AND employment_epoch=? AND grant_version=? AND authz_version=?
      AND p.employment_status='active' AND json_type(p.plugin_roles)='array'
      AND EXISTS(SELECT 1 FROM json_each(p.plugin_roles) WHERE value='member')
      AND r.revoked_at IS NULL AND a.revoked_at IS NULL
      AND (r.expires_at IS NULL OR r.expires_at>?) AND (a.expires_at IS NULL OR a.expires_at>?)
    ${video ? 'AND project_id=? AND business_line=? AND account_id=? AND (r.video_id IS NULL OR r.video_id=?)' : ''}`)
    .all(...args)
}

function summarize(grants) {
  const domainRoles = [...new Set(grants.map(g => g.role))].sort()
  const canViewFunds = grants.some(g => !g.blocked && g.can_view_funds === 1 && ['boss','ops','media_buyer'].includes(g.role))
  return { domainRoles, canViewFunds }
}

// Navigation is a union of live scopes, never evidence of a particular object grant.
export function navigationPolicy(db, actor) {
  const grants = liveGrants(db,actor,null,Date.now())
  const summary = summarize(grants)
  const has = (...roles) => summary.domainRoles.some(role => roles.includes(role))
  const navigation = ['videos']
  if (has('shooter','editor')) navigation.push('handoffs')
  if (has('editor')) navigation.push('editing')
  if (has('acting_reviewer','boss','ops')) navigation.push('review')
  if (has('boss','ops','editor')) navigation.push('publishing')
  if (has('boss','ops','media_buyer')) navigation.push('performance')
  if (summary.canViewFunds) navigation.push('funds')
  if (grants.some(g => !g.video_id && ['boss','admin'].includes(g.role))) navigation.push('rules')
  return { ...summary, navigation }
}

// null means direct authority, a delegation id means acting authority,
// undefined means no authority. Resolve the exact same grant for the decision.
export function reviewMandate(db, actor, video, card, cut, roles, now) {
  if (roles.includes('boss') || roles.includes('ops')) return null
  if (!roles.includes('acting_reviewer')) return
  const reviewer = cut.designated_reviewer_id ?? card.assigned_reviewer_id
  if (reviewer === actor.personId) return null
  const delegators = db.prepare(`SELECT d.delegation_id,p.tenant_id tenantId,p.person_id personId,p.employment_epoch employmentEpoch,
      p.grant_version grantVersion,p.authz_version authzVersion FROM acting_reviewer_delegations d
    JOIN media_principals p ON p.tenant_id=d.tenant_id AND p.person_id=d.delegator_person_id
    WHERE d.tenant_id=? AND d.acting_reviewer_person_id=? AND d.employment_epoch=? AND d.grant_version=? AND d.authz_version=?
      AND d.video_id=? AND d.cut_version_id=? AND d.revoked_at IS NULL AND d.created_at<=? AND d.expires_at>?
      AND p.employment_status='active' ORDER BY d.created_at DESC,d.delegation_id`)
    .all(...versions(actor),card.video_id,cut.cut_version_id,now,now)
  return delegators.find(principal => liveGrants(db,principal,video,now).some(g =>
    g.role === 'boss' || g.role === 'ops' || g.role === 'acting_reviewer' && principal.personId === reviewer))?.delegation_id
}

function productionActions(db, actor, video, card, handoff, cut, roles, now) {
  const id = actor.personId
  const actions = []
  const binding=cut && reservedRawVersion(db,actor.tenantId,card.video_id,cut.cut_version_id)
  if (roles.includes('shooter') && card.assigned_shooter_id === id && card.assigned_editor_id
      && (!handoff || handoff.shooter_person_id === id)) {
    actions.push(handoff ? 'handoff.repair' : 'handoff.submit')
  }
  if (roles.includes('editor') && card.assigned_editor_id === id && handoff?.assigned_editor_id === id
      && card.assigned_shooter_id === handoff.shooter_person_id) {
    if ((handoff.status==='submitted' || handoff.status==='accepted' && handoff.accepted_by_editor_id===id) &&
        (!cut?.source_asset_id || binding!=null && binding<handoff.raw_version)) actions.push('handoff.reject')
    if (handoff.status === 'submitted') actions.push('handoff.accept')
    if (handoff.status === 'accepted' && handoff.accepted_by_editor_id === id) {
      actions.push('cut.upload')
      if (!roles.some(role=>['admin','ops','boss'].includes(role))) actions.push('handoff.access')
      if (cut?.editor_person_id === id && ['uploaded','processing','ready_for_review'].includes(cut.status))
        actions.push('transcript.upload')
    }
  }
  const current=handoff?.status==='accepted' && binding===handoff.raw_version
  if (current && cut?.stage==='rough_cut' && cut.status==='uploaded' && cut.source_asset_id &&
      reviewMandate(db,actor,video,card,cut,roles,now)!==undefined) actions.push('review.note','review.seen')
  if (cut?.stage === 'fine_cut' && cut.status === 'ready_for_review' && (!cut.source_asset_id || current) &&
      reviewMandate(db,actor,video,card,cut,roles,now) !== undefined) {
    actions.push('review.note')
    if (current) actions.push('review.return')
    if (!db.prepare(`SELECT 1 FROM review_notes WHERE tenant_id=? AND cut_version_id=?
      AND severity='must_fix' AND status='open'`).get(actor.tenantId,cut.cut_version_id)) actions.push('review.approve')
  }
  return actions
}

function publishAction(db, actor, card, cut, task, roles) {
  if (!['pending','published'].includes(task?.status) || cut?.stage !== 'fine_cut' || cut.status !== 'approved') return
  // Only tasks with a server-issued policy snapshot may outlive a card policy change.
  const snapshot = db.prepare(`SELECT 1 FROM media_audit_events WHERE tenant_id=? AND action='publish.create'
    AND object_id=? AND json_valid(status) AND json_extract(status,'$.result.publishPolicyMode')=?`)
    .get(actor.tenantId,task.publish_task_id,task.publish_policy_mode)
  const modes = snapshot ? [task.publish_policy_mode] : [card.publish_policy_mode,task.publish_policy_mode]
  const editor = roles.includes('editor') && card.assigned_editor_id === actor.personId && !modes.includes('ops_publish')
  const manager = (roles.includes('boss') || roles.includes('ops')) && !modes.includes('editor_publish')
  if (!editor && !manager) return
  const approval = db.prepare(`SELECT a.approval_id,a.decision,s.lifecycle_status FROM approvals a
    JOIN media_assets s ON s.tenant_id=a.tenant_id AND s.asset_id=a.source_asset_id
    JOIN media_assets p ON p.tenant_id=a.tenant_id AND p.asset_id=a.proxy_asset_id
      AND p.lifecycle_status='verified' AND p.asset_kind='proxy_720p' AND p.sha256=a.proxy_sha256
    WHERE a.tenant_id=? AND a.video_id=? AND a.cut_version_id=? ORDER BY approval_version DESC LIMIT 1`)
    .get(actor.tenantId,card.video_id,cut.cut_version_id)
  if (approval?.approval_id !== task.approval_id || approval.decision !== 'approved' || approval.lifecycle_status !== 'verified') return
  if (task.status==='published') return task.actual_publisher_id===actor.personId ? 'publish.correct' : undefined
  if (task.assigned_publisher_id === null) return 'publish.claim'
  if (task.assigned_publisher_id === actor.personId) return 'publish.execute'
}

function projectPolicy(db,actor,target,now) {
  const { projectId,businessLine,accountId,platform } = target
  if (![projectId,businessLine,accountId].every(identifier) || platform!==undefined && !identifier(platform)) return empty()
  const account = db.prepare('SELECT platform FROM media_platform_accounts WHERE tenant_id=? AND account_id=?')
    .get(actor.tenantId,accountId)
  if (!account || platform!==undefined && account.platform!==platform) return empty()
  const summary = summarize(liveGrants(db,actor,{ project_id:projectId,business_line:businessLine,
    account_id:accountId,video_id:null },now))
  const allowedActions = []
  if (summary.domainRoles.some(r => ['boss','ops'].includes(r))) allowedActions.push('video.create')
  if (summary.canViewFunds) allowedActions.push('funds.write','funds.confirm')
  return { ...summary,allowedActions }
}

// Resolve identifiers against current rows. A secondary distribution account never grants production access.
export function objectPolicy(db, actor, target) {
  if (!actor || !identifier(actor.tenantId) || !identifier(actor.personId)
      || !versions(actor).slice(2).every(Number.isSafeInteger) || !target
      || target.tenantId !== undefined && target.tenantId !== actor.tenantId) return empty()
  const now = Date.now()
  // Shell access only needs the verified member. Business scopes are checked separately.
  if (target.scope==='web') {
    const live = db.prepare(`SELECT 1 FROM media_principals WHERE tenant_id=? AND person_id=? AND employment_epoch=?
      AND grant_version=? AND authz_version=? AND employment_status='active'
      AND EXISTS(SELECT 1 FROM json_each(plugin_roles) WHERE value='member')`).get(...versions(actor))
    return { ...empty(),allowedActions:live ? ['web.read'] : [] }
  }
  if (target.scope==='center') {
    const grants = liveGrants(db,actor,null,now)
    const allowedActions = grants.length ? ['rules.read'] : []
    if (grants.some(g => g.video_id===null && ['boss','admin'].includes(g.role)))
      allowedActions.push('rules.08.refresh','rules.09.refresh')
    return { ...summarize(grants),allowedActions }
  }
  if (target.scope==='project' && target.videoId===undefined) return projectPolicy(db,actor,target,now)
  if (!identifier(target.videoId)) return empty()
  const key = [actor.tenantId,target.videoId]
  const video = db.prepare('SELECT * FROM videos WHERE tenant_id=? AND video_id=?').get(...key)
  if (!video || target.projectId !== undefined && video.project_id !== target.projectId
      || target.businessLine !== undefined && video.business_line !== target.businessLine) return empty()
  const accountId = target.accountId === undefined ? video.account_id : target.accountId
  const primary = accountId === video.account_id
  if (!identifier(accountId) || !primary && !identifier(target.platform)) return empty()
  if (target.scope==='newTask') {
    if (!identifier(target.platform) || !db.prepare(`SELECT 1 FROM media_platform_accounts
      WHERE tenant_id=? AND platform=? AND account_id=?`).get(actor.tenantId,target.platform,accountId)) return empty()
    const summary = summarize(liveGrants(db,actor,{ ...video,account_id:accountId },now))
    const manager = summary.domainRoles.some(role => ['boss','ops'].includes(role))
    return { ...summary,allowedActions:manager ? ['publish.create'] : [] }
  }
  const task = db.prepare('SELECT * FROM publish_tasks WHERE tenant_id=? AND video_id=? AND account_id=?')
    .get(...key,accountId)
  if ((!primary || target.platform !== undefined) && (!task || task.platform !== target.platform)
      || target.publishTaskId !== undefined && task?.publish_task_id !== target.publishTaskId) return empty()
  const grants = liveGrants(db,actor,{ ...video,account_id:accountId },now)
  if (!grants.length) return empty()
  const card = db.prepare('SELECT * FROM video_cards WHERE tenant_id=? AND video_id=?').get(...key)
  const cut = db.prepare(`SELECT * FROM cut_versions WHERE tenant_id=? AND video_id=? ORDER BY cut_no DESC LIMIT 1`).get(...key)
  const handoff = db.prepare(`SELECT handoff_id,raw_version,status,shooter_person_id,assigned_editor_id,accepted_by_editor_id
    FROM shoot_handoffs WHERE tenant_id=? AND video_id=? ORDER BY raw_version DESC LIMIT 1`).get(...key)
  if (target.cutVersionId !== undefined && cut?.cut_version_id !== target.cutVersionId
      || target.rawVersion !== undefined && handoff?.raw_version !== target.rawVersion
      || target.handoffId !== undefined && handoff?.handoff_id !== target.handoffId) return empty()
  const { domainRoles,canViewFunds } = summarize(grants)
  const allowedActions = ['video.read']
  if (canViewFunds) allowedActions.push('funds.read')
  const manager = domainRoles.includes('boss') || domainRoles.includes('ops')
  const active = !card || card.archive_status === 'active'
  if (active && canViewFunds) allowedActions.push('funds.write','funds.confirm','funds.post')
  if (active && primary && manager) {
    try {
      assertWritable(db,video.video_id)
      allowedActions.push('dossier.sync')
    } catch (error) {
      if (!(error instanceof ProtectedResourceError)) throw error
    }
  }
  if (card && active) {
    if (primary) {
      const {manuscriptRequired}=intake(db,...key)
      const revision=lastRevision(db,...key)
      const ready=!manuscriptRequired || revision?.reviewStatus==='approved'
      if (ready) {
        allowedActions.push(...productionActions(db,actor,video,card,handoff,cut,domainRoles,now))
        if (manager) allowedActions.push('schedule.write')
      }
      // Required scripts are immutable after the first handoff, including
      // during a repair. Changing one beforehand closes the gate immediately.
      if (!manuscriptRequired || !handoff) {
        if (manager) allowedActions.push('manuscript.write')
        if (revision?.reviewStatus==='submitted' && (manager ||
          domainRoles.includes('acting_reviewer') && card.assigned_reviewer_id===actor.personId))
          allowedActions.push('manuscript.review')
      }
      if (!handoff && !cut && grants.some(g=>g.video_id===null && ['boss','ops'].includes(g.role)))
        allowedActions.push('crew.write')
      if (manager) allowedActions.push('brief.preview','brief.export','policy.write','remake.submit','remake.spawn','publish.create')
      if (domainRoles.includes('boss')) allowedActions.push('remake.approve')
      if (cut?.stage==='fine_cut' && (manager || domainRoles.includes('acting_reviewer')
          && actor.personId===(cut.designated_reviewer_id ?? card.assigned_reviewer_id))) {
        if (allowedActions.includes('review.note')) allowedActions.push('delegation.write')
        if (cut.status==='approved') allowedActions.push('approval.revoke')
      }
      if (domainRoles.includes('boss')) allowedActions.push('brief.approve')
      if (grants.some(g => g.video_id === null && ['boss','admin'].includes(g.role)))
        allowedActions.push('rules.08.refresh','rules.09.refresh')
    }
    const publish = publishAction(db,actor,card,cut,task,domainRoles)
    if (publish) allowedActions.push(publish)
    if (manager || domainRoles.includes('media_buyer')) allowedActions.push('tracking.write')
    if (task && ['pending','published'].includes(task.status) && (domainRoles.includes('ops')
      || domainRoles.includes('editor') || task.assigned_publisher_id===actor.personId && manager))
      allowedActions.push('receipt.write')
  }
  return { videoId:video.video_id,projectId:video.project_id,businessLine:video.business_line,accountId,
    domainRoles,canViewFunds,allowedActions:allowedActions.sort() }
}

// Closed projection. Add safe columns explicitly, never infer safety from the absence of a currency suffix.
const fields = ['video_id','project_id','business_line','account_id','platform','version','business_date','snapshot_id',
  'plan_id','creative_id','attribution_level','window_start','window_end','window_kind','staging_status',
  'total_plays','paid_plays','organic_plays','play_3s_count','play_complete_count','click_users','click_times',
  'platform_add_users','platform_add_times','platform_adds','net_new_leads','valid_consults','closed_deals',
  'click_people','click_count','add_people','add_count','total_leads','views','impressions']
const safeFields = new Set(fields.flatMap(key => [key,key.replace(/_([a-z0-9])/g,(_,c) => c.toUpperCase())]))
const groups = new Set(['metrics','performance','snapshots','rows','items','data','summary'])
export function stripFinancialFields(record, canViewFunds) {
  if (canViewFunds === true || record == null) return record
  if (Array.isArray(record)) return record.filter(row => row && typeof row === 'object').map(row => stripFinancialFields(row,false))
  const result = {}
  for (const key of Object.keys(record)) {
    if (groups.has(key) && record[key] && typeof record[key] === 'object') result[key] = stripFinancialFields(record[key],false)
    if (safeFields.has(key) && (record[key] === null || ['number','string','boolean'].includes(typeof record[key]))) result[key] = record[key]
  }
  return result
}
