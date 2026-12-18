import test from 'node:test'
import assert from 'node:assert/strict'
import { parseHaitun, parseSales, parsePlans, yuanToFen } from '../../shared/parsers/haitun.mjs'
import { calculateMetrics, reconcileSnapshots, attributeCreative, financialProjection } from '../../shared/metrics/calculator.mjs'

const ad = parseHaitun('投放金额 ¥600 累计消耗金额 ¥500 消耗现金金额 454.84 消耗微信豆金额 45.16 空耗金额45.16 组件点击次数65 组件点击人数62 组件点击成本7.69 成功添加通讯录人数10 成功添加通讯录次数12 浏览90,001 总播放量90000 付费播放量80,322 总客资数16')

test('预算、现金、微信豆、消耗、人数、次数及不同播放来源独立', () => {
  assert.deepEqual(ad, {
    budgetFen: 60000, spendFen: 50000, cashFen: 45484, beansFen: 4516, idleSpendFen: 4516,
    clickPeople: 62, clickCount: 65, addPeople: 10, addCount: 12, views: 90001,
    totalPlays: 90000, paidPlays: 80322, totalLeads: 16,
  })
  const old = parseHaitun('投放金额 ¥500 消耗金额 ¥465.60 组件点击次数60 组件点击人数57 组件点击成本 7.76 成功添加通讯录人数6 浏览67,687')
  assert.deepEqual([old.spendFen, old.clickPeople, old.addPeople, old.views, old.clickCount], [46560,57,6,67687,60])
  assert.equal(old.paidPlays, null)
  const partial = parseHaitun('投放金额500 组件点击次数9 成功添加通讯录次数3 关注成本6.2')
  assert.deepEqual([partial.spendFen, partial.addPeople, partial.addCount, partial.clickCount], [null,null,3,9])
  assert.throws(() => parseHaitun('消耗金额¥3 消耗金额¥7'), /Ambiguous/)
  assert.throws(() => parseHaitun('消耗金额3 消耗现金金额1 消耗微信豆金额1'), /reconcile/)
  assert.throws(() => parseHaitun('组件点击人数1.1'))
  assert.equal(yuanToFen('￥1,000.01元'), 100001)
  for (const amount of ['1.999', '-1', '1e3', '99999999999999999']) assert.throws(() => yuanToFen(amount))
})

test('销售与付费指标只接受明示数字', () => {
  assert.deepEqual(parseSales('新增6，有效2，非目标3，待核实1，成交1。反馈：待跟进'),
    { total: 6, valid: 2, invalid: 3, pending: 1, won: 1 })
  assert.equal(parseSales('新增5，有效2，非目标2，待核实1').won, null)
  assert.equal(parseHaitun('浏览67687').paidPlays, null)
  assert.equal(parseHaitun('付费播放量 40500').paidPlays, 40500)
})

test('七项确定性指标按对应分母和精度计算', () => {
  assert.deepEqual(calculateMetrics(ad), { costPerAddedFen: 5000, clickedToAddedPct: 16.1,
    addsPer100ClicksPct: 15.4, addsPer10kPaid: 1.24, cpmYuan: 6.22, idleSpendPct: 9.0, leadYieldPct: 62.5 })
  const sample = { spendFen: 32000, clickPeople: 41, clickCount: 49, addPeople: 8, paidPlays: 40500, reportedPer10k: 2 }
  const r = calculateMetrics(sample)
  assert.deepEqual([r.costPerAddedFen, r.addsPer10kPaid, r.clickedToAddedPct, r.addsPer100ClicksPct, r.cpmYuan],
    [4000, 1.98, 19.5, 16.3, 7.90])
  assert.equal(sample.reportedPer10k, 2)
})

test('缺失与零有别，零分母全部为 null，非法计数拒绝', () => {
  for (const input of [{}, { spendFen: 0, clickCount: 0, clickPeople: 0, paidPlays: 0, addPeople: 0, totalLeads: 0, idleSpendFen: 0 }])
    assert.ok(Object.values(calculateMetrics(input)).every(v => v === null))
  assert.equal(calculateMetrics({ ...ad, addPeople: null }).clickedToAddedPct, null)
  assert.equal(calculateMetrics({ ...ad, addPeople: 0 }).clickedToAddedPct, 0)
  assert.equal(calculateMetrics({ ...ad, addPeople: 0 }).costPerAddedFen, null)
  assert.equal(calculateMetrics({ ...ad, spendFen: null }).costPerAddedFen, null)
  assert.equal(parseHaitun('消耗金额0').spendFen, 0)
  assert.throws(() => calculateMetrics({ ...ad, clickPeople: Infinity }))
})

test('同窗计划按账号和计划去重，矛盾行拒绝', () => {
  const row = { '投放账号': 'test-a', '计划ID': 'test-plan', '投放金额(元)': '501', '消耗金额': '500' }
  const plans = parsePlans([row, row, { ...row, '投放账号': 'test-b' }])
  assert.equal(plans.length, 2)
  assert.equal(plans[0].spendFen, 50000)
  assert.equal(plans[0].budgetFen, 50100)
  assert.throws(() => parsePlans([row, { ...row, '消耗金额': '0' }]), /Conflicting/)
})

const first = { accountId: 'test-a', planId: 'test-plan', observedAt: '2026-12-18T15:00:00Z',
  baseline: true, spendFen: 1000, addPeople: 1 }
const last = { ...first, baseline: false, observedAt: '2026-12-18T16:00:00Z', spendFen: 50000, addPeople: 10 }

test('乱序累计快照只取差，同窗重复不累加，缺基线不入账', () => {
  const { series, duplicates } = reconcileSnapshots([last, first, { ...last, observedAt: '2026-12-19T00:00:00+08:00' }])
  assert.equal(duplicates, 1)
  assert.equal(series.length, 1)
  assert.equal(series[0].delta.spendFen, 49000)
  assert.equal(series[0].latest.spendFen, 50000)
  assert.equal(series[0].delta.addPeople, 9)
  assert.equal(series[0].delta.clickCount, null)
  assert.equal(reconcileSnapshots([{ ...first, baseline: false }, last]).series[0].delta.spendFen, null)
  assert.equal(reconcileSnapshots([first, last].map(x => ({ ...x, counterScope: 'daily' }))).series.length, 2)
})

test('同刻矛盾、混合周期、跨缺失点回退均阻断', () => {
  assert.throws(() => reconcileSnapshots([last, { ...last, addPeople: 9 }]), /Conflicting/)
  assert.throws(() => reconcileSnapshots([first, { ...last, counterScope: 'daily' }]), /Overlapping/)
  assert.throws(() => reconcileSnapshots([first, { ...last, spendFen: 999 }]), /rollback/)
  assert.throws(() => reconcileSnapshots([first, { ...last, addPeople: null },
    { ...last, observedAt: '2026-12-18T17:00:00Z', addPeople: 0 }]), /rollback/)
})

test('单素材按授权展示，混投无明细不均摊，有明细仅取该条', () => {
  const single = { creativeIds: ['a'], spendFen: 60000, addPeople: 24 }
  const boss = { role: 'boss', canViewFunds: true }
  assert.equal(calculateMetrics(financialProjection(single, 'a', boss)).costPerAddedFen, 2500)
  for (const role of ['shooter', 'editor']) assert.equal(financialProjection(single, 'a', { ...boss, role }), null)
  assert.equal(financialProjection(single, 'a', { role: 'boss' }), null)
  for (const mixed of [{ ...single, creativeIds: ['a','b'] }, { ...single, isMultiCreative: true }]) {
    const row = attributeCreative(mixed, 'a')
    assert.equal(row.attribution, 'mixed_unattributed')
    assert.equal(row.spendFen, null)
    assert.equal(row.addPeople, null)
    assert.equal(financialProjection(mixed, 'a', boss), null)
    const detail = attributeCreative({ ...mixed, details: [{ creativeId: 'a', spendFen: 1200, addPeople: 1 }] }, 'a')
    assert.deepEqual([detail.spendFen, detail.addPeople], [1200, 1])
  }
})
