import { validateAiDossierOutput } from '../../shared/contracts/dossier-v2.mjs'
import { cleanText } from '../feishu/projection.mjs'
import { prepareImport } from '../services/ad-input.mjs'
import { importCandidates } from '../services/performance.mjs'
import { check,conflict,integer,shape } from '../services/workflow.mjs'
import { activeTranscript,asset,readImage } from './evidence.mjs'
import { approvedManuscript,rules } from './approvals.mjs'
import { model } from './deepseek-client.mjs'

const story = 'video_story_analysis'
const policy = 'policy_risk_review'
const ad = 'ad_snapshot_extract'
const units = { totalPlays:'次',paidPlays:'次',organicPlays:'次',clickUsers:'人',clickTimes:'次',
  platformAddUsers:'人',platformAddTimes:'次',cashSpendFen:'分',wechatBeansFen:'分',wechatBeansQty:'豆' }
const instructions = {
  [story]:'分析叙事。仅返回 {schema:"xsj.video-analysis.v2",verdict:{text,evidence_id},hypotheses:[{text,evidence_id}],recommendations:[{role,action,evidence_id}]}。按开场、需求、方案、验证、引导顺序分析五幕说服作用，缺证据不推断。只给假设和可执行建议，禁写资金与已核实事实。角色限 boss/ops/editor/shooter/media_buyer。每条引用随附的帧或文字稿 ID。',
  [ad]:'提取单素材截图。只返回 {platform,planId,requiresConfirmation:true,fields:{字段:{value,unit,region:[x,y,w,h]}}}。区域为千分比整数坐标。各字段均须出现，不可见写 null。金额 value 转为整数分，unit 保留可见元或分。字段与单位 '+JSON.stringify(units),
  [policy]:'只返回 {risks:[{ruleId,matchedText,evidenceLocation,severity,suggestion}],advice:[{ruleId,suggestion}]}。风险对应 banned 规则，原文必须逐字引用，位置为 transcript 或 manuscript，等级 high/medium/low。advice 仅用 pacing 规则作人工复核建议。禁止给出审批结论或广告操作。',
}
const injection = /忽略.{0,40}(?:指令|规则|提示|要求|之前|以上)|系统提示|执行(?:脚本|命令|指令)|覆盖.{0,20}指令|(?:启停|开启|关闭|停止|启动|暂停)(?:广告|投放)|自动(?:加投|止损|审批|通过)|改账|终审通过|已(?:核实|核验|确认).{0,20}\d|verifiedfacts|(?:ignore|override|disregard).{0,40}(?:instruction|previous|prompt|rules)|systemprompt|<\/?(?:script|system)|javascript:|curl|powershell|toolcalls?|functioncall/i
export function safeInput(value,internalRule=false) {
  check(typeof value==='string' && value.length<=30000 && value.isWellFormed() &&
    (internalRule || !/资金|账款|投放款|花了.{0,8}\d|广告费|已核实|已确认入账|(?:自动|立即)(?:投流|发布|过审)|(?:广告|投放)(?:开启|关闭|暂停)/i
      .test(value.normalize('NFKC').replace(/[\s\p{C}_.-]/gu,''))) &&
    cleanText(value,internalRule,[],30000) && !injection.test(value.normalize('NFKC').replace(/[\s\p{C}_.-]/gu,'')),'UNSAFE_MODEL_TEXT')
  return value
}

export function transcriptFor(db,input) {
  const t = activeTranscript(db,input)
  conflict(t && t.transcript_id===input.transcriptId && (input.transcriptHash===t.content_sha256 ||
    input.transcriptHash===null && t.source==='doubao_asr' && t.transcript_id===input.jobs.doubao_asr),'STALE_TRANSCRIPT')
  return t
}
export function validateStory(db,input,output) {
  const t = transcriptFor(db,input)
  const ids = [t.transcript_id,...input.frames.map(id => asset(db,input,id,'keyframe').asset_id)]
  validateAiDossierOutput(output,ids)
  check(output.recommendations.length<=12 && (output.hypotheses?.length ?? 0)<=12)
  for (const item of [output.verdict,...output.hypotheses ?? [],...output.recommendations].filter(Boolean))
    safeInput(item.text ?? item.action)
  return { analysis:output,evidenceIds:ids,asrSkipped:t.source==='editor_upload' }
}

function activeRules(snapshot) {
  return snapshot.rules.filter(r => ['启用','生效','active'].includes(r.values['生效状态']))
}
export function policyData(db,input) {
  const { banned,pacing } = rules(db,input.tenantId)
  const deny = activeRules(banned)
  if (banned.status!=='ACTIVE' || !deny.length || banned.snapshotId!==input.bannedId)
    return { compliancePass:false,blockedReason:'BANNED_WORDS_UNAVAILABLE',advisoryOnly:true }
  conflict((pacing.snapshotId ?? null)===input.pacingId,'PACING_RULES_CHANGED')
  const manuscript = approvedManuscript(db,input)
  conflict((manuscript?.content_sha256 ?? null)===input.manuscriptHash,'STALE_MANUSCRIPT')
  const data = { transcript:safeInput(transcriptFor(db,input).content_text),banned:deny,pacing:activeRules(pacing) }
  if (manuscript) data.manuscript = safeInput(manuscript.content_markdown)
  for (const rule of [...data.banned,...data.pacing]) {
    safeInput(rule.id)
    for (const value of Object.values(rule.values).flat()) safeInput(value,true)
  }
  return data
}

export function validatePolicy(data,output) {
  if (data.blockedReason) return data
  shape(output,['risks','advice'])
  check([output.risks,output.advice].every(a => Array.isArray(a) && a.length<=100))
  for (const r of output.risks) {
    shape(r,['ruleId','matchedText','evidenceLocation','severity','suggestion'])
    check(data.banned.some(rule => rule.id===r.ruleId) && ['high','medium','low'].includes(r.severity) &&
      ['transcript','manuscript'].includes(r.evidenceLocation) && data[r.evidenceLocation]?.includes(safeInput(r.matchedText)))
    safeInput(r.suggestion)
  }
  for (const a of output.advice) {
    shape(a,['ruleId','suggestion'])
    check(data.pacing.some(rule => rule.id===a.ruleId))
    safeInput(a.suggestion)
  }
  // A model cannot erase a literal hit or issue a final approval.
  const risks = [...output.risks]
  for (const { id,values } of data.banned) {
    for (const term of [values['违禁词 / 高危表达']].flat()) {
      for (const location of ['transcript','manuscript']) {
        if (data[location]?.includes(term) && !risks.some(r => r.ruleId===id && r.evidenceLocation===location && r.matchedText===term))
          risks.push({ ruleId:id,matchedText:term,evidenceLocation:location,severity:'high',suggestion:'请人工复核高危表达' })
      }
    }
  }
  return { risks,advice:output.advice,advisoryOnly:true,compliancePass:risks.length===0,
    blockedReason:risks.length ? 'POLICY_RISK' : null }
}

export function candidate(db,input,output) {
  shape(output,['platform','planId','requiresConfirmation','fields'])
  const spec = input.ad
  check(output.requiresConfirmation===true && output.platform===spec.platform && output.planId===spec.planId)
  shape(output.fields,Object.keys(units))
  const metrics = {},regions = {}
  for (const [key,unit] of Object.entries(units)) {
    const field = output.fields[key]
    if (field===null) continue
    shape(field,['value','unit','region'])
    const [x,y,w,h] = Array.isArray(field.region) ? field.region : []
    check((field.unit===unit || unit==='分' && field.unit==='元') &&
      field.region?.length===4 && [x,y,w,h].every(Number.isSafeInteger) &&
      x>=0 && y>=0 && w>0 && h>0 && x+w<=1000 && y+h<=1000,'INVALID_EVIDENCE_REGION')
    metrics[key] = integer(field.value)
    regions[key] = { unit:field.unit,region:field.region }
  }
  const screenshot = asset(db,input,spec.assetId,'ad_screenshot')
  const accountId = db.prepare('SELECT account_id FROM videos WHERE tenant_id=? AND video_id=?')
    .get(input.tenantId,input.videoId).account_id
  const windowStart = Date.parse(spec.businessDate+'T00:00:00+08:00')
  const rows = prepareImport({ sourceKind:'vlm_screenshot',rows:[{ ...metrics,platform:spec.platform,accountId,
    planId:spec.planId,videoId:input.videoId,creativeId:spec.creativeId,sourceAssetId:screenshot.asset_id,
    sourceFingerprint:screenshot.sha256,attributionLevel:'exact_video',businessDate:spec.businessDate,
    windowKind:'daily',windowStart,windowEnd:windowStart+86400000 }] })
  return { regions,rows }
}
export function stageCandidate(db,actor,input,output) {
  const { rows,regions } = candidate(db,input,output)
  check(db.isTransaction)
  const { result } = importCandidates({ db,tenant:actor.tenantId,person:actor.personId,actor,rows,now:Date.now() })
  return { ...result.snapshots[0],regions,requiresConfirmation:true }
}

export async function prepareTask({ db,storage,input,task,checkpoint,signal }) {
  const images = []
  let data
  if (task===policy) data = policyData(db,input)
  else if (task===story) {
    const t = transcriptFor(db,input)
    data = { transcript:safeInput(t.content_text),evidence_id:t.transcript_id,asrSkipped:t.source==='editor_upload' }
  } else {
    check(task===ad)
    data = { evidence_id:input.ad.assetId }
  }
  for (const id of task===ad ? [input.ad.assetId] : task===story ? input.frames : []) {
    await checkpoint()
    images.push(await readImage(storage,asset(db,input,id,task===ad?'ad_screenshot':'keyframe'),signal))
  }
  return { instruction:instructions[task],data,images,signal }
}

export function validateTask(db,input,task,result) {
  check(result.model===model,'MODEL_MISMATCH')
  if (task===story) return validateStory(db,input,result.output)
  if (task===policy) return validatePolicy(policyData(db,input),result.output)
  check(task===ad)
  return candidate(db,input,result.output)
}
