// Deterministic server-side conservative cost estimation (integer fen).
// Removes manual fen/yuan guesswork from business users while preserving hard monthly budget enforcement.

export const PRICING_POLICY_VERSION = 'v1-2026-12-22'

const RATES = Object.freeze({
  video_story_analysis: { baseEstimatedFen: 4, baseLimitFen: 10 },
  policy_risk_review: { baseEstimatedFen: 2, baseLimitFen: 6 },
  campaign_review_v1: { baseEstimatedFen: 5, baseLimitFen: 12 },
  doubao_asr: { baseEstimatedFen: 8, baseLimitFen: 20 },
})

export function estimateTaskBill(task, { transcriptChars = 0, durationMs = 0, planCount = 0 } = {}) {
  const rate = RATES[task]
  if (!rate) throw new Error('UNKNOWN_PRICING_TASK')
  let extra = 0
  if (task === 'video_story_analysis' || task === 'policy_risk_review') {
    extra = Math.min(6, Math.floor(Math.max(0, transcriptChars) / 4000))
  } else if (task === 'campaign_review_v1') {
    extra = Math.min(8, Math.floor(Math.max(0, planCount) / 4))
  } else if (task === 'doubao_asr') {
    extra = Math.min(30, Math.floor(Math.max(0, durationMs) / 60000) * 3)
  }
  const baseEstimated = rate.baseEstimatedFen + extra
  const approvedLimitFen = Math.max(rate.baseLimitFen + extra * 2, baseEstimated * 2)
  // Reserve the worst-case approved limit atomically so concurrent review runs
  // can never overshoot the monthly budget; settlement refunds the unused delta.
  return { task, estimatedFen: approvedLimitFen, approvedLimitFen }
}

export function estimateRunBills(tasks, metrics = {}) {
  const bills = tasks.map(task => estimateTaskBill(task, metrics))
  const estimatedTotalFen = bills.reduce((sum, b) => sum + b.estimatedFen, 0)
  const approvedLimitTotalFen = bills.reduce((sum, b) => sum + b.approvedLimitFen, 0)
  return { policyVersion: PRICING_POLICY_VERSION, bills, estimatedTotalFen, approvedLimitTotalFen }
}
