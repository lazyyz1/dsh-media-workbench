import { parseTranscript } from '../../shared/parsers/transcript.mjs'
import { boundedPost,credential } from './transport.mjs'
import { createCostLedger,confirmCharge,actorOf } from './cost-ledger.mjs'
import { audit } from '../auth/session-service.mjs'
import { activeTranscript,currentCut,paidScope } from './evidence.mjs'
import { safeInput } from './tasks.mjs'
import { check,conflict } from '../services/workflow.mjs'

const endpoint = 'https://openspeech.bytedance.com/api/v3/auc/bigmodel/'
const resource = 'volc.seedasr.auc'
const skipped = () => ({ skipped:true,reason:'editor_upload_present' })
export function createDoubaoAsr({ env={},transport=globalThis.fetch,timeoutMs=15000,source }={}) {
  const key = credential(env,'ASR')
  const post = boundedPost(transport,timeoutMs,2*1024**2)
  async function call(operation,id,payload,signal) {
    const response = await post(endpoint+operation,{ 'X-Api-Key':key,'X-Api-Resource-Id':resource,
      'X-Api-Request-Id':id,...operation==='submit' && { 'X-Api-Sequence':'-1' } },payload,signal)
    const code = response.headers.get('X-Api-Status-Code')
    if (operation==='query' && ['20000001','20000002'].includes(code)) throw new Error('ASR_PENDING')
    if (code!=='20000000') throw new Error('ASR_UNKNOWN')
    return response.body
  }
  return Object.freeze({ enabled:!!key,async run({ db,input,checkpoint,signal,readCharge }) {
    const existing = activeTranscript(db,input)
    if (existing?.source==='editor_upload') return skipped()
    if (existing) return { skipped:true,reason:'transcript_present' }
    if (!key || !source) throw new Error('ASR_DISABLED')
    const ledger = createCostLedger(db,input.tenantId)
    const id = input.jobs.doubao_asr
    let j = ledger.get(id)
    const validate = () => {
      j = ledger.get(id)
      const scope = paidScope(db,j,'doubao_asr')
      check(j.job_kind==='asr' && j.model_version===resource && j.provider==='doubao' &&
        scope.audioId===input.audioId && input.cutVersionId===scope.cutVersionId && scope.videoId===input.videoId)
      conflict(!activeTranscript(db,scope),'TRANSCRIPT_PRESENT')
    }
    try {
      await checkpoint()
      validate()
      if (['APPROVED','BUDGET_RESERVED'].includes(j.status)) {
        ledger.reserve(id)
        await checkpoint()
        validate()
        j = ledger.intent(id)
        const requestId = j.provider_job_id
        try {
          const url = source.issue(j.tenant_id,id,requestId)
          await call('submit',requestId,{ user:{ uid:requestId },audio:{ url,format:'m4a' },
            request:{ model_name:'bigmodel',enable_itn:true,enable_punc:true } },signal)
        } catch {
          ledger.uncertain(id,true)
          throw new Error('SUBMIT_UNKNOWN')
        }
        ledger.submitted(id)
      }
      await checkpoint()
      validate()
      const requestId = ledger.query(id).provider_job_id
      const result = await call('query',requestId,{},signal)
      await checkpoint()
      validate()
      const { source:video } = currentCut(db,input)
      const duration = result?.audio_info?.duration
      check(Number.isSafeInteger(duration) && duration>0 && Math.abs(video.duration_ms-duration)<=500,'ASR_DURATION_MISMATCH')
      const text = parseTranscript('txt',safeInput(result.result?.text))
      const bill = await confirmCharge(readCharge,{ requestId,jobId:id,model:resource,durationMs:duration },signal)
      await checkpoint()
      validate()
      if (bill.outcome!=='SUCCEEDED') {
        ledger.settle(id,bill)
        throw new Error('TASK_NOT_COMPLETED')
      }
      ledger.settle(id,bill,job => {
        validate()
        db.prepare(`INSERT INTO transcript_assets VALUES(?,?,?,?,'doubao_asr','txt',NULL,?,?,?,NULL,1,?)`)
          .run(input.tenantId,id,input.videoId,input.cutVersionId,text.contentText,JSON.stringify(text.segments),
            text.contentSha256,Date.now())
        audit(db,actorOf(job),'asr.result',id,JSON.stringify({ model:resource,audioId:input.audioId,
          durationMs:duration,contentHash:text.contentSha256,cutVersionId:input.cutVersionId }),Date.now())
      })
      return { skipped:false,transcriptId:id }
    } catch (error) {
      if (!['SUBMIT_UNKNOWN','ASR_PENDING'].includes(error.message)) ledger.uncertain(id)
      throw new Error(['SUBMIT_UNKNOWN','ASR_PENDING','JOB_FORBIDDEN'].includes(error.message) ? error.message : 'ASR_RECONCILIATION')
    }
  } })
}
