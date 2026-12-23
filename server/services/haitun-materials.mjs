import { randomUUID } from 'node:crypto'
import { sha256 } from '../../shared/contracts/office-identity-v1.mjs'
import { parseMaterials } from '../../shared/parsers/haitun-materials.mjs'
import { identityOf, prepareMaterials } from '../../shared/parsers/material-archive.mjs'
import { cleanText } from '../feishu/projection.mjs'
import { audit } from '../auth/session-service.mjs'
import { navigationPolicy, objectPolicy } from '../auth/object-policy.mjs'
import { validateRelaunch } from './relaunches.mjs'
import { allowed, check, conflict, parse, permit, receipt, shape } from './workflow.mjs'

function accessibleFundScopes(db, actor) {
  const nav = navigationPolicy(db, actor)
  allowed(nav.canViewFunds === true)
  const rows = db.prepare(`SELECT DISTINCT project_id projectId, business_line businessLine, account_id accountId
    FROM media_account_grants
    WHERE tenant_id=? AND person_id=? AND employment_epoch=? AND grant_version=? AND authz_version=?
      AND can_view_funds=1 AND revoked_at IS NULL`)
    .all(actor.tenantId, actor.personId, actor.employmentEpoch, actor.grantVersion, actor.authzVersion)
  allowed(rows.length > 0)
  return rows
}

function authorizedVideoGrants(db, actor, report) {
  const rows = db.prepare(`SELECT v.video_id,v.project_id,v.business_line,v.account_id,c.topic_title,
    (SELECT t.platform_post_id FROM publish_tasks t WHERE t.tenant_id=v.tenant_id AND t.video_id=v.video_id
      AND t.status='published' AND t.platform_post_id IS NOT NULL ORDER BY t.published_at DESC LIMIT 1) post_id,
    (SELECT d.document_id FROM dossier_bindings_v2 d WHERE d.tenant_id=v.tenant_id AND d.video_id=v.video_id
      AND d.dossier_kind='canonical' LIMIT 1) doc_id
    FROM videos v JOIN video_cards c USING(tenant_id,video_id)
    WHERE v.tenant_id=? AND c.archive_status='active'`).all(actor.tenantId)
  const range = [report.day, report.through]
  const grants = []
  for (const r of rows) {
    const policy = objectPolicy(db, actor, { videoId: r.video_id })
    if (!policy.canViewFunds) continue
    const plans = new Set(db.prepare(`SELECT DISTINCT plan_id FROM performance_snapshots
      WHERE tenant_id=? AND video_id=? AND staging_status='confirmed'`).all(actor.tenantId, r.video_id).map(p => p.plan_id))
    if (!plans.size) continue
    const matched = report.rows.filter(row => row.plans.length > 0 && row.plans.every(p => plans.has(p.planId)))
    if (matched.length !== 1) continue
    const row = matched[0]
    grants.push({
      id: r.video_id,
      accountId: r.account_id,
      title: r.topic_title,
      postId: r.post_id ?? null,
      identity: identityOf(range, row.info, row.plans.map(p => p.planId)),
      url: r.doc_id ? '#dossier/' + r.video_id : null,
    })
  }
  return grants
}

function buildState(db, actor, snapshotRow) {
  if (!snapshotRow) {
    return {
      message: '请选择海豚计划的创建日期（最多连续 7 天），点击同步素材明细。',
      pending: false,
      items: [],
      rows: [],
      snapshotId: null,
    }
  }
  const report = parseMaterials(JSON.parse(snapshotRow.payload_json))
  conflict(report.fingerprint === snapshotRow.fingerprint, 'MATERIAL_CHANGED')
  const grants = authorizedVideoGrants(db, actor, report)
  const history = new Map()
  for (const grant of grants) {
    const seen = new Map()
    const rows = db.prepare(`SELECT payload_json,created_at FROM haitun_material_decisions
      WHERE tenant_id=? AND video_id=? ORDER BY created_at ASC,rowid ASC`).all(actor.tenantId, grant.id)
    for (const row of rows) {
      const v = JSON.parse(row.payload_json)
      seen.set(v.id, { ...v, createdAt: row.created_at })
    }
    history.set(grant.id, [...seen.values()])
  }
  const items = prepareMaterials(report, grants, history)
  const list = items.map(i => ({
    id: i.id,
    title: i.title,
    publishedAt: i.row.publishedAt,
    plans: i.plans,
    spendFen: i.row.spendFen,
    review: i.review,
    history: { revision: i.revision, records: i.records },
    state: '已同步至服务器',
    url: i.url,
  }))
  return {
    snapshotId: snapshotRow.snapshot_id,
    day: report.day,
    through: report.through,
    message: report.day + ' 至 ' + report.through + ' · 已读取 ' + report.rows.length + ' 条素材、' + report.planCount + ' 个计划。'
      + (list.length ? '已核对 ' + list.length + ' 条作品。' : '该时间段没有已登记的档案关联。')
      + (report.rows.length > list.length ? '其余素材仅保留来源观察。' : ''),
    pending: false,
    items: list,
    rows: report.rows,
  }
}

export function readMaterials(ctx) {
  const { db, actor, tenant } = ctx
  const scopes = accessibleFundScopes(db, actor)
  let latest = null
  for (const s of scopes) {
    const row = db.prepare(`SELECT * FROM haitun_material_snapshots
      WHERE tenant_id=? AND project_id=? AND business_line=? AND account_id=?
      ORDER BY captured_at DESC,rowid DESC LIMIT 1`).get(tenant, s.projectId, s.businessLine, s.accountId)
    if (row && (!latest || row.captured_at > latest.captured_at)) latest = row
  }
  return buildState(db, actor, latest)
}

export function saveMaterialObservation(ctx, _params, body) {
  shape(body, ['report'], ['projectId', 'businessLine', 'accountId'])
  const { db, actor, tenant, person, now } = ctx
  const scopes = accessibleFundScopes(db, actor)
  const scope = body.accountId
    ? scopes.find(s => s.accountId === body.accountId
      && (!body.projectId || s.projectId === body.projectId)
      && (!body.businessLine || s.businessLine === body.businessLine))
    : scopes[0]
  allowed(!!scope)
  permit(ctx, { scope: 'project', projectId: scope.projectId, businessLine: scope.businessLine, accountId: scope.accountId }, 'funds.write')
  const report = parse(() => parseMaterials(body.report), 'INVALID_MATERIAL_REPORT')
  const spanDays = Math.round((Date.parse(report.through) - Date.parse(report.day)) / 86400000)
  check(spanDays >= 0 && spanDays <= 6, 'INVALID_MATERIAL_RANGE')
  const today = new Date(now + 28800000).toISOString().slice(0, 10)
  check(report.through <= today, 'INVALID_MATERIAL_RANGE')

  const existing = db.prepare(`SELECT snapshot_id,day_from,day_to FROM haitun_material_snapshots
    WHERE tenant_id=? AND project_id=? AND business_line=? AND account_id=? AND fingerprint=?`)
    .get(tenant, scope.projectId, scope.businessLine, scope.accountId, report.fingerprint)
  if (existing) {
    return receipt(existing.snapshot_id, {
      snapshotId: existing.snapshot_id,
      duplicate: true,
      day: existing.day_from,
      through: existing.day_to,
    })
  }
  const latest = db.prepare(`SELECT captured_at FROM haitun_material_snapshots
    WHERE tenant_id=? AND project_id=? AND business_line=? AND account_id=?
    ORDER BY captured_at DESC,rowid DESC LIMIT 1`)
    .get(tenant, scope.projectId, scope.businessLine, scope.accountId)
  if (latest && latest.captured_at > report.capturedAt) {
    conflict(false, 'MATERIAL_STALE')
  }
  const snapshotId = randomUUID()
  db.prepare(`INSERT INTO haitun_material_snapshots(tenant_id,snapshot_id,project_id,business_line,account_id,
    day_from,day_to,fingerprint,captured_at,payload_json,created_by_person_id,created_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run(tenant, snapshotId, scope.projectId, scope.businessLine, scope.accountId,
      report.day, report.through, report.fingerprint, report.capturedAt, JSON.stringify(body.report), person, now)
  audit(db, actor, 'haitun.materials.save', snapshotId, 'stored', now)
  return receipt(snapshotId, {
    snapshotId,
    duplicate: false,
    day: report.day,
    through: report.through,
    rowCount: report.rows.length,
    planCount: report.planCount,
  })
}

export function saveMaterialDecision(ctx, _params, body) {
  const { db, actor, tenant, person, now, key } = ctx
  check(body && typeof body.idOfVideo === 'string' && body.idOfVideo.length > 0, 'INVALID_INPUT')
  const { idOfVideo, ...input } = body
  permit(ctx, { videoId: idOfVideo }, 'funds.write')
  const policy = objectPolicy(db, actor, { videoId: idOfVideo })
  allowed(policy.canViewFunds && policy.allowedActions.includes('funds.write'))
  const state = readMaterials(ctx)
  const selected = state.items.find(i => i.id === idOfVideo)
  conflict(!!selected, 'MATERIAL_UNBOUND')
  const { item, action } = validateRelaunch({
    plans: selected.plans,
    records: selected.history.records,
    revision: selected.history.revision,
  }, input, p => {
    conflict(selected.plans.some(x => x === p || x.id === p?.id), 'MATERIAL_UNBOUND')
  })
  check(!item.note || !!cleanText(item.note, true), 'MATERIAL_NOTE')
  const tokenHash = sha256(key)
  const reqHash = sha256(JSON.stringify(body))
  const prior = db.prepare('SELECT decision_id,request_sha256 FROM haitun_material_decisions WHERE tenant_id=? AND token_sha256=?')
    .get(tenant, tokenHash)
  if (prior) {
    conflict(prior.request_sha256 === reqHash, 'MATERIAL_CONFLICT')
    return receipt(prior.decision_id, { decisionId: prior.decision_id, videoId: idOfVideo, action })
  }
  const decisionId = randomUUID()
  db.prepare(`INSERT INTO haitun_material_decisions(tenant_id,decision_id,video_id,token_sha256,request_sha256,
    action,payload_json,created_by_person_id,created_at) VALUES(?,?,?,?,?,?,?,?,?)`)
    .run(tenant, decisionId, idOfVideo, tokenHash, reqHash, action, JSON.stringify({ ...item, withdrawn: action === 'withdraw' }), person, now)
  audit(db, actor, 'haitun.materials.decision', decisionId, action, now)
  return receipt(decisionId, { decisionId, videoId: idOfVideo, action })
}
