import type { DB, AdSnapshot, Counters, LeadRecord, OrganicSnapshot, Card } from './model'
export const official = (row: object) => (row as { isSimulation?: boolean }).isSimulation !== true
export const confirmed = (p: DB['media']['payments'][number], at: number) =>
  official(p) &&
  ['已确认', '财务确认', '已锁定'].includes(p.monthState) &&
  Date.parse(p.confirmedAt || p.at) <= at &&
  Date.parse(p.at) <= at
export const consumed = (b: DB['media']['beans'][number]) =>
  !official(b) ? 0 : b.type === '消耗' ? b.qty : ['退豆', '冲正'].includes(b.type) ? -b.qty : 0
export type MetricResult =
  | { state: 'known'; value: number }
  | { state: 'range'; min: number; max: number }
  | { state: 'lower_bound'; min: number }
  | { state: 'no_target' | 'missing' | 'pending' | 'not_applicable' | 'forbidden' }
export const units = (n: unknown): n is number => Number.isSafeInteger(n) && Number(n) >= 0
export function ratio(a?: number, b?: number): MetricResult {
  if (a == null || b == null || !Number.isFinite(a) || !Number.isFinite(b)) return { state: 'missing' }
  return b > 0 && Number.isFinite(a / b) ? { state: 'known', value: a / b } : { state: 'not_applicable' }
}
export function targetCost(spendFen?: number, T?: number, U?: number): MetricResult {
  if (!units(spendFen) || !units(T) || !units(U) || !units(T + U)) return { state: 'missing' }
  if (!T && !U) return { state: 'no_target' }
  const min = Math.round(spendFen / (T + U))
  if (!T) return { state: 'lower_bound', min }
  return U ? { state: 'range', min, max: Math.round(spendFen / T) } : { state: 'known', value: min }
}
export const cutoff48h = (enteredAt: string) => new Date(Date.parse(enteredAt) + 48 * 3600000).toISOString()
export function netLeads(rows: LeadRecord[], asOf = Date.now()) {
  const unique = new Map<string, LeadRecord>()
  const ordered = rows
    .filter((r) => r.isSimulation === false && r.relationType === '新增' && Date.parse(r.enteredAt) <= asOf)
    .sort(
      (a, b) => Date.parse(a.enteredAt) - Date.parse(b.enteredAt) || a.attributionLevel - b.attributionLevel,
    )
  for (const r of ordered) {
    const key = JSON.stringify([r.businessLine, r.customerId])
    if (!unique.has(key)) unique.set(key, r)
  }
  return [...unique.values()]
}
export function quality(rows: LeadRecord[], asOf = Date.now()) {
  const leads = netLeads(rows, asOf)
  const mature = leads.filter((l) => Date.parse(cutoff48h(l.enteredAt)) <= asOf)
  const verified = mature.filter(
    (l) => l.qualification48h !== 'U' && (!l.locked48hAt || Date.parse(l.locked48hAt) <= asOf),
  )
  const T = verified.filter((l) => l.qualification48h === 'T').length
  const F = verified.length - T,
    U = leads.length - verified.length
  return {
    T,
    F,
    U,
    total: leads.length,
    mature: mature.length,
    immature: leads.length - mature.length,
    due: mature.length - verified.length,
    coverage: ratio(T + F, mature.length),
    reasons: verified.filter((l) => l.qualification48h === 'F').map((l) => l.nonTargetReason || '原因待核'),
    quotes: leads.flatMap((l) => (l.painQuote ? [l.painQuote] : [])),
  }
}

const counters = ['spendFen', 'views', 'clicks', 'adds'] as const
const blank = (): Counters => ({ spendFen: 0, views: 0, clicks: 0, adds: 0 })
export function difference(rows: AdSnapshot[], asOf = Date.now(), includeFunds = true) {
  const scopes = new Map<string, string>()
  const groups = new Map<string, Map<number, AdSnapshot | null>>()
  const issues: string[] = [],
    deltas: (Counters & { observedAt: string; planId: string })[] = []
  let duplicates = 0
  for (const s of rows) {
    if (!official(s)) continue
    const time = Date.parse(s.observedAt)
    if (!Number.isFinite(time) || time > asOf) throw Error('观测时间无效或晚于当前时间')
    if (
      !['lifetime', 'daily'].includes(s.counterScope) ||
      !s.planId ||
      !s.accountId ||
      (s.impressions != null && !units(s.impressions)) ||
      !counters.every((k) => units(s[k]))
    )
      throw Error('请检查计数周期、账号与整数累计值')
    const plan = JSON.stringify([s.accountId, s.planId])
    if (scopes.has(plan) && scopes.get(plan) !== s.counterScope)
      issues.push(s.planId + ' 计数周期重叠，请确认口径')
    scopes.set(plan, s.counterScope)
    // Business days use UTC+8 even when opening the offline file abroad.
    const day = s.counterScope === 'daily' ? new Date(time + 8 * 3600000).toISOString().slice(0, 10) : ''
    const scope = JSON.stringify([s.accountId, s.planId, s.counterScope, day])
    const group = groups.get(scope) || new Map<number, AdSnapshot | null>()
    const prev = group.get(time)
    if (prev === undefined) group.set(time, s)
    else if (prev && prev.impressions === s.impressions && counters.every((k) => prev[k] === s[k]))
      duplicates++
    else {
      group.set(time, null)
      issues.push(s.planId + ' 同时刻冲突')
    }
    groups.set(scope, group)
  }
  const totals = blank()
  for (const group of groups.values()) {
    let base: AdSnapshot | undefined
    for (const [, s] of [...group].sort(([a], [b]) => a - b)) {
      if (!s) continue
      if (!base) {
        if (!s.baseline && counters.some((k) => s[k] !== 0)) issues.push(s.planId + ' 缺期初基线')
        base = s
        continue
      }
      if (
        (s.impressions != null && base.impressions != null && s.impressions < base.impressions) ||
        counters.some((k) => s[k] < base![k])
      ) {
        issues.push(s.planId + ' 累计倒退')
        continue
      }
      const delta = blank()
      for (const k of counters) {
        if (!includeFunds && k === 'spendFen') continue
        delta[k] = s[k] - base[k]
        totals[k] += delta[k]
        if (!units(totals[k])) throw Error('累计超出安全整数范围')
      }
      if (s.impressions != null && base.impressions != null)
        delta.impressions = s.impressions - base.impressions
      deltas.push({ ...delta, planId: s.planId, observedAt: s.observedAt })
      base = s
    }
  }
  return { deltas, totals, duplicates, issues, covered: !!deltas.length && !issues.length }
}
export function latestOrganic(rows: OrganicSnapshot[], asOf = Date.now()) {
  const found = new Map<string, OrganicSnapshot>()
  for (const row of rows) {
    if (!official(row)) continue
    const k = JSON.stringify([row.receiptId, row.window]),
      prev = found.get(k)
    if (
      Date.parse(row.observedAt) <= asOf &&
      (!prev || Date.parse(prev.observedAt) < Date.parse(row.observedAt))
    )
      found.set(k, row)
  }
  return [...found.values()]
}
export function aggregate(d: DB, c: Card, asOf = Date.now()) {
  const m = d.media,
    clip = c.clips.at(-1)?.id
  const refs = m.creatives.filter((r) => r.cardId === c.id && r.clipId === clip)
  const related = m.plans.filter((p) => official(p) && refs.some((r) => r.planId === p.id))
  const mixed = related.filter(
    (p) => p.isMultiCreative || m.creatives.filter((r) => r.planId === p.id).length !== 1,
  )
  const single = related.filter((p) => !mixed.includes(p)),
    includes = (id?: string) => single.some((p) => p.id === id)
  const rows = m.snapshots.filter(
    (s) =>
      official(s) &&
      Date.parse(s.observedAt) <= asOf &&
      single.some((p) => p.id === s.planId && p.accountId === s.accountId),
  )
  const sums = difference(rows, asOf)
  const complete = sums.covered && single.every((p) => sums.deltas.some((x) => x.planId === p.id))
  const { views, clicks, adds, spendFen } = sums.totals
  const codes = m.links.filter(
    (l) =>
      official(l) &&
      includes(l.planId) &&
      refs.some((r) => r.planId === l.planId && r.receiptId === l.receiptId),
  )
  const attributed = single.length > 0 && single.every((p) => codes.some((l) => l.planId === p.id))
  const visibleCodes = m.links.filter(
    (l) =>
      codes.includes(l) ||
      (!l.planId &&
        (c.publishTasks.some((t) => t.clipId === clip && t.id === l.taskId) ||
          c.receipts.some((r) => r.id && r.id === l.receiptId && r.clipId === clip))),
  )
  const leads = netLeads(m.leads, asOf).filter(
    (l) =>
      [1, 5].includes(l.attributionLevel) &&
      l.businessLine === c.businessLine &&
      codes.some((x) => x.code === l.code),
  )
  const q = quality(leads, asOf)
  const payments = m.payments.filter((p) => confirmed(p, asOf) && leads.some((l) => l.id === p.leadId))
  const net = payments.reduce((s, t) => s + (t.type === '退款' ? -1 : 1) * t.amountFen, 0)
  const beans = m.beans
    .filter(
      (b) =>
        single.some((p) => p.id === b.planId && p.accountId === b.accountId) &&
        b.type !== '充值' &&
        Date.parse(b.at) <= asOf,
    )
    .reduce((s, b) => s + consumed(b), 0)
  return {
    active: related.some((p) => p.status === 'active'),
    mixed: mixed.map((p) => p.name),
    single: single.map((p) => p.name),
    asOf: rows.map((s) => s.observedAt).sort((a, b) => Date.parse(b) - Date.parse(a))[0],
    issues: sums.issues,
    attributed,
    views: complete ? views : undefined,
    clicks: complete ? clicks : undefined,
    adds: complete ? adds : undefined,
    ctr: complete ? ratio(clicks * 100, views) : ({ state: 'missing' } as MetricResult),
    per10k: complete && attributed ? ratio(q.total * 10000, views) : ({ state: 'missing' } as MetricResult),
    quality: q,
    links: visibleCodes.map((l) => ({
      code: l.code,
      offer: l.offerSnapshot.title,
      promise: l.offerSnapshot.promise,
      version: l.version,
      status: l.status,
    })),
    money: {
      spendFen: complete ? spendFen : undefined,
      beans: single.length ? beans : undefined,
      cpm: ratio(complete ? spendFen * 1000 : undefined, views),
      cost: targetCost(complete && attributed ? spendFen : undefined, q.T, q.U),
    },
    business: {
      orders: payments.filter((p) => p.type === '收款').length,
      netFen: payments.length ? net : undefined,
      roas: ratio(payments.length ? net : undefined, complete ? spendFen : undefined),
    },
  }
}
