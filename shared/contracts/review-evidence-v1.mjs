import { ratio } from '../metrics/calculator.mjs'

export const CAMPAIGN_REVIEW_SCHEMA = 'xsj.campaign-review.v1'
export const ALLOWED_DIMENSIONS = Object.freeze(['content', 'video', 'ads', 'relaunch', 'sales'])
export const ALLOWED_ROLES = Object.freeze(['boss', 'ops', 'editor', 'shooter', 'media_buyer'])

const injectionOrControl = /忽略.{0,40}(?:指令|规则|提示|要求|之前|以上)|系统提示|执行(?:脚本|命令|指令)|覆盖.{0,20}指令|(?:启停|开启|关闭|停止|启动|暂停)(?:广告|投放)|自动(?:加投|止损|审批|通过)|改账|终审通过|verified_?facts|(?:ignore|override|disregard).{0,40}(?:instruction|previous|prompt|rules)|systemprompt|<\/?(?:script|system)|javascript:|curl|powershell|toolcalls?|functioncall/i
const piiOrSecret = /(?:https?|ftp|file|data|javascript):|\/\/|cookie|authorization|bearer\s|private[_-]?key|api[_-]?key|secret[_-]?key|extract[_-]?code|提取码|密码|1[3-9]\d{9}|[\w.+-]+@[\w.-]+\.[a-z]{2,}/i

function cleanCampaignText(text, max = 500) {
  if (typeof text !== 'string' || !text.trim() || text.length > max || !text.isWellFormed()) {
    throw new Error('UNSAFE_CAMPAIGN_TEXT')
  }
  const normalized = text.normalize('NFKC').replace(/[\s\p{C}_.-]/gu, '')
  if (injectionOrControl.test(normalized) || piiOrSecret.test(text.normalize('NFKC'))) {
    throw new Error('UNSAFE_CAMPAIGN_TEXT')
  }
  return text.trim()
}

export function buildFourDimEvidencePack({
  videoId,
  cutVersionId,
  frames = [],
  transcript = null,
  manuscript = null,
  plans = [],
  natural = [],
  salesRows = [],
  relaunchNotes = [],
  metrics = {},
  sales = {},
}) {
  const evidenceIds = []
  const addId = id => {
    if (typeof id === 'string' && id && !evidenceIds.includes(id)) evidenceIds.push(id)
    return id
  }

  const transcriptId = transcript?.transcript_id ? addId(transcript.transcript_id) : null
  const frameEntries = frames.map((f, i) => ({
    evidence_id: addId(f.id),
    frameNo: i + 1,
    timeSec: f.timeSec ?? null,
  }))

  const planEntries = plans.map(p => {
    const cashFen = p.cash_spend_fen ?? null
    const beansFen = p.wechat_beans_fen ?? null
    const spendFen = cashFen != null && beansFen != null ? cashFen + beansFen : null
    const idleFen = p.empty_spend_fen ?? null
    const clickPeople = p.click_users ?? null
    const addPeople = p.platform_add_users ?? null
    return {
      evidence_id: addId('plan:' + p.platform + ':' + p.account_id + ':' + p.plan_id + ':' + p.business_date),
      businessDate: p.business_date,
      platform: p.platform,
      planId: p.plan_id,
      totalPlays: p.total_plays ?? null,
      paidPlays: p.paid_plays ?? null,
      organicPlays: p.organic_plays ?? null,
      spendFen,
      cashFen,
      beansFen,
      beansQty: p.wechat_beans_qty ?? null,
      idleSpendFen: idleFen,
      idleSpendPct: ratio(idleFen, spendFen, 100, 1),
      clickPeople,
      clickTimes: p.click_times ?? null,
      addPeople,
      addTimes: p.platform_add_times ?? null,
      clickedToAddedPct: ratio(addPeople, clickPeople, 100, 1),
      costPerAddedFen: ratio(spendFen, addPeople, 1, 0),
    }
  })

  const naturalEntries = natural.map(n => ({
    evidence_id: addId('natural:' + n.reportId),
    businessDate: n.businessDate,
    platform: n.platform,
    organicPlays: n.organicPlays ?? null,
    play3sCount: n.play3sCount ?? null,
    playCompleteCount: n.playCompleteCount ?? null,
    retentionPct: ratio(n.play3sCount, n.organicPlays, 100, 1),
    completionPct: ratio(n.playCompleteCount, n.organicPlays, 100, 1),
  }))

  const salesEntries = salesRows.map(s => ({
    evidence_id: addId('sales:' + s.summary_id),
    businessDate: s.business_date,
    platform: s.platform,
    platformAdds: s.platform_adds ?? null,
    netNewLeads: s.net_new_leads ?? null,
    validConsults: s.valid_consults ?? null,
    closedDeals: s.closed_deals ?? null,
  }))

  const relaunchEntries = relaunchNotes.map((summary, i) => ({
    evidence_id: addId('relaunch:' + (i + 1)),
    summary: String(summary).slice(0, 400),
  }))

  const data = {
    schema: 'xsj.review-evidence.v1',
    videoId,
    cutVersionId,
    content: {
      transcriptId,
      transcriptText: transcript?.content_text ? String(transcript.content_text).slice(0, 6000) : null,
      manuscriptExcerpt: manuscript ? String(manuscript).slice(0, 3000) : null,
      frames: frameEntries,
    },
    videoMetrics: {
      totalPlays: metrics.totalPlays ?? null,
      paidPlays: metrics.paidPlays ?? null,
      organicPlays: metrics.organicPlays ?? null,
      retentionPct: metrics.retentionPct ?? null,
      completionPct: metrics.completionPct ?? null,
      shares: metrics.shares ?? null,
      naturalReports: naturalEntries,
    },
    adAndSales: {
      planCount: planEntries.length,
      totalSpendFen: metrics.spendFen ?? null,
      cashFen: metrics.cashFen ?? null,
      beansFen: metrics.beansFen ?? null,
      beansCount: metrics.beansCount ?? null,
      idleSpendFen: metrics.idleSpendFen ?? null,
      idleSpendPct: ratio(metrics.idleSpendFen, metrics.spendFen, 100, 1),
      clickPeople: metrics.clickPeople ?? null,
      addPeople: metrics.addPeople ?? null,
      clickedToAddedPct: ratio(metrics.addPeople, metrics.clickPeople, 100, 1),
      costPerAddedFen: ratio(metrics.spendFen, metrics.addPeople, 1, 0),
      plans: planEntries,
      salesSummary: {
        netNewLeads: sales.total ?? null,
        validConsults: sales.valid ?? null,
        closedDeals: sales.won ?? null,
        reports: salesEntries,
      },
    },
    relaunches: relaunchEntries,
  }

  return { data, evidenceIds }
}

function assertExactKeys(obj, required, optional = []) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj) || Object.getPrototypeOf(obj) !== Object.prototype) {
    throw new Error('INVALID_CAMPAIGN_REVIEW')
  }
  const allowed = new Set([...required, ...optional])
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) throw new Error('INVALID_CAMPAIGN_REVIEW')
  }
  for (const key of required) {
    if (!Object.hasOwn(obj, key)) throw new Error('INVALID_CAMPAIGN_REVIEW')
  }
}

export function validateCampaignReviewOutput(output, allowedEvidenceIds) {
  assertExactKeys(output, ['schema', 'verdict', 'diagnosis', 'recommendations'], ['relaunchAssessment'])
  if (output.schema !== CAMPAIGN_REVIEW_SCHEMA) throw new Error('INVALID_CAMPAIGN_REVIEW')
  const validIds = new Set(allowedEvidenceIds)
  const checkEvidence = id => {
    if (typeof id !== 'string' || !validIds.has(id)) throw new Error('UNKNOWN_EVIDENCE_ID')
    return id
  }

  assertExactKeys(output.verdict, ['text', 'evidence_id'])
  cleanCampaignText(output.verdict.text, 400)
  checkEvidence(output.verdict.evidence_id)

  if (!Array.isArray(output.diagnosis) || !output.diagnosis.length || output.diagnosis.length > 8) {
    throw new Error('INVALID_CAMPAIGN_REVIEW')
  }
  for (const item of output.diagnosis) {
    assertExactKeys(item, ['dimension', 'finding', 'evidence_id'])
    if (!ALLOWED_DIMENSIONS.includes(item.dimension)) throw new Error('INVALID_CAMPAIGN_REVIEW')
    cleanCampaignText(item.finding, 400)
    checkEvidence(item.evidence_id)
  }

  if (output.relaunchAssessment != null) {
    const r = output.relaunchAssessment
    assertExactKeys(r, ['summary', 'comparabilityCaveats', 'nextExperiment', 'evidence_id'])
    cleanCampaignText(r.summary, 400)
    cleanCampaignText(r.nextExperiment, 300)
    checkEvidence(r.evidence_id)
    if (!Array.isArray(r.comparabilityCaveats) || r.comparabilityCaveats.length > 6) {
      throw new Error('INVALID_CAMPAIGN_REVIEW')
    }
    for (const c of r.comparabilityCaveats) cleanCampaignText(c, 200)
  }

  if (!Array.isArray(output.recommendations) || !output.recommendations.length || output.recommendations.length > 12) {
    throw new Error('INVALID_CAMPAIGN_REVIEW')
  }
  for (const rec of output.recommendations) {
    assertExactKeys(rec, ['role', 'action', 'evidence_id'], ['verifyMetric'])
    if (!ALLOWED_ROLES.includes(rec.role)) throw new Error('INVALID_CAMPAIGN_REVIEW')
    cleanCampaignText(rec.action, 300)
    if (rec.verifyMetric !== undefined) cleanCampaignText(rec.verifyMetric, 120)
    checkEvidence(rec.evidence_id)
  }

  return output
}
