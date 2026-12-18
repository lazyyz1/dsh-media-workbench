import {
  uid,
  receiptsFor,
  master,
  type DB,
  type AdPlan,
  type AdAccount,
  type Line,
  type BusinessLine,
  type Threshold,
  type BeanTransaction,
  type PaymentTransaction,
  type PatrolSession,
  type LeadRecord,
  type AcquisitionLink,
} from './model'
import { adEligible, mayRestart, issueCode, activeTasks, publicAllowed } from './publishing'
import { official, difference, netLeads, quality, units, cutoff48h, consumed } from './metrics'
import { safeText } from './projection'

export const nowISO = () => new Date().toISOString()
export const dateCN = (at: string | number = Date.now()) =>
  new Date(+new Date(at) + 28800000).toISOString().slice(0, 10)
export const localTime = (at: string | number = Date.now()) =>
  new Date(+new Date(at) + 28800000).toISOString().slice(0, 16)
export const money = (fen?: number | null) =>
  fen == null
    ? '—'
    : '¥' + (fen / 100).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
export const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) + '%' : '—')
export function integer(v: string) {
  if (!/^\d+$/.test(v.trim()) || !units(+v)) throw Error('请填写非负整数')
  return +v
}
export function fen(v: string) {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(v.trim())
  if (!match) throw Error('请填写非负金额，最多两位小数')
  return integer(match[1] + (match[2] || '').padEnd(2, '0'))
}
export function rulesFor(db: DB, line: BusinessLine): Threshold {
  const key: Line = line === 'C' ? 'C' : 'B'
  return (
    db.media.rules?.[key] || {
      plays: key === 'B' ? 15000 : 10000,
      targetPct: key === 'B' ? 50 : 40,
      minimum: 5,
      wasteFen: key === 'B' ? 30000 : 20000,
      stock: 2,
    }
  )
}
export function eligiblePosts(d: DB, a?: AdAccount) {
  return d.cards
    .filter((c) => adEligible(c) && c.businessLine !== 'unknown' && (!a || a.businessLine === c.businessLine))
    .flatMap((c) =>
      receiptsFor(c)
        .filter(
          (r) =>
            r.id && r.availability === 'online' && (!a?.publisherIds || a.publisherIds.includes(r.account)),
        )
        .map((r) => ({ c, r })),
    )
}
export function event(p: AdPlan, by: string, action: string, budgetFen?: number) {
  if (budgetFen != null) {
    if (!units(budgetFen)) throw Error('无效预算')
    p.budgetFen = budgetFen
  }
  ;(p.history ??= []).unshift({ at: nowISO(), by, action, budgetFen })
}
export function newPlan(d: DB, accountId: string, name: string, receipts: string[], by: string) {
  const account = d.media.adAccounts.find((a) => a.id === accountId)
  const posts = eligiblePosts(d, account).filter((x) => receipts.includes(x.r.id!))
  if (!account || !name.trim() || !posts.length || posts.length !== receipts.length)
    throw Error('请核对同业务线账号、投放授权与在线回执')
  if (safeText(name) !== name) throw Error('计划名称不能包含金额或联系方式')
  const p: AdPlan = {
    id: uid(),
    name: name.trim(),
    accountId,
    status: 'active',
    isMultiCreative: posts.length > 1,
    createdAt: nowISO(),
  }
  event(p, by, '新建并启动')
  d.media.plans.unshift(p)
  for (const { c, r } of posts)
    d.media.creatives.push({ planId: p.id, cardId: c.id, clipId: master(c)!.id, receiptId: r.id! })
  return p
}
export function changeStatus(d: DB, id: string, status: AdPlan['status'], by: string) {
  const p = d.media.plans.find((x) => x.id === id)
  if (!p || p.status === 'ended' || (status === 'active' && !mayRestart(d, id)))
    throw Error('计划已结束或素材已失效')
  p.status = status
  event(p, by, { active: '恢复投放', paused: '暂停投放', ended: '结束计划' }[status])
}
export function openPatrol(
  d: DB,
  period: PatrolSession['period'],
  ownerId: string,
  line = '',
  openedAt = nowISO(),
) {
  if (
    d.media.patrols.some(
      (s) =>
        s.ownerId === ownerId &&
        s.period === period &&
        dateCN(s.openedAt) === dateCN(openedAt) &&
        (s.line || '') === line,
    )
  )
    throw Error('该班次已开启')
  const ids = d.media.plans
    .filter(
      (p) =>
        p.status === 'active' &&
        mayRestart(d, p.id) &&
        (!line || d.media.adAccounts.some((a) => a.id === p.accountId && a.businessLine === line)),
    )
    .map((p) => p.id)
  if (!ids.length) throw Error('当前范围无应巡计划')
  const s = { id: uid(), ownerId, period, openedAt, line, planIds: ids }
  d.media.patrols.unshift(s)
  return s
}
export const conclusions = ['维持观察', '已调预算', '建议暂停', '待复核', '数据不足']
export function checkPlan(
  d: DB,
  sessionId: string,
  ownerId: string,
  planId: string,
  action: string,
  recheckAt?: string,
) {
  const s = d.media.patrols.find((s) => s.id === sessionId && s.ownerId === ownerId)
  if (!s?.planIds.includes(planId) || !conclusions.includes(action)) throw Error('不在本班应巡计划内')
  if (recheckAt && !(Date.parse(recheckAt) > Date.now())) throw Error('复查时间须晚于现在')
  d.media.patrolRecords.unshift({ sessionId, planId, checkedAt: nowISO(), action, recheckAt })
}
export const beanTypes = ['充值', '消耗', '赠送', '退豆', '到期失效', '调增', '调减'] as const
export function balance(d: DB, id: string) {
  return d.media.beans
    .filter((b) => b.accountId === id && official(b))
    .reduce((n, b) => n + (['消耗', '到期失效', '调减'].includes(b.type) ? -1 : 1) * b.qty, 0)
}
export function postBeans(d: DB, b: Pick<BeanTransaction, 'accountId' | 'type' | 'planId' | 'qty'>) {
  if (
    !units(b.qty) ||
    !b.qty ||
    !d.media.adAccounts.some((a) => a.id === b.accountId) ||
    !beanTypes.some((x) => x === b.type)
  )
    throw Error('请核对账户与正整数豆')
  if (b.planId && !d.media.plans.some((p) => p.id === b.planId && p.accountId === b.accountId))
    throw Error('关联计划须同账户')
  const next = balance(d, b.accountId) + (['消耗', '到期失效', '调减'].includes(b.type) ? -1 : 1) * b.qty
  if (!units(next)) throw Error('余额不足或超出安全整数范围')
  d.media.beans.unshift({ ...b, id: uid(), at: nowISO() })
}
export const states = ['待核对', '部门复核', '财务确认', '已锁定'] as const
export function monthly(d: DB, month = dateCN().slice(0, 7)) {
  const ids = new Set(netLeads(d.media.leads).map((l) => l.id))
  const rows = d.media.payments.filter(
    (t) => official(t) && ids.has(t.leadId) && dateCN(t.at).startsWith(month),
  )
  const receipts = rows.filter((t) => t.type !== '退款').reduce((n, t) => n + t.amountFen, 0)
  const refunds = rows.filter((t) => t.type === '退款').reduce((n, t) => n + t.amountFen, 0)
  const step = rows.length
    ? Math.min(...rows.map((t) => (t.monthState === '已确认' ? 2 : states.indexOf(t.monthState))))
    : 0
  return { rows, receipts, refunds, net: receipts - refunds, step }
}
export function postPayment(
  d: DB,
  t: Pick<PaymentTransaction, 'amountFen' | 'type' | 'leadId' | 'voucherNo'>,
) {
  const voucherNo = t.voucherNo.normalize('NFKC').trim().toUpperCase()
  const { rows } = monthly(d)
  if (rows.some((r) => r.monthState === '已锁定')) throw Error('本月已锁定')
  if (
    !voucherNo ||
    d.media.payments.some((r) => r.voucherNo.normalize('NFKC').trim().toUpperCase() === voucherNo)
  )
    throw Error('凭证为空或重复')
  if (!units(t.amountFen) || !t.amountFen || !netLeads(d.media.leads).some((l) => l.id === t.leadId))
    throw Error('请核对正式客户与正数金额')
  const paid = d.media.payments
    .filter((p) => official(p) && p.leadId === t.leadId)
    .reduce((s, p) => s + (p.type === '退款' ? -1 : 1) * p.amountFen, 0)
  if (t.type === '退款' && paid < t.amountFen) throw Error('退款不能超过客户实收')
  if (!units(paid + (t.type === '退款' ? -1 : 1) * t.amountFen)) throw Error('超出安全整数范围')
  d.media.payments.unshift({ ...t, voucherNo, at: nowISO(), monthState: '待核对' })
}
export function advanceMonth(d: DB) {
  const { rows, step } = monthly(d)
  if (!rows.length || step >= 3) throw Error('无可流转凭证')
  for (const t of rows) {
    if (t.monthState !== states[step] && !(step === 2 && t.monthState === '已确认')) continue
    t.monthState = states[step + 1]
    if (step === 1) t.confirmedAt = nowISO()
  }
}
export const levels = ['计划级', '作品级', '资料级', '账号级', '人工确认', '推测', '未知']
export const relations = { 新增: '首次新增', 重复: '重复添加', 回流: '删除后重加', 转交: '内部转交' }
export function codeSources(d: DB) {
  return d.cards
    .filter((c) => publicAllowed(c) && c.businessLine !== 'unknown')
    .flatMap((c) => [
      ...activeTasks(c)
        .filter((t) => ['pending', 'platform_review', 'awaiting_receipt'].includes(t.status))
        .map((t) => ({ c, taskId: t.id, receiptId: '', account: t.accountId })),
      ...receiptsFor(c)
        .filter((r) => r.id && r.availability === 'online')
        .map((r) => ({ c, taskId: r.taskId || '', receiptId: r.id!, account: r.account })),
    ])
}
export function newCode(
  d: DB,
  source: string,
  planId: string,
  offer: Required<AcquisitionLink['offerSnapshot']>,
  previous?: string,
) {
  const ref = codeSources(d).find((s) => (s.receiptId || s.taskId) === source)
  const old = previous
    ? d.media.links.find((l) => l.code === previous)
    : d.media.links.find(
        (l) =>
          l.status !== 'disabled' &&
          (l.receiptId || l.taskId) === source &&
          l.planId === (planId || undefined) &&
          l.offerSnapshot.title === offer.title,
      )
  if (!ref || Object.values(offer).some((v) => !v.trim()) || !offer.fileRef || !offer.version)
    throw Error('来源或承诺资料不完整')
  if (
    (previous || old) &&
    (!old ||
      old.status === 'disabled' ||
      (old.receiptId || old.taskId) !== source ||
      old.planId !== (planId || undefined) ||
      old.offerSnapshot.version === offer.version)
  )
    throw Error('请沿用原绑定并更换版本')
  const code = 'XS' + uid().replace(/-/g, '').slice(-7).toUpperCase()
  issueCode(d, {
    code,
    taskId: ref.taskId || undefined,
    receiptId: ref.receiptId || undefined,
    planId: planId || undefined,
    status: ref.receiptId ? 'bound' : 'reserved',
    version: (old?.version || 0) + 1,
    materialVersionId: uid(),
    offerSnapshot: offer,
    parentCode: old?.code,
  })
  if (old) old.status = 'disabled'
  return code
}
export function addLead(
  d: DB,
  code: string,
  simulation: boolean,
  customerId: string,
  relationType: LeadRecord['relationType'],
) {
  const link = d.media.links.find((l) => l.code === code && l.status === 'bound')
  const source = codeSources(d).find((s) => s.receiptId === link?.receiptId)
  if (!link || !source || !customerId.trim()) throw Error('须选用正式在线短码并填写匿名编号')
  const businessLine = source.c.businessLine,
    enteredAt = nowISO()
  if (typeof simulation !== 'boolean' || !(relationType in relations)) throw Error('请核对客户来源与关系')
  const existing = d.media.leads.some(
    (l) =>
      l.isSimulation === simulation && l.businessLine === businessLine && l.customerId === customerId.trim(),
  )
  const row: LeadRecord = {
    id: uid(),
    customerId: customerId.trim(),
    businessLine,
    code,
    isSimulation: simulation,
    relationType: existing && relationType === '新增' ? '重复' : relationType,
    attributionLevel: link.planId ? 1 : 2,
    enteredAt,
    cutoff48hAt: cutoff48h(enteredAt),
    qualification48h: 'U',
  }
  d.media.leads.unshift(row)
  return row
}
export function correct(
  d: DB,
  id: string,
  level: LeadRecord['attributionLevel'],
  relation: LeadRecord['relationType'],
  basis: string,
  by: string,
  code?: string,
) {
  const l = d.media.leads.find((x) => x.id === id && !x.isSimulation)
  const link = d.media.links.find((x) => x.code === (code || l?.code))
  const ref = d.cards.find((c) => c.receipts.some((r) => r.id && r.id === link?.receiptId))
  if (
    !l ||
    !basis.trim() ||
    !levels[level - 1] ||
    !link ||
    ref?.businessLine !== l.businessLine ||
    (level === 1 && !link.planId)
  )
    throw Error('请核对同线归因与纠错依据')
  if (d.media.payments.some((t) => t.leadId === id) && relation !== l.relationType)
    throw Error('已挂接凭证，不可移出净客资')
  if (l.locked48hAt || Date.parse(l.cutoff48hAt) <= Date.now()) throw Error('48h 截面已锁定，仅可补核')
  ;(l.corrections ??= []).push({
    at: nowISO(),
    by,
    before: [l.code, l.attributionLevel, l.relationType].join(' · '),
    after: [link.code, level, relation].join(' · '),
    basis,
  })
  l.originalCode ??= l.code
  Object.assign(l, { code: link.code, attributionLevel: level, relationType: relation, evidence: basis })
}
export function freezeDue(d: DB, at = Date.now()) {
  for (const row of d.media.leads)
    if (!row.isSimulation && !row.locked48hAt && Date.parse(row.cutoff48hAt) <= at)
      row.locked48hAt = row.cutoff48hAt
}
export function verifyLead(
  d: DB,
  id: string,
  decision: 'T' | 'F',
  reason: string,
  by: string,
  at = Date.now(),
) {
  const l = d.media.leads.find((l) => l.id === id && l.isSimulation === false)
  if (!l || !['T', 'F'].includes(decision) || (decision === 'F' && !reason.trim()))
    throw Error('非目标请填写原因')
  freezeDue(d, at)
  const when = new Date(at).toISOString()
  if (l.locked48hAt) (l.supplements ??= []).push({ decision, reason, by, at: when })
  else
    Object.assign(l, {
      qualification48h: decision,
      nonTargetReason: decision === 'F' ? reason : undefined,
      verifiedAt: when,
    })
}
export function planFacts(
  d: DB,
  p: AdPlan,
  at: number,
  inPeriod: (s: string) => boolean,
  includeFunds = true,
) {
  const m = d.media,
    a = m.adAccounts.find((x) => x.id === p.accountId)!
  const rows = m.snapshots.filter(
    (s) => s.planId === p.id && s.accountId === a.id && Date.parse(s.observedAt) <= at && official(s),
  )
  const dif = difference(rows, at, includeFunds)
  const deltas = dif.deltas.filter((x) => inPeriod(x.observedAt))
  const covered = dif.covered && deltas.length > 0
  const sum = (key: 'spendFen' | 'views' | 'adds' | 'clicks' | 'impressions') =>
    deltas.reduce((v, x) => v + (x[key] || 0), 0)
  const codes = m.links.filter((l) => l.planId === p.id && official(l))
  const leads = netLeads(m.leads, at).filter(
    (l) =>
      l.businessLine === a.businessLine &&
      [1, 5].includes(l.attributionLevel) &&
      inPeriod(l.enteredAt) &&
      codes.some((c) => c.code === l.code),
  )
  const q = quality(leads, at),
    rules = rulesFor(d, a.businessLine)
  const waste = includeFunds && covered && sum('spendFen') >= rules.wasteFen && !sum('adds')
  const badge = !covered ? '缺报' : q.T + q.F < rules.minimum ? '样本不足' : '正常'
  const lamp =
    badge !== '正常' ? '观察' : waste ? '止损' : q.T * 100 >= (q.T + q.F) * rules.targetPct ? '放量' : '观察'
  const beans = !includeFunds
    ? 0
    : m.beans
        .filter((b) => b.planId === p.id && b.accountId === a.id && Date.parse(b.at) <= at && inPeriod(b.at))
        .reduce((n, b) => n + consumed(b), 0)
  return {
    p,
    a,
    covered,
    issues: dif.issues,
    leads,
    q,
    waste,
    badge,
    lamp,
    beans,
    spendFen: sum('spendFen'),
    views: sum('views'),
    clicks: sum('clicks'),
    adds: sum('adds'),
    impressions: covered && deltas.every((x) => x.impressions != null) ? sum('impressions') : null,
  }
}
