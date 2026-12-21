const counters = [
  'spendFen', 'cashFen', 'beansFen', 'idleSpendFen', 'clickPeople', 'clickCount',
  'addPeople', 'addCount', 'totalPlays', 'paidPlays', 'totalLeads', 'views', 'impressions',
]
function units(n) {
  if (n == null) return null
  if (!Number.isSafeInteger(n) || n < 0) throw new RangeError('Expected a non-negative safe integer')
  return n
}

// Round positive rational numbers half up, without binary floating-point ties.
export function ratio(n, d, scale, places) {
  if (units(n) == null || !units(d)) return null
  const divisor = BigInt(d)
  const value = (BigInt(n) * BigInt(scale * 10 ** places) + divisor / 2n) / divisor
  return units(Number(value)) / 10 ** places
}

export function calculateMetrics({ spendFen, addPeople, clickPeople, clickCount, paidPlays, idleSpendFen, totalLeads }) {
  return {
    costPerAddedFen: ratio(spendFen, addPeople, 1, 0),
    clickedToAddedPct: ratio(addPeople, clickPeople, 100, 1),
    addsPer100ClicksPct: ratio(addPeople, clickCount, 100, 1),
    addsPer10kPaid: ratio(addPeople, paidPlays, 10000, 2),
    cpmYuan: ratio(spendFen, paidPlays, 10, 2),
    idleSpendPct: ratio(idleSpendFen, spendFen, 100, 1),
    leadYieldPct: ratio(addPeople, totalLeads, 100, 1),
  }
}

const values = (row,fields=counters) => Object.fromEntries(fields.map(key => [key, units(row[key])]))
const validId = id => typeof id === 'string' && id.trim().length > 0

// Return independent series. Never sum lifetime, daily, or overlapping observation windows.
export function reconcileSnapshots(rows,fields=counters) {
  const groups = new Map()
  const scopes = new Map()
  let duplicates = 0
  for (const row of rows) {
    if (row.isSimulation) continue
    const { accountId, planId, observedAt, counterScope = 'lifetime', source = 'haitun', creativeId = null } = row
    const time = Date.parse(observedAt)
    if (![accountId, planId, source].every(validId) || (creativeId != null && !validId(creativeId))
        || !['daily', 'lifetime'].includes(counterScope) || !Number.isFinite(time)
        || !/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?(Z|[+-]\d\d:\d\d)$/.test(observedAt))
      throw new Error('Invalid snapshot identity or time')
    const identity = JSON.stringify([accountId, planId, source, creativeId])
    if (scopes.has(identity) && scopes.get(identity) !== counterScope) throw new Error('Overlapping counter scopes')
    scopes.set(identity, counterScope)
    const day = counterScope === 'daily' ? new Date(time + 28800000).toISOString().slice(0, 10) : null
    const key = JSON.stringify([identity, day])
    if (!groups.has(key)) groups.set(key, { accountId, planId, source, creativeId, day, counterScope, points: new Map() })
    const { points } = groups.get(key)
    const data = values(row,fields)
    const point = { ...data, baseline: row.baseline === true }
    if (points.has(time)) {
      if (JSON.stringify(points.get(time)) !== JSON.stringify(point)) throw new Error('Conflicting snapshot')
      duplicates++
    } else points.set(time, point)
  }

  const series = []
  for (const { points, ...identity } of groups.values()) {
    const ordered = [...points].sort(([a], [b]) => a - b)
    const first = ordered[0][1]
    const latest = ordered.at(-1)[1]
    const previous = {}
    for (const [, point] of ordered) {
      for (const key of fields) {
        if (point[key] == null) continue
        if (previous[key] > point[key]) throw new Error('Cumulative rollback: ' + key)
        previous[key] = point[key]
      }
    }
    const delta = {}
    for (const key of fields) {
      const known = ordered.length > 1 && (first.baseline || first[key] === 0)
        && first[key] != null && latest[key] != null
      delta[key] = known ? latest[key] - first[key] : null
    }
    series.push({ ...identity, latest: values(latest,fields), delta })
  }
  return { series, duplicates }
}

// The caller supplies the authorized, single-window plan and any verified creative details.
export function attributeCreative(plan, creativeId) {
  const ids = plan.creativeIds
  if (!validId(creativeId) || !Array.isArray(ids) || !ids.every(validId) || !ids.includes(creativeId))
    throw new Error('Unknown creative')
  if (ids.length === 1 && !plan.isMultiCreative) return { attribution: 'single', ...values(plan) }
  const matches = (plan.details ?? []).filter(d => d.creativeId === creativeId)
  if (matches.length > 1) throw new Error('Ambiguous creative details')
  if (!matches.length) return { attribution: 'mixed_unattributed', ...values({}) }
  return { attribution: 'mixed_detail', ...values(matches[0]) }
}

export function financialProjection(plan, creativeId, actor) {
  if (!['boss', 'ops', 'media_buyer'].includes(actor?.role) || actor.canViewFunds !== true) return null
  const row = attributeCreative(plan, creativeId)
  return row.attribution === 'mixed_unattributed' ? null : row
}
