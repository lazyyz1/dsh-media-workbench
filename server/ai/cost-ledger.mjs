import { randomUUID } from 'node:crypto'
import { transaction } from '../db/connection.mjs'
import { audit } from '../auth/session-service.mjs'
import { objectPolicy } from '../auth/object-policy.mjs'
import { allowed,check,conflict,found,ids,integer,permit,receipt,shape } from '../services/workflow.mjs'

export const UNLIMITED_BUDGET_FEN = 9007199254740991
export const budgetMonth = (now=Date.now()) => new Date(now+28800000).toISOString().slice(0,7)
const budgetKey = 'tenant_id=? AND project_id=? AND budget_month=?'
const jobKey = 'tenant_id=? AND ai_job_id=?'
const budgetArgs = j => [j.tenant_id,j.project_id,j.budget_month]
export const actorOf = j => ({ tenantId:j.tenant_id,personId:j.person_id,employmentEpoch:j.employment_epoch,
  grantVersion:j.grant_version,authzVersion:j.authz_version })

function budgetScope(ctx,projectId,{ accountId,businessLine,budgetMonth:month }) {
  ids(projectId,businessLine,accountId)
  check(typeof month==='string' && /^20\d\d-(0[1-9]|1[0-2])$/.test(month))
  const scope = { scope:'project',projectId,accountId,businessLine }
  permit(ctx,scope,'video.create')
  permit(ctx,scope,'funds.write')
  return [ctx.tenant,projectId,month]
}
export function getProjectBudget(ctx,params) {
  const key = budgetScope(ctx,params.projectId,params)
  return found(ctx.db.prepare(`SELECT budget_fen budgetFen,reserved_fen reservedFen,settled_fen settledFen,
    version FROM project_budgets WHERE ${budgetKey}`).get(...key))
}

// Workflow writes run inside writeOperation's session-checked BEGIN IMMEDIATE.
export function setProjectBudget(ctx,{ projectId },body) {
  shape(body,['accountId','businessLine','budgetMonth','budgetFen','version'])
  const { budgetMonth:month,budgetFen,version } = body
  check(ctx.db.isTransaction)
  const key = budgetScope(ctx,projectId,body)
  integer(budgetFen)
  if (integer(version)===0) {
    conflict(ctx.db.prepare('INSERT OR IGNORE INTO project_budgets VALUES(?,?,?,?,0,0,1,?,?)')
      .run(...key,budgetFen,ctx.now,ctx.now).changes)
  } else {
    conflict(ctx.db.prepare(`UPDATE project_budgets SET budget_fen=?,version=version+1,updated_at=?
      WHERE ${budgetKey} AND version=? AND reserved_fen+settled_fen<=?`)
      .run(budgetFen,ctx.now,...key,version,budgetFen).changes)
  }
  return receipt(projectId,{ projectId,budgetMonth:month,version:version+1 })
}

export function insertApproval(ctx,video,month,{ task,estimatedFen,approvedLimitFen },id,hash) {
  const { db,tenant,person,now,actor } = ctx
  check(db.isTransaction && month===budgetMonth(now),'INVALID_BUDGET_MONTH')
  check(integer(estimatedFen,1)<=integer(approvedLimitFen,1),'APPROVAL_LIMIT_EXCEEDED')
  permit(ctx,{ videoId:video.video_id },'dossier.sync')
  permit(ctx,{ videoId:video.video_id },'funds.write')
  conflict(db.prepare('SELECT 1 FROM project_budgets WHERE '+budgetKey).get(tenant,video.project_id,month),'BUDGET_REQUIRED')
  const asr = task==='doubao_asr'
  db.prepare(`INSERT INTO ai_jobs(tenant_id,ai_job_id,project_id,budget_month,video_id,person_id,employment_epoch,
    grant_version,authz_version,video_version,idempotency_key,job_kind,provider,model_version,approved_by_person_id,
    approved_at,estimated_fen,approved_limit_fen,input_sha256,status,version,created_at,updated_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'APPROVED',1,?,?)`)
    .run(tenant,id,video.project_id,month,video.video_id,person,actor.employmentEpoch,actor.grantVersion,
      actor.authzVersion,video.version,ctx.key+'/'+task,asr?'asr':'ai',asr?'doubao':'deepseek',
      asr?'volc.seedasr.auc':'deepseek-flash',person,now,estimatedFen,approvedLimitFen,hash,now,now)
  audit(db,actor,'ai.approved',id,JSON.stringify({ task,inputHash:hash }),now)
}

export function assertLiveJob(db,j) {
  const grant = objectPolicy(db,actorOf(j),{ videoId:j.video_id,projectId:j.project_id })
  allowed(j.revoked_at===null && j.person_id===j.approved_by_person_id &&
    grant.allowedActions.includes('dossier.sync') && grant.allowedActions.includes('funds.write') &&
    db.prepare('SELECT 1 FROM videos WHERE tenant_id=? AND video_id=? AND version=?')
      .get(j.tenant_id,j.video_id,j.video_version))
}

export function createCostLedger(db,tenantId,clock=Date.now) {
  const get = id => found(db.prepare('SELECT * FROM ai_jobs WHERE '+jobKey).get(tenantId,id))
  const entry = (j,kind,amount) => db.prepare('INSERT INTO ai_cost_ledger VALUES(?,?,?,?,?,?,?,?)')
    .run(tenantId,randomUUID(),j.ai_job_id,kind,kind,kind==='release'?'credit':'debit',amount,clock())
  function move(j,status,requestId=j.provider_job_id) {
    const next = db.prepare(`UPDATE ai_jobs SET status=?,provider_job_id=?,updated_at=?,version=version+1
      WHERE ${jobKey} AND version=? AND status<>? RETURNING *`)
      .get(status,requestId,clock(),tenantId,j.ai_job_id,j.version,status)
    conflict(next,'JOB_STATE_CONFLICT')
    audit(db,actorOf(j),'ai.state',j.ai_job_id,status,clock())
    return next
  }
  function live(id,states) {
    const j = get(id)
    assertLiveJob(db,j)
    conflict(states.includes(j.status),'JOB_STATE_CONFLICT')
    return j
  }
  const reserve = id => transaction(db,() => {
    const j = live(id,['APPROVED','BUDGET_RESERVED'])
    if (j.status==='BUDGET_RESERVED') return j
    const n = integer(j.estimated_fen,1)
    conflict(n<=j.approved_limit_fen,'APPROVAL_LIMIT_EXCEEDED')
    conflict(j.budget_month===budgetMonth(clock()),'INVALID_BUDGET_MONTH')
    conflict(db.prepare(`UPDATE project_budgets SET reserved_fen=reserved_fen+?,updated_at=?,version=version+1
      WHERE ${budgetKey} AND budget_fen-settled_fen-reserved_fen>=?`).run(n,clock(),...budgetArgs(j),n).changes,
      'BUDGET_EXCEEDED')
    entry(j,'reserve',n)
    return move(j,'BUDGET_RESERVED')
  })
  // Only the caller receiving a fresh intent may submit. An existing intent is never a dispatch permit.
  const intent = id => transaction(db,() => {
    const j = live(id,['BUDGET_RESERVED'])
    conflict(j.budget_month===budgetMonth(clock()) && j.estimated_fen<=j.approved_limit_fen &&
      !j.provider_job_id && db.prepare(`SELECT 1 FROM ai_cost_ledger WHERE ${jobKey}
      AND entry_kind='reserve' AND amount_fen=?`).get(tenantId,id,j.estimated_fen),'INVALID_RESERVATION')
    return move(j,'SUBMIT_INTENT_RECORDED',randomUUID())
  })
  const submitted = id => transaction(db,() => move(live(id,['SUBMIT_INTENT_RECORDED']),'SUBMITTED'))
  const query = id => transaction(db,() => {
    let j = live(id,['SUBMIT_INTENT_RECORDED','SUBMITTED','SUBMIT_UNKNOWN','QUERYING','RECONCILIATION_REQUIRED'])
    if (j.status==='SUBMIT_INTENT_RECORDED') j = move(j,'SUBMIT_UNKNOWN')
    return j.status==='QUERYING' ? j : move(j,'QUERYING')
  })
  const uncertain = (id,lost=false) => transaction(db,() => {
    const j = get(id)
    if (lost && j.status==='SUBMIT_INTENT_RECORDED') return move(j,'SUBMIT_UNKNOWN')
    return ['SUBMIT_INTENT_RECORDED','SUBMITTED','SUBMIT_UNKNOWN','QUERYING'].includes(j.status)
      ? move(j,'RECONCILIATION_REQUIRED') : j
  })
  // Trusted billing evidence only. Never expose settlement as a browser operation.
  const settle = (id,bill,commit) => transaction(db,() => {
    let j = get(id)
    const { outcome,settledFen,requestId,confirmed } = bill
    const success = outcome==='SUCCEEDED'
    const unsent = ['APPROVED','BUDGET_RESERVED'].includes(j.status)
    conflict(confirmed===true && requestId===j.provider_job_id &&
      (success || ['FAILED','CANCELLED'].includes(outcome) && settledFen===0 && bill.uncharged===true)
      && (!unsent || outcome==='CANCELLED') && integer(settledFen)<=j.approved_limit_fen,'UNCONFIRMED_CHARGE')
    if (j.status==='SETTLED') {
      const prior = db.prepare("SELECT amount_fen FROM ai_cost_ledger WHERE "+jobKey+" AND entry_kind='settle'").get(tenantId,id)
      const terminal = db.prepare(`SELECT status FROM media_audit_events WHERE tenant_id=? AND object_id=?
        AND action='ai.settled'`).get(tenantId,id)
      conflict(terminal?.status===outcome && (success ? prior?.amount_fen===settledFen : !prior),'SETTLEMENT_CONFLICT')
      return j
    }
    const hold = db.prepare("SELECT amount_fen FROM ai_cost_ledger WHERE "+jobKey+" AND entry_kind='reserve'").get(tenantId,id)
    const reserved = hold?.amount_fen ?? 0
    conflict((reserved===j.estimated_fen || !hold && !j.provider_job_id && outcome==='CANCELLED')
      && (!success || !!j.provider_job_id),'INVALID_RESERVATION')
    if (j.status!==outcome) j = move(j,outcome)
    if (hold) {
      conflict(db.prepare(`UPDATE project_budgets SET reserved_fen=reserved_fen-?,settled_fen=settled_fen+?,
        version=version+1,updated_at=? WHERE ${budgetKey} AND reserved_fen>=?
        AND budget_fen-settled_fen-(reserved_fen-?)>=?`)
        .run(reserved,settledFen,clock(),...budgetArgs(j),reserved,reserved,settledFen).changes,'BUDGET_EXCEEDED')
      if (success) entry(j,'settle',settledFen)
      if (reserved>settledFen) entry(j,'release',reserved-settledFen)
    }
    if (commit) {
      assertLiveJob(db,j)
      conflict(success && !commit(j)?.then,'INVALID_RESULT_COMMIT')
    }
    audit(db,actorOf(j),'ai.settled',id,outcome,clock())
    return move(j,'SETTLED')
  })
  // Release unsent reservations stranded across a UTC+8 month boundary without external charges.
  const releaseExpiredMonth = id => transaction(db,() => {
    let j = get(id)
    conflict(j.status==='BUDGET_RESERVED' && !j.provider_job_id && j.budget_month!==budgetMonth(clock()),'JOB_STATE_CONFLICT')
    const hold = db.prepare("SELECT amount_fen FROM ai_cost_ledger WHERE "+jobKey+" AND entry_kind='reserve'").get(tenantId,id)
    const reserved = hold?.amount_fen ?? 0
    conflict(reserved===j.estimated_fen,'INVALID_RESERVATION')
    j = move(j,'CANCELLED')
    conflict(db.prepare(`UPDATE project_budgets SET reserved_fen=reserved_fen-?,version=version+1,updated_at=?
      WHERE ${budgetKey} AND reserved_fen>=?`).run(reserved,clock(),...budgetArgs(j),reserved).changes,'BUDGET_EXCEEDED')
    entry(j,'release',reserved)
    audit(db,actorOf(j),'ai.expired_month_released',id,'CANCELLED',clock())
    audit(db,actorOf(j),'ai.settled',id,'CANCELLED',clock())
    return move(j,'SETTLED')
  })
  return { get,reserve,intent,submitted,query,uncertain,settle,releaseExpiredMonth }
}

// Billing is a trusted, read-only dependency. Never interpret model JSON as a receipt.
export async function confirmCharge(readCharge,details,parent) {
  const controller = new AbortController()
  const signal = parent ? AbortSignal.any([controller.signal,parent]) : controller.signal
  let timer
  try {
    signal.throwIfAborted()
    const result = await Promise.race([readCharge({ ...details,signal }),new Promise((_,reject) => {
      timer = setTimeout(() => controller.abort(),10000)
      signal.addEventListener('abort',() => reject(new Error()),{ once:true })
    })])
    conflict(result?.confirmed===true && result.requestId===details.requestId,'UNCONFIRMED_CHARGE')
    return result
  } catch { throw new Error('CHARGE_PENDING') }
  finally { clearTimeout(timer) }
}
