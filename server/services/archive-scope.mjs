import {check,conflict,ids,integer,permit} from './workflow.mjs'
import {organicReports} from './performance.mjs'
import {archiveReviews} from './relaunches.mjs'
import {ratio} from '../../shared/metrics/calculator.mjs'
import {sha256} from '../../shared/contracts/office-identity-v1.mjs'

const asList=(o,key,old)=>{
  check(!(o[key]!==undefined && old && o[old]!=null),'INVALID_SELECTION')
  const value=o[key]===undefined ? old && o[old]!=null ? [o[old]] : [] : o[key]
  check(Array.isArray(value) && value.length<=100 && new Set(value).size===value.length,'INVALID_SELECTION')
  ids(...value)
  return [...value].sort()
}
export function normalizeSelection(o){
  return {snapshotIds:asList(o,'snapshotIds','snapshotId'),salesSummaryIds:asList(o,'salesSummaryIds','salesSummaryId'),
    organicReportIds:asList(o,'organicReportIds')}
}
const sum=(rows,k)=>{
  if(!rows.length||rows.some(r=>r[k]==null))return null
  return rows.reduce((n,r)=>integer(n+integer(r[k])),0)
}
const accountDay=r=>JSON.stringify([r.platform,r.account_id,r.business_date])
function metricRows(rows){
  const total=k=>sum(rows,k)
  const cashFen=total('cash_spend_fen'),beansFen=total('wechat_beans_fen')
  return {totalPlays:total('total_plays'),paidPlays:total('paid_plays'),organicPlays:total('organic_plays'),
    clickPeople:total('click_users'),clickCount:total('click_times'),addPeople:total('platform_add_users'),
    addCount:total('platform_add_times'),cashFen,beansFen,beansCount:total('wechat_beans_qty'),
    budgetFen:total('budget_fen'),idleSpendFen:total('empty_spend_fen'),
    spendFen:cashFen!=null&&beansFen!=null?integer(cashFen+beansFen):null}
}
export function summarize(plans,salesRows,natural){
  const seen=new Set(),groups=new Map()
  for(const p of plans){
    const key=JSON.stringify([p.platform,p.account_id,p.plan_id,p.business_date,p.ledger_scope??'ad_plan'])
    conflict(!seen.has(key),'DUPLICATE_LEDGER_DAY')
    seen.add(key)
    groups.set(accountDay(p),(groups.get(accountDay(p))??0)+1)
  }
  // Do not count a person across anonymous reports or allocate a lead to multiple plans.
  const single=salesRows.length===1?salesRows[0]:null
  const sales={total:single?.net_new_leads??null,valid:single?.valid_consults??null,won:single?.closed_deals??null}
  const ledgers=plans.map(p=>{
    const day=accountDay(p)
    const matching=salesRows.filter(s=>accountDay(s)===day)
    return {businessDate:p.business_date,platform:p.platform,accountId:p.account_id,planId:p.plan_id,
      ledgerScope:p.ledger_scope??'ad_plan',netLeads:groups.get(day)===1 && !p.other_plans && matching.length===1 ?
        matching[0].net_new_leads:null,...metricRows([p])}
  })
  const metrics=metricRows(plans)
  if(natural.length){
    const natPlays=sum(natural,'organicPlays')
    metrics.naturalOrganicPlays=natPlays
    if(metrics.organicPlays==null)metrics.organicPlays=natPlays
    metrics.retentionPct=ratio(sum(natural,'play3sCount'),natPlays,100,1)
    metrics.completionPct=ratio(sum(natural,'playCompleteCount'),natPlays,100,1)
    metrics.completions=sum(natural,'playCompleteCount')
    metrics.retained=sum(natural,'play3sCount')
  }
  return {metrics,ledgers,sales}
}

// Resolve only explicitly approved, confirmed inputs. A later import never silently expands the selection.
export function resolveSelection(ctx,card,selection){
  const {db,tenant}=ctx,id=card.video_id
  const {snapshotIds,salesSummaryIds,organicReportIds}=normalizeSelection(selection)
  function scope(accountId,platform){
    permit(ctx,{videoId:id,accountId,...accountId!==card.account_id&&{platform}},'funds.write')
  }
  const plans=snapshotIds.map(key=>{
    const p=db.prepare(`SELECT p.*,m.direction,m.ledger_scope,m.staging_status money_status,
      m.cash_spend_fen,m.wechat_beans_fen,m.wechat_beans_qty,m.budget_fen,m.empty_spend_fen,
      EXISTS(SELECT 1 FROM performance_snapshots a WHERE a.tenant_id=p.tenant_id AND a.video_id=p.video_id
        AND a.account_id=p.account_id AND a.platform=p.platform AND a.business_date=p.business_date
        AND a.staging_status='confirmed' AND a.plan_id<>p.plan_id) other_plans
      FROM performance_snapshots p LEFT JOIN financial_metrics m USING(tenant_id,video_id,snapshot_id)
      WHERE p.tenant_id=? AND p.video_id=? AND p.snapshot_id=? AND p.staging_status='confirmed'
      AND p.window_kind='daily' AND p.attribution_level='exact_video'`).all(tenant,id,key)
    check(p.length===1,'UNCONFIRMED_METRICS')
    const row=p[0]
    conflict(!row.direction || row.direction==='debit' && row.money_status==='confirmed','LEDGER_MISMATCH')
    scope(row.account_id,row.platform)
    return row
  })
  const salesRows=salesSummaryIds.map(key=>{
    const s=db.prepare(`SELECT * FROM sales_quality_summaries JOIN short_links USING(tenant_id,video_id,short_link_id)
      WHERE tenant_id=? AND video_id=? AND summary_id=?`).get(tenant,id,key)
    check(s,'INVALID_SALES_REPORT')
    scope(s.account_id,s.platform)
    return s
  })
  const available=organicReportIds.length ? organicReports(ctx,id):[]
  const natural=organicReportIds.map(key=>{
    const row=available.find(item=>item.reportId===key)
    check(row,'INVALID_ORGANIC_REPORT')
    scope(row.accountId,row.platform)
    return row
  })
  const totals=summarize(plans,salesRows,natural)
  // Store a digest alongside the immutable selection, never raw financial records in the job input.
  const relaunchNotes=selection.snapshotIds?archiveReviews(ctx,id,plans):[]
  const scopeHash=sha256(JSON.stringify([plans.map(({other_plans,...p})=>p),salesRows,natural,...relaunchNotes.length?[relaunchNotes]:[]]))
  if(selection.scopeHash!==undefined)conflict(scopeHash===selection.scopeHash,'PROJECTION_CHANGED')
  return {plans,salesRows,natural,...totals,scopeHash,relaunchNotes}
}
