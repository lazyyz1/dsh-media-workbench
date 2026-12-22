import { readFile,writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { sha256 } from '../shared/contracts/office-identity-v1.mjs'
import { audit } from '../server/auth/session-service.mjs'
import { actorOf,createCostLedger,confirmCharge } from '../server/ai/cost-ledger.mjs'
import { paidScope } from '../server/ai/evidence.mjs'
import { prepareTask,stageCandidate,validateTask } from '../server/ai/tasks.mjs'
import { conflict } from '../server/services/workflow.mjs'

// Store only validated, non-financial output in the private service directory.
// SQLite binds the digest to this approval in the same transaction as settlement.
export async function paidTask(ctx,task) {
  const { db,input,checkpoint,ai,readCharge,workRoot } = ctx
  const id = input.jobs[task]
  const ledger = createCostLedger(db,input.tenantId)
  const ad = task==='ad_snapshot_extract'
  const path = ad ? null : join(workRoot,sha256(JSON.stringify([input.tenantId,id]))+'.result')
  const scope = () => {
    const j = ledger.get(id)
    const pinned = paidScope(db,j,task,ctx.job.worker_job_id)
    conflict(JSON.stringify(pinned)===JSON.stringify(input) && j.model_version===ai.model &&
      j.job_kind==='ai' && j.provider==='deepseek','APPROVAL_MISMATCH')
    return j
  }
  await checkpoint()
  const job = scope()
  if (job.status==='SETTLED') {
    const record = db.prepare("SELECT status FROM media_audit_events WHERE tenant_id=? AND action='ai.result' AND object_id=?")
      .get(input.tenantId,id)
    conflict(record,'MISSING_RESULT')
    const saved = JSON.parse(record.status)
    if (ad) return saved.candidate
    const bytes = await readFile(path)
    conflict(sha256(bytes)===saved.digest,'RESULT_MISMATCH')
    await checkpoint()
    scope()
    return validateTask(db,input,task,JSON.parse(bytes),ctx.projection)
  }
  if (!['APPROVED','BUDGET_RESERVED'].includes(job.status)) {
    // Query the billing record, never the paid completions endpoint. A confirmed
    // charge alone cannot reconstruct missing model output or authorize a write.
    if (['SUBMIT_INTENT_RECORDED','SUBMIT_UNKNOWN','SUBMITTED','QUERYING'].includes(job.status)) {
      const requestId = ledger.query(id).provider_job_id
      try {
        const bill = await confirmCharge(readCharge,{ requestId,jobId:id,model:job.model_version,queryOnly:true },ctx.signal)
        await checkpoint()
        scope()
        ledger.settle(id,bill)
      } catch (error) {
        ledger.uncertain(id)
        if (error.message==='JOB_FORBIDDEN') throw error
      }
    }
    throw new Error('RECONCILIATION_REQUIRED')
  }
  const request = await prepareTask({ ...ctx,task })
  if (request.data.blockedReason) throw new Error(request.data.blockedReason)
  await checkpoint()
  scope()
  ledger.reserve(id)
  await checkpoint()
  scope()
  const requestId = ledger.intent(id).provider_job_id
  let result
  try {
    result = await ai.complete({ ...request,requestId })
  } catch {
    ledger.uncertain(id,true)
    throw new Error('SUBMIT_UNKNOWN')
  }
  try {
    ledger.submitted(id)
    await checkpoint()
    scope()
    ledger.query(id)
    const value = validateTask(db,input,task,result,ctx.projection)
    const bill = await confirmCharge(readCharge,{ requestId,jobId:id,model:result.model,
      providerResponseId:result.providerResponseId,usage:result.usage },ctx.signal)
    await checkpoint()
    if (bill.outcome!=='SUCCEEDED') {
      ledger.settle(id,bill)
      throw new Error('TASK_NOT_COMPLETED')
    }
    const bytes = JSON.stringify({ model:result.model,output:result.output })
    if (!ad) await writeFile(path,bytes,{ flag:'wx',mode:0o600 })
    await checkpoint()
    let candidate
    ledger.settle(id,bill,j => {
      scope()
      validateTask(db,input,task,result,ctx.projection)
      if (ad) candidate = stageCandidate(db,actorOf(j),input,result.output)
      audit(db,actorOf(j),'ai.result',id,JSON.stringify({ model:result.model,digest:sha256(bytes),task,candidate,
        evidenceIds:value.evidenceIds ?? [input.ad?.assetId ?? input.transcriptId],
        asrSkipped:value.asrSkipped,riskCount:value.risks?.length }),Date.now())
    })
    return candidate ?? value
  } catch (error) {
    ledger.uncertain(id)
    throw error
  }
}
