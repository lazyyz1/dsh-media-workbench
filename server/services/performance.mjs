import { intake as creation,lastRevision } from './production-state.mjs'
import { randomUUID } from 'node:crypto'
import { sha256 } from '../../shared/contracts/office-identity-v1.mjs'
import { reconcileSnapshots } from '../../shared/metrics/calculator.mjs'
import { objectPolicy,stripFinancialFields } from '../auth/object-policy.mjs'
import { allowed,check,conflict,date,found,halted,ids,integer,permit,receipt,shape,video } from './workflow.mjs'
import { activity,funds } from './ad-input.mjs'

const snake = key => key.replace(/([A-Z]|3s)/g,s => '_'+s.toLowerCase())
const columns = keys => keys.map(snake).join(',')
const placeholders = keys => keys.map(() => '?').join(',')
const project = (row,keys) => Object.fromEntries(keys.map(k => [k,row?.[snake(k)] ?? null]))
const identity = ['snapshotId','videoId','platform','accountId','planId','creativeId','attributionLevel',
  'windowKind','windowStart','windowEnd','businessDate','stagingStatus']

function accountTarget(ctx,videoId,platform,accountId) {
  ids(platform,accountId)
  check(ctx.db.prepare('SELECT 1 FROM media_platform_accounts WHERE tenant_id=? AND platform=? AND account_id=?')
    .get(ctx.tenant,platform,accountId),'UNKNOWN_ACCOUNT')
  const row = found(ctx.db.prepare('SELECT account_id FROM videos WHERE tenant_id=? AND video_id=?').get(ctx.tenant,videoId))
  return row.account_id===accountId ? { videoId,accountId } : { videoId,accountId,platform }
}

// v3 deliberately has no video FK for an unattributed plan. Persist the
// authorized project and business line under the exact snapshot identity.
const scopeId = id => sha256('funds.scope/'+id)
function mixedScope(ctx,id) {
  const event = ctx.db.prepare(`SELECT status FROM media_audit_events WHERE tenant_id=? AND audit_id=?
    AND action='funds.scope' AND object_id=?`).get(ctx.tenant,scopeId(id),id)
  allowed(event)
  return JSON.parse(event.status)
}
function publication(ctx,videoId,platform,accountId,day) {
  const task=ctx.db.prepare(`SELECT t.publish_task_id id,t.published_at at,t.platform_post_id platformPostId,
    (SELECT max(revision_no) FROM publish_receipt_revisions r WHERE r.tenant_id=t.tenant_id AND r.publish_task_id=t.publish_task_id) revisionNo
    FROM publish_tasks t
    WHERE t.tenant_id=? AND t.video_id=? AND t.platform=? AND t.account_id=? AND t.status='published'`)
    .get(ctx.tenant,videoId,platform,accountId)
  check(day<=new Date(ctx.now+28800000).toISOString().slice(0,10),'INVALID_REPORT_DAY')
  conflict(task && task.at<=ctx.now && task.at<Date.parse(day+'T00:00:00+08:00')+86400000,'PUBLISHED_RECEIPT_REQUIRED')
  return task
}
const reportKey = id => sha256('report.source/'+id)
function sourceFor(ctx,id) {
  const event=ctx.db.prepare(`SELECT status FROM media_audit_events WHERE tenant_id=? AND audit_id=?
    AND action='report.source' AND object_id=?`).get(ctx.tenant,reportKey(id),id)
  return event ? JSON.parse(event.status) : null
}
function checkManuscript(ctx,id){
  if(id && creation(ctx.db,ctx.tenant,id).manuscriptRequired)
    conflict(lastRevision(ctx.db,ctx.tenant,id)?.reviewStatus==='approved','UNREVIEWED_SCRIPT')
}
function stage(ctx,r) {
  const { tenant,db,now } = ctx
  const { videoId,platform,accountId,planId,creativeId,attributionLevel,sourceAssetId,sourceKind,
    windowStart,windowEnd,windowKind,businessDate,projectId,businessLine } = r
  const mixed = attributionLevel==='mixed_unattributed'
  const scope = mixed ? { scope:'project',platform,accountId,projectId,businessLine }
    : accountTarget(ctx,videoId,platform,accountId)
  permit(ctx,scope,'funds.write')
  checkManuscript(ctx,videoId)
  // Legacy feed rows have no intake metadata. Never label them receipt-verified.
  const intake=r.intake && {...r.intake}
  if (intake && !mixed && intake.mode==='published') {
    const pub=publication(ctx,videoId,platform,accountId,businessDate)
    if (intake.platformPostId && pub.platformPostId && intake.platformPostId!==pub.platformPostId)
      conflict(false,'PUBLISHED_RECEIPT_REQUIRED')
    intake.publishTaskId=pub.id
    intake.receiptRevisionNo=pub.revisionNo??null
    intake.receiptPostId=pub.platformPostId??null
  }
  if (intake) check(businessDate<=new Date(now+28800000).toISOString().slice(0,10),'INVALID_REPORT_DAY')
  if (sourceAssetId) {
    const kind = sourceKind==='vlm_screenshot' ? 'ad_screenshot' : 'ad_spreadsheet'
    check(db.prepare(`SELECT 1 FROM media_assets WHERE tenant_id=? AND video_id=? AND asset_id=?
      AND lifecycle_status='verified' AND asset_kind=?`).get(tenant,videoId,sourceAssetId,kind),'INVALID_EVIDENCE')
  }
  const plan = [tenant,platform,accountId,planId]
  conflict(!db.prepare(`SELECT 1 FROM performance_snapshots WHERE tenant_id=? AND platform=? AND account_id=?
    AND plan_id=? AND attribution_level<>? AND staging_status IN ('candidate','confirmed')`)
    .get(...plan,attributionLevel),'MIXED_ATTRIBUTION')
  conflict(!db.prepare(`SELECT 1 FROM performance_snapshots WHERE tenant_id=? AND platform=? AND account_id=?
    AND plan_id=? AND creative_id IS ? AND window_kind=? AND window_start=? AND window_end=?
    AND source_kind=? AND source_fingerprint=?`)
    .get(...plan,creativeId,windowKind,windowStart,windowEnd,sourceKind,r.fingerprint),'DUPLICATE_SNAPSHOT')
  const id = randomUUID()
  db.prepare(`INSERT INTO performance_snapshots(tenant_id,snapshot_id,video_id,source_kind,source_asset_id,source_fingerprint,
    platform,account_id,plan_id,creative_id,attribution_level,window_kind,window_start,window_end,business_date,
    ${columns(activity)},staging_status,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,${placeholders(activity)},'candidate',?)`)
    .run(tenant,id,videoId,sourceKind,sourceAssetId,r.fingerprint,platform,accountId,planId,creativeId,attributionLevel,
      windowKind,windowStart,windowEnd,businessDate,...activity.map(k => r.metrics[k]),now)
  if (mixed) db.prepare('INSERT INTO media_audit_events VALUES(?,?,?,?,?,?,?)')
    .run(tenant,ctx.person,scopeId(id),'funds.scope',id,JSON.stringify(scope),now)
  if (intake) db.prepare('INSERT INTO media_audit_events VALUES(?,?,?,?,?,?,?)')
    .run(tenant,ctx.person,reportKey(id),'report.source',id,JSON.stringify(intake),now)
  if (r.funded) db.prepare(`INSERT INTO financial_metrics(tenant_id,metric_id,snapshot_id,video_id,platform,account_id,
    plan_id,business_date,ledger_scope,attribution_level,direction,${columns(funds)},staging_status,created_at)
    VALUES(?,?,?,?,?,?,?,?,'ad_plan',?,?,${placeholders(funds)},'candidate',?)`)
    .run(tenant,randomUUID(),id,videoId,platform,accountId,planId,businessDate,attributionLevel,r.direction,
      ...funds.map(k => r.metrics[k]),now)
  return { snapshotId:id,stagingStatus:'candidate' }
}
export function importCandidates(ctx) {
  const snapshots = ctx.rows.map(row => stage(ctx,row))
  return receipt(snapshots[0].snapshotId,{ snapshots })
}

function financial(ctx,snapshot) {
  const rows = ctx.db.prepare(`SELECT * FROM financial_metrics WHERE tenant_id=? AND snapshot_id=?`)
    .all(ctx.tenant,snapshot.snapshot_id)
  conflict(rows.length<=1 && rows.every(r => r.video_id===snapshot.video_id && r.staging_status===snapshot.staging_status &&
    r.account_id===snapshot.account_id && r.platform===snapshot.platform && r.plan_id===snapshot.plan_id),
    'LEDGER_MISMATCH')
  return rows[0]
}

function reconcile(ctx,row,scope,money) {
  // Prevent two different creatives under the same plan/day from both confirming
  // as separate exact_video daily debits and colliding on the 06 ad_plan ledger key.
  if (row.window_kind==='daily' && row.attribution_level==='exact_video' && money?.direction==='debit') {
    const sameDayPlan = ctx.db.prepare(`SELECT p.snapshot_id FROM performance_snapshots p
      JOIN financial_metrics m USING(tenant_id,snapshot_id)
      WHERE p.tenant_id=? AND p.platform=? AND p.account_id=? AND p.plan_id=? AND p.business_date=?
        AND p.window_kind='daily' AND p.attribution_level='exact_video' AND p.staging_status='confirmed'
        AND m.direction='debit' AND p.snapshot_id<>? LIMIT 1`)
      .get(ctx.tenant,row.platform,row.account_id,row.plan_id,row.business_date,row.snapshot_id)
    if (sameDayPlan) return false
  }
  const prior = ctx.db.prepare(`SELECT * FROM performance_snapshots WHERE tenant_id=? AND platform=? AND account_id=?
    AND plan_id=? AND creative_id IS ? AND staging_status='confirmed' ORDER BY window_end`)
    .all(ctx.tenant,row.platform,row.account_id,row.plan_id,row.creative_id)
  const series = []
  for (const p of prior) {
    if (p.video_id!==row.video_id || p.attribution_level!==row.attribution_level ||
        p.window_start<row.window_end && p.window_end>row.window_start) return false
    if (p.video_id===null) {
      const old = mixedScope(ctx,p.snapshot_id)
      if (old.projectId!==scope.projectId || old.businessLine!==scope.businessLine) return false
    }
    if (p.window_kind!=='cumulative' || row.window_kind!=='cumulative') continue
    if (p.window_end>row.window_start) return false
    series.push([p,financial(ctx,p)])
  }
  if (!series.length) return null
  series.push([row,money])
  if (new Set(series.map(([,m]) => m?.direction).filter(Boolean)).size>1) return false
  const fields = [...activity,...funds]
  const points = series.map(([p,m]) => ({
    accountId:p.account_id,planId:p.plan_id,creativeId:p.creative_id,source:p.platform,
    observedAt:new Date(p.window_end).toISOString(),...project(p,activity),...project(m,funds),
  }))
  // Validate every historical counter, even across intervening NULLs.
  try {
    reconcileSnapshots(points,fields)
    const last = points.slice(-2)
    last[0].baseline = true
    return reconcileSnapshots(last,fields).series[0].delta
  } catch { return false }
}

function decide(ctx,{ snapshotId },b,confirm) {
  shape(b,[])
  const { db,tenant,person,now } = ctx
  const row = found(db.prepare('SELECT * FROM performance_snapshots WHERE tenant_id=? AND snapshot_id=?')
    .get(tenant,snapshotId))
  const scope = row.video_id===null ? mixedScope(ctx,snapshotId) : accountTarget(ctx,row.video_id,row.platform,row.account_id)
  allowed(scope.accountId===row.account_id && (!scope.platform || scope.platform===row.platform))
  permit(ctx,scope,'funds.confirm')
  conflict(row.staging_status==='candidate','ALREADY_DECIDED')
  if(confirm)checkManuscript(ctx,row.video_id)
  const intake=sourceFor(ctx,snapshotId)
  if (confirm && row.video_id && intake?.mode==='published') {
    const pub=publication(ctx,row.video_id,row.platform,row.account_id,row.business_date)
    conflict(pub.id===intake.publishTaskId &&
      (intake.receiptRevisionNo==null || pub.revisionNo===intake.receiptRevisionNo) &&
      (!intake.receiptPostId || pub.platformPostId===intake.receiptPostId) &&
      (!intake.platformPostId || !pub.platformPostId || pub.platformPostId===intake.platformPostId),
      'PUBLISHED_RECEIPT_REQUIRED')
  }
  if (confirm && intake && row.source_asset_id)
    conflict(db.prepare(`SELECT 1 FROM media_assets WHERE tenant_id=? AND video_id=? AND asset_id=?
      AND lifecycle_status='verified' AND asset_kind=?`).get(tenant,row.video_id,row.source_asset_id,
        row.source_kind==='vlm_screenshot'?'ad_screenshot':'ad_spreadsheet'),'INVALID_EVIDENCE')
  const money = financial(ctx,row)
  const delta = confirm ? reconcile(ctx,row,scope,money) : null
  const status = !confirm ? 'rejected' : delta===false ? 'conflict_halted' : 'confirmed'
  const confirmed = status==='confirmed'
  for (const table of ['performance_snapshots','financial_metrics']) {
    const update = db.prepare(`UPDATE ${table} SET staging_status=?,confirmed_by_person_id=?,confirmed_at=?
      WHERE tenant_id=? AND snapshot_id=? AND staging_status='candidate'`)
      .run(status,confirmed ? person : null,confirmed ? now : null,tenant,snapshotId)
    conflict(update.changes===(table==='performance_snapshots' || money ? 1 : 0),'LEDGER_MISMATCH')
  }
  // An error response here is a committed halt, not an exception/rollback.
  if (delta===false) return halted(snapshotId,'SNAPSHOT_CONFLICT')
  return receipt(snapshotId,{ snapshotId,stagingStatus:status },{ delta })
}
export const confirm = (ctx,p,b) => decide(ctx,p,b,true)
export const reject = (ctx,p,b) => decide(ctx,p,b,false)

export function candidates(ctx) {
  const { db,tenant,actor } = ctx
  allowed(objectPolicy(db,actor,{scope:'center'}).canViewFunds)
  const rows = db.prepare(`SELECT p.* FROM performance_snapshots p JOIN media_platform_accounts a
    USING(tenant_id,account_id,platform) WHERE tenant_id=? AND staging_status IN ('candidate','conflict_halted','confirmed','rejected')
    ORDER BY p.created_at DESC,p.rowid DESC`).all(tenant)
  const snapshots = [],rejectedDates = []
  for (const row of rows) {
    let target
    if (row.video_id===null) {
      const grant = db.prepare(`SELECT status FROM media_audit_events WHERE tenant_id=? AND audit_id=?
        AND action='funds.scope' AND object_id=?`).get(tenant,scopeId(row.snapshot_id),row.snapshot_id)
      if (!grant) continue
      const scope = JSON.parse(grant.status)
      if (scope.platform!==row.platform || scope.accountId!==row.account_id) continue
      target = { scope:'project',projectId:scope.projectId,businessLine:scope.businessLine,
        platform:row.platform,accountId:row.account_id }
    } else target = accountTarget(ctx,row.video_id,row.platform,row.account_id)
    const policy = objectPolicy(db,actor,target)
    if (!policy.canViewFunds) continue
    if (row.staging_status==='rejected') {
      rejectedDates.push(row.business_date)
      continue
    }
    const money = financial(ctx,row)
    snapshots.push({ ...project(row,[...identity,...activity,'sourceKind','sourceAssetId']),
      intake:sourceFor(ctx,row.snapshot_id),confirmedAt:row.confirmed_at,
      projectId:policy.projectId ?? target.projectId,businessLine:policy.businessLine ?? target.businessLine,
      financial:money ? { ...project(money,funds),direction:money.direction,metricId:money.metric_id } : null,
      allowedActions:row.staging_status==='candidate' && policy.allowedActions.includes('funds.confirm') ?
        ['funds.confirm','funds.reject'] : [] })
  }
  return {snapshots,...rejectedDates.length && {rejectedDates}}
}

export function performance(ctx,{ videoId }) {
  const card = video(ctx,videoId)
  const rows = ctx.db.prepare(`SELECT ${columns([...identity,...activity])} FROM performance_snapshots
    WHERE tenant_id=? AND video_id=? AND staging_status='confirmed' ORDER BY window_end,snapshot_id`)
    .all(ctx.tenant,videoId)
  const snapshots = []
  for (const row of rows) {
    const target = accountTarget(ctx,videoId,row.platform,row.account_id)
    const policy = objectPolicy(ctx.db,ctx.actor,target)
    if (!policy.allowedActions.includes('video.read')) continue
    const data = project(row,[...identity,...activity])
    if (policy.canViewFunds) {
      const money = financial(ctx,row)
      if (money) Object.assign(data,project(money,funds),{ direction:money.direction })
    }
    snapshots.push(stripFinancialFields(data,policy.canViewFunds))
  }
  return { videoId,version:card.version,snapshots }
}

export function shortLink(ctx,{ videoId },b) {
  shape(b,['platform','accountId','trackingCode'])
  const { platform,accountId,trackingCode } = b
  permit(ctx,accountTarget(ctx,videoId,platform,accountId),'tracking.write')
  check(typeof trackingCode==='string' && /^[A-Za-z0-9_-]{1,80}$/.test(trackingCode) && !/1[3-9]\d{9}/.test(trackingCode))
  conflict(!ctx.db.prepare('SELECT 1 FROM short_links WHERE tenant_id=? AND tracking_code=?')
    .get(ctx.tenant,trackingCode),'DUPLICATE_LINK')
  const shortLinkId = randomUUID()
  ctx.db.prepare('INSERT INTO short_links VALUES(?,?,?,?,?,?,?)')
    .run(ctx.tenant,shortLinkId,videoId,platform,accountId,trackingCode,ctx.now)
  return receipt(shortLinkId,{ shortLinkId,videoId })
}
export function sales(ctx,params,b) {
  const metrics = ['platformAdds','netNewLeads','validConsults','closedDeals']
  shape(b,['shortLinkId','businessDate','sourceRefHash',...metrics])
  ids(b.shortLinkId)
  const { db,tenant } = ctx
  const link = found(db.prepare('SELECT * FROM short_links WHERE tenant_id=? AND short_link_id=?').get(tenant,b.shortLinkId))
  permit(ctx,accountTarget(ctx,link.video_id,link.platform,link.account_id),'tracking.write')
  const day = date(b.businessDate)
  check(typeof b.sourceRefHash==='string' && /^[a-f0-9]{64}$/i.test(b.sourceRefHash))
  const hash = b.sourceRefHash.toLowerCase()
  const values = metrics.map(key => {
    if (b[key]===null) return null
    check(!/^1[3-9]\d{9}$/.test(String(integer(b[key]))))
    return b[key]
  })
  check(values.some(n => n!==null))
  conflict(!db.prepare(`SELECT 1 FROM sales_quality_summaries WHERE tenant_id=? AND short_link_id=?
    AND business_date=? AND source_ref_hash=?`).get(tenant,b.shortLinkId,day,hash),'DUPLICATE_SUMMARY')
  const summaryId = randomUUID()
  db.prepare('INSERT INTO sales_quality_summaries VALUES(?,?,?,?,?,?,?,?,?,?,?)')
    .run(tenant,summaryId,link.video_id,b.shortLinkId,day,...values,hash,ctx.now)
  return receipt(summaryId,{ summaryId,videoId:link.video_id })
}

// Natural traffic belongs to a published film/account/day, never to an ad
// plan. Store append-only submit/decision receipts in the media service. No
// financial counters or source text are copied into these receipts.
const counts=['organicPlays','play3sCount','playCompleteCount']
function sourceDigest(reference){
  check(typeof reference==='string' && /^[A-Za-z0-9][A-Za-z0-9_.:-]{2,79}$/.test(reference) &&
    !/1[3-9]\d{9}/.test(reference),'SOURCE_REQUIRED')
  return sha256(reference)
}
function canRead(ctx,videoId,platform,accountId) {
  const target=accountTarget(ctx,videoId,platform,accountId)
  return objectPolicy(ctx.db,ctx.actor,target).canViewFunds
}
function naturalRows(ctx,videoId) {
  const receipts=ctx.db.prepare("SELECT action,status FROM media_audit_events WHERE tenant_id=? "+
    "AND action IN ('organic.submit','organic.decide') AND json_valid(status) "+
    "AND json_extract(status,'$.result.videoId')=? ORDER BY rowid DESC").all(ctx.tenant,videoId)
  const decisions=new Map(),rows=[]
  for (const event of receipts) {
    const item=JSON.parse(event.status).result
    if (event.action==='organic.decide') decisions.set(item.reportId,item.stagingStatus)
    else if (canRead(ctx,videoId,item.platform,item.accountId)) {
      rows.push({...item,stagingStatus:decisions.get(item.reportId) ?? 'candidate'})
    }
  }
  return rows
}

export function organicReports(ctx,videoId) {
  const policy=objectPolicy(ctx.db,ctx.actor,{videoId,tenantId:ctx.tenant})
  if (!policy.canViewFunds) return []
  return naturalRows(ctx,videoId).filter(r=>r.stagingStatus==='confirmed')
}

export function submitOrganic(ctx,{videoId},body) {
  shape(body,['platform','accountId','businessDate','sourceRef',...counts])
  const {platform,accountId,sourceRef}=body
  const businessDate=date(body.businessDate)
  permit(ctx,{videoId},'funds.read')
  permit(ctx,accountTarget(ctx,videoId,platform,accountId),'funds.write')
  const publishTaskId=publication(ctx,videoId,platform,accountId,businessDate).id
  const sourceRefHash=sourceDigest(sourceRef)
  const reportId=randomUUID()
  const data={videoId,reportId,platform,accountId,businessDate,publishTaskId,sourceRefHash,stagingStatus:'candidate'}
  for (const key of counts) data[key]=body[key]===null ? null : integer(body[key])
  check(data.organicPlays!==null,'ORGANIC_PLAYS_REQUIRED')
  for(const k of counts.slice(1)) check(data[k]===null || data[k]<=data.organicPlays,'INVALID_METRIC')
  conflict(!naturalRows(ctx,videoId).some(r=>r.accountId===accountId && r.businessDate===businessDate &&
    r.stagingStatus!=='rejected'),'DUPLICATE_ORGANIC_DAY')
  return receipt(reportId,data)
}

export function decideOrganic(ctx,{videoId,reportId,decision},body) {
  shape(body,[])
  ids(reportId)
  check(['confirm','reject'].includes(decision))
  permit(ctx,{videoId},'funds.read')
  const row=found(naturalRows(ctx,videoId).find(r=>r.reportId===reportId))
  permit(ctx,accountTarget(ctx,videoId,row.platform,row.accountId),'funds.confirm')
  conflict(row.stagingStatus==='candidate','ALREADY_DECIDED')
  if (decision==='confirm')
    conflict(publication(ctx,videoId,row.platform,row.accountId,row.businessDate).id===row.publishTaskId,'PUBLISHED_RECEIPT_REQUIRED')
  return receipt(reportId,{videoId,reportId,stagingStatus:decision==='confirm'?'confirmed':'rejected'})
}

export function salesReports(ctx,{videoId},body) {
  shape(body,['rows'])
  check(Array.isArray(body.rows) && body.rows.length>0 && body.rows.length<=30)
  permit(ctx,{videoId},'funds.read')
  const counts=['platformAdds','netNewLeads','validConsults','closedDeals']
  const summaries=body.rows.map(row=>{
    shape(row,['trackingCode','sourceRef','businessDate',...counts])
    check(typeof row.trackingCode==='string' && /^[A-Za-z0-9_-]{1,80}$/.test(row.trackingCode)
      && !/1[3-9]\d{9}/.test(row.trackingCode))
    const link=found(ctx.db.prepare('SELECT short_link_id id,platform,account_id accountId FROM short_links '+
      'WHERE tenant_id=? AND video_id=? AND tracking_code=?').get(ctx.tenant,videoId,row.trackingCode))
    const target=accountTarget(ctx,videoId,link.platform,link.accountId)
    permit(ctx,target,'funds.write')
    const businessDate=date(row.businessDate)
    publication(ctx,videoId,link.platform,link.accountId,businessDate)
    const summary=sales(ctx,{},{
      shortLinkId:link.id,businessDate,sourceRefHash:sourceDigest(row.sourceRef),
      ...Object.fromEntries(counts.map(k=>[k,row[k]]))
    })
    return summary.result.summaryId
  })
  return receipt(summaries[0],{videoId,summaryIds:summaries})
}

export function insights(ctx,{videoId}) {
  const {db,tenant}=ctx
  permit(ctx,{videoId},'funds.read')
  const links=db.prepare('SELECT short_link_id shortLinkId,tracking_code trackingCode,platform,account_id accountId '+
    'FROM short_links WHERE tenant_id=? AND video_id=? ORDER BY created_at DESC,rowid DESC').all(tenant,videoId)
    .filter(r=>canRead(ctx,videoId,r.platform,r.accountId))
  const index=new Map(links.map(l=>[l.shortLinkId,l]))
  const feedback=db.prepare('SELECT summary_id summaryId,short_link_id shortLinkId,business_date businessDate,'+
    'source_ref_hash sourceRefHash,platform_adds platformAdds,net_new_leads netNewLeads,valid_consults validConsults,'+
    'closed_deals closedDeals FROM sales_quality_summaries WHERE tenant_id=? AND video_id=? ORDER BY business_date DESC,rowid DESC')
    .all(tenant,videoId).filter(r=>index.has(r.shortLinkId)).map(r=>({...index.get(r.shortLinkId),...r}))
  const evidence=db.prepare("SELECT asset_id assetId,asset_kind kind,verified_at verifiedAt FROM media_assets "+
    "WHERE tenant_id=? AND video_id=? AND lifecycle_status='verified' AND asset_kind IN ('ad_screenshot','ad_spreadsheet') "+
    "ORDER BY verified_at DESC").all(tenant,videoId)
  return {videoId,links,feedback,organic:naturalRows(ctx,videoId),evidence}
}
