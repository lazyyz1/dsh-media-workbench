import type { Script } from './model'

export type BusinessLine = 'B' | 'C' | 'unknown'
export type PublishPolicy = 'FOLLOW_EDITOR' | 'OPS_CENTRALIZED' | 'BY_ACCOUNT'
export const capabilities = ['运营复盘', '投放操作', '资金查看', '预算对账'] as const
export type Capability = (typeof capabilities)[number]
export type AssetGrant = {
  clipId: string
  publicAllowed: boolean
  adAllowed: boolean
  shareAllowed: boolean
  allowRemix: boolean
  recommendedForAds: boolean
  privacyChecked: boolean
  revokedAt?: string
  reason?: string
}
export type PublishTask = {
  id: string
  cardId: string
  clipId: string
  accountId: string
  assigneeId: string
  ownerType: 'editor' | 'ops' | 'account_rule' | 'manual' | 'legacy'
  status: 'pending' | 'awaiting_receipt' | 'platform_review' | 'published' | 'blocked' | 'canceled'
  policyVersion: number
  plannedAt?: string
  receiptId?: string
  blockedReason?: string
  submittedBy?: string
  submittedAt?: string
  createdAt: string
  updatedAt: string
  rowVersion: number
}
export type ScriptRevision = Script & {
  revision: number
  by?: string
  at?: string
  origin: '历史稿' | '导入' | '退改' | '修订' | '运营需求'
  feedback?: string
}
export type Correction = {
  from: string
  to: string
  oldKey: string
  newKey: string
  at: string
  by: string
}
export const windows = ['24h', '72h', '7d', 'total'] as const
export type OrganicSnapshot = {
  receiptId: string
  window: (typeof windows)[number]
  plays: number
  avgWatchSec?: number
  hold2s?: number
  hold3s?: number
  hold5s?: number
  finishRate?: number
  likes: number
  comments: number
  saves: number
  shares: number
  profileVisits?: number
  newFollows?: number
  organicAdds?: number
  commentHighlights: string[]
  observedAt: string
  source: string
}
export type AdAccount = {
  id: string
  name: string
  businessLine: BusinessLine
  ownerId: string
  publisherIds?: string[]
}
export type AdPlan = {
  id: string
  name: string
  accountId: string
  isMultiCreative: boolean
  status: 'active' | 'paused' | 'ended'
  createdAt?: string
  budgetFen?: number
  history?: { at: string; by: string; action: string; budgetFen?: number }[]
  restartLocked?: boolean
  lockReason?: string
}
export type PlanCreative = { planId: string; cardId: string; clipId: string; receiptId: string }
export type Counters = { spendFen: number; views: number; clicks: number; adds: number; impressions?: number }
export type AdSnapshot = Counters & {
  accountId: string
  planId: string
  observedAt: string
  counterScope: 'lifetime' | 'daily'
  source: string
  batchId: string
  baseline?: boolean
}
export type PatrolSession = {
  line?: string
  id: string
  period: '早' | '午' | '晚'
  planIds: string[]
  openedAt: string
  ownerId: string
}
export type PatrolRecord = {
  sessionId: string
  planId: string
  action: string
  checkedAt: string
  recheckAt?: string
}
export type BeanTransaction = {
  id: string
  accountId: string
  planId?: string
  qty: number
  type: '充值' | '消耗' | '冲正' | '赠送' | '退豆' | '到期失效' | '调增' | '调减'
  at: string
}
export type AcquisitionLink = {
  code: string
  taskId?: string
  receiptId?: string
  planId?: string
  parentCode?: string
  materialVersionId: string
  version: number
  status: 'reserved' | 'bound' | 'disabled'
  readonly offerSnapshot: Readonly<{ title: string; promise: string; version?: string; fileRef?: string }>
}
export type LeadRecord = {
  id: string
  customerId: string
  businessLine: BusinessLine
  code: string
  isSimulation: boolean
  relationType: '新增' | '重复' | '回流' | '转交'
  attributionLevel: 1 | 2 | 3 | 4 | 5 | 6 | 7
  enteredAt: string
  cutoff48hAt: string
  qualification48h: 'T' | 'F' | 'U'
  locked48hAt?: string
  nonTargetReason?: string
  painQuote?: string
  originalCode?: string
  evidence?: string
  verifiedAt?: string
  corrections?: { at: string; by: string; before: string; after: string; basis: string }[]
  supplements?: { at: string; by: string; decision: 'T' | 'F'; reason: string }[]
}
export type PaymentTransaction = {
  leadId: string
  amountFen: number
  type: '收款' | '退款' | '升单'
  voucherNo: string
  monthState: '待核对' | '部门复核' | '财务确认' | '已确认' | '已锁定'
  confirmedAt?: string
  at: string
}
export type Evidence = {
  cardId: string
  clipId: string
  startMs: number
  endMs?: number
  frameKey?: string
  transcriptId?: string
}
export const facts = {
  fact: '观察事实',
  metric: '数据事实',
  judgment: '分析判断',
  hypothesis: '待验证假设',
  verified: '已验证结论',
}
export type Segment = Evidence & {
  id: string
  endMs: number
  subject: string
  role: string
  progression: string
  shot: string
  speech: string
  technique: string
  mark: '高光' | '筛人' | '踩坑' | '转化'
  factKind: keyof typeof facts
}
export type VideoBreakdown = {
  cardId: string
  clipId: string
  fourLines: [string, string, string, string]
  lineEvidence?: string[]
  segments: Segment[]
  visualCraft: string
  // Original and shooting scripts reference scriptVersions. Actual posts reference receipts.
  copyCraft: {
    originalRevision?: number
    shootingRevision?: number
    transcript: string
    subtitles: string
    receiptIds: string[]
    hook: string
    argument: string
    audience: string
    cta: string
  }
  editCraft: string
  missingNotes: string
}
export type DossierRetro = {
  cardId: string
  clipId: string
  verdict: string
  oneLineSummary: string
  evidenceBasis: string
  nextVerify: string
  causes: string[]
  reusablePractices: { practice: string; scenario: string; boundary: string }[]
  improvements: string[]
  sampleTag: 'hit' | 'pitfall' | null
  depth: 'auto' | 'quick' | 'deep' | 'verified'
  updatedAt?: string
  updatedBy?: string
}
export type CreativeRequest = {
  id: string
  kind: 'remix' | 'painpoint' | 'stock'
  businessLine: BusinessLine
  parentCardId?: string
  parentClipId?: string
  singleVariable?: string
  evidenceRef?: Evidence
  safeBrief: string
  status: 'submitted' | 'accepted' | 'closed'
  createdCardId?: string
  sourceLeadId?: string
}
export type Line = 'B' | 'C'
export type Threshold = { plays: number; targetPct: number; minimum: number; wasteFen: number; stock: number }
export type MediaData = {
  adFeedback?: {
    id: string
    by: string
    at: string
    title: string
    action: string
    message: string
    plan?: string
    cardId?: string
    version?: string
    result?: string
    closed?: boolean
  }[]
  rules?: Partial<Record<Line, Threshold>>
  forwards?: { receiptId: string; by: string; at: string }[]
  imports?: {
    batchId: string
    type: string
    by: string
    at: string
    accepted: number
    skipped: number
    issues: string[]
  }[]
  organic: OrganicSnapshot[]
  adAccounts: AdAccount[]
  plans: AdPlan[]
  creatives: PlanCreative[]
  snapshots: AdSnapshot[]
  patrols: PatrolSession[]
  patrolRecords: PatrolRecord[]
  beans: BeanTransaction[]
  links: AcquisitionLink[]
  leads: LeadRecord[]
  payments: PaymentTransaction[]
  breakdowns: VideoBreakdown[]
  retros: DossierRetro[]
  requests: CreativeRequest[]
}
export const emptyMedia = (): MediaData => ({
  organic: [],
  adAccounts: [],
  plans: [],
  creatives: [],
  snapshots: [],
  patrols: [],
  patrolRecords: [],
  beans: [],
  links: [],
  leads: [],
  payments: [],
  breakdowns: [],
  retros: [],
  requests: [],
})
