export const sections = Object.freeze([
  'performance', 'story', 'craft', 'next_video', 'sales_and_derivatives', 'transcript_and_evidence',
])

export const anchors = Object.freeze([
  'top.verdict', 'top.kpi.slot1', 'top.kpi.slot2', 'top.kpi.slot3', 'top.kpi.slot4', 'top.identity',
  'sec1.chart', 'sec1.funnel', 'sec1.profile', 'sec2.frames', 'sec2.story', 'sec3.craft',
  'sec4.formula', 'sec4.actions', 'sec5.sales', 'sec5.derivatives',
  'sec6.transcript', 'sec6.evidence', 'sec6.workflow', 'protected.boss_note',
].map(id => Object.freeze({ id, immutable: id === 'protected.boss_note' })))

function template(mode, metrics, omit) {
  const writable = anchors.filter(a => !a.immutable && !omit.includes(a.id)).map(a => a.id)
  return Object.freeze({ mode, sections, metrics: Object.freeze(metrics), writable: Object.freeze(writable) })
}
export const templates = Object.freeze({
  organic: template('organic', ['organicPlays', 'retentionPct', 'completionPct', 'shares'],
    []),
  paid: template('paid', ['spendFen', 'paidPlays', 'clickPeople', 'clickCount', 'addPeople',
    'costPerAddedFen', 'clickedToAddedPct', 'addsPer100ClicksPct', 'addsPer10kPaid',
    'cpmYuan', 'idleSpendPct', 'leadYieldPct'], []),
})

const roles = new Set(['boss', 'ops', 'editor', 'shooter', 'media_buyer'])
const sensitiveRaw = /(?:@|(?<!\d)(?:0(?:10|2\d|[3-9]\d{2})(?:[\s.-]?\d{7,8}|[\s.-]?\d{3,4}[\s.-]?\d{4})|[48]00[\s.-]?\d{3}[\s.-]?\d{4})(?!\d)|联系方式|联系我|手机号?|电话|企微号|微信号|(?:加微信?|wechat|weixin)\s*[:：=]?\s*[a-z0-9_-]{4,}|邮箱|提取码|取件码|访问码|密码|口令|pass(?:word|code)|pwd|wxid|(?:https?|ftp):|www\.|feishu\.|larksuite\.|二维码|qq号?)/i
const sensitiveCompact = /(?:1[3-9]\d{9}|联系方式|联系我|手机号?|电话|企微号|微信号|邮箱|提取码|取件码|访问码|密码|口令|pass(?:word|code)|pwd|wxid|(?:https?|ftp):|www\.|feishu\.|larksuite\.|二维码|qq号?)/i
function safeText(value) {
  if (typeof value !== 'string' || value.length > 2000) throw new TypeError('Invalid analysis text')
  const normalized = value.normalize('NFKC').replace(/[\p{Cf}\p{Cc}\s.()\-_/]/gu, '')
  if (!normalized || sensitiveRaw.test(value.normalize('NFKC')) || sensitiveCompact.test(normalized))
    throw new Error('Sensitive or empty text')
}

function shape(object, required, optional = []) {
  if (!object || Object.getPrototypeOf(object) !== Object.prototype
      || required.some(key => !Object.hasOwn(object, key))
      || Object.keys(object).some(key => !required.includes(key) && !optional.includes(key)))
    throw new Error('Unexpected analysis fields')
}

export function validateAiAnalysisOutput(output, allowedEvidenceIds) {
  shape(output, ['schema', 'recommendations'], ['hypotheses', 'verdict'])
  if (output.schema !== 'xsj.video-analysis.v2') throw new Error('Invalid schema')
  if (!(allowedEvidenceIds instanceof Set || Array.isArray(allowedEvidenceIds))) throw new TypeError('Evidence list required')
  const allowed = new Set(allowedEvidenceIds)
  function checkEvidence(item) {
    if (typeof item.evidence_id!=='string' || !/^[A-Za-z0-9_-]{1,128}$/.test(item.evidence_id) || !allowed.has(item.evidence_id))
      throw new Error('Unknown evidence')
    safeText(item.evidence_id)
  }
  function observation(item) {
    shape(item, ['text', 'evidence_id'])
    checkEvidence(item)
    safeText(item.text)
  }
  if (Object.hasOwn(output, 'verdict')) observation(output.verdict)
  if (Object.hasOwn(output, 'hypotheses')) {
    if (!Array.isArray(output.hypotheses)) throw new Error('Invalid hypotheses')
    for (const item of output.hypotheses) observation(item)
  }
  if (!Array.isArray(output.recommendations) || !output.recommendations.length) throw new Error('Missing recommendations')
  for (const item of output.recommendations) {
    shape(item, ['role', 'action', 'evidence_id'])
    checkEvidence(item)
    if (!roles.has(item.role)) throw new Error('Unknown role')
    safeText(item.action)
  }
  return true
}

export const validateAiDossierOutput = validateAiAnalysisOutput

// Curated phrases only. Free-form customer text, even inside a permitted key, never crosses this boundary.
const writingCopy = Object.freeze({
  question: '用一个问题开场', contrast: '对比前后变化', demonstration: '展示具体步骤',
  example: '举一个匿名例子', summary: '归纳要点', next_step: '给出一个可执行的下一步',
})
export function buildExternalWritingBrief(dossier) {
  const { videoId, skeleton } = dossier
  if (typeof videoId !== 'string' || !/^(?:[A-Z]{2,12}-[A-Z0-9]{2,12}|TEST-(?:DZ|TG|SS)-\d{6})-\d{2,6}$/.test(videoId))
    throw new Error('Invalid reference')
  if (sensitiveRaw.test(videoId) || sensitiveCompact.test(videoId.replace(/-/g, ''))) throw new Error('Sensitive reference')
  if (!Array.isArray(skeleton) || skeleton.length > 16) throw new Error('Invalid skeleton')
  const steps = skeleton.filter(key => typeof key === 'string' && Object.hasOwn(writingCopy, key))
    .map(key => writingCopy[key])
  return {
    referenceId: videoId,
    skeleton: steps,
    reminders: ['参考编号只放在稿件元数据中，禁止读入口播。', '仅借鉴结构，另写原创内容，不披露个人信息，不虚构效果。'],
  }
}
