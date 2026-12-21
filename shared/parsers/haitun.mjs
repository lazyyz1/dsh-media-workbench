const adLabels = {
  budgetFen: '投放金额|投放额度|计划预算|预算金额|预算',
  spendFen: '累计消耗金额|实际消耗金额|已消耗金额|消耗金额|投放消耗|累计消耗|已消耗|实际消耗|总消耗',
  cashFen: '消耗现金金额|现金消耗金额|消耗现金|现金消耗|现金金额',
  beansFen: '消耗微信豆金额|微信豆消耗金额|微信豆消耗|微信豆金额',
  idleSpendFen: '空耗金额|空耗值|空耗',
  clickPeople: '组件点击人数|点击组件人数|点击人数',
  clickCount: '组件点击次数|点击组件次数|点击次数',
  addPeople: '成功添加通讯录人数|成功添加企业微信人数|添加通讯录人数|成功添加人数|添加企微人数|添加人数|平台添加|净客资数|净客资',
  addCount: '成功添加通讯录次数|成功添加企业微信次数|添加通讯录次数|成功添加次数|添加企微次数|添加次数',
  totalPlays: '总播放量|总播放',
  paidPlays: '付费播放量|付费播放|付费浏览量|付费浏览',
  views: '加热浏览量|加热浏览|浏览量|浏览数|浏览',
  totalLeads: '总客资数|总客资',
}
const salesLabels = {
  total: '新增客户|新增客资|首次新增|新增', valid: '有效客户|有效客资|有效人数|有效',
  invalid: '非目标客户|非目标|无效客户|无效|不符合目标',
  pending: '待确认|待核实|未核实', won: '已成交|成交人数|成交',
}

function aliases(labels) {
  return new Map(Object.entries(labels).flatMap(([key, names]) => names.split('|').map(name => [name, key])))
}
const fields = aliases(adLabels)
const sales = aliases(salesLabels)

function parseValue(value, money) {
  const raw = String(value).normalize('NFKC').trim()
  if (/^(?:-|--|—)?$/.test(raw)) return null
  const match = raw.match(money
    ? /^¥?\s*(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?元?$/
    : /^(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,4}))?(万)?(?:人|次)?$/)
  if (!match || (!money && !match[3] && Number(match[2] ?? 0))) throw new Error('Invalid numeric field')
  const places = money ? 2 : match[3] ? 4 : 0
  const n = Number(match[1].replaceAll(',', '') + (places ? (match[2] ?? '').padEnd(places, '0') : ''))
  if (!Number.isSafeInteger(n)) throw new RangeError('Unsafe integer')
  return n
}

export const yuanToFen = value => parseValue(value, true)

function parseFields(input, labels, dictionary) {
  const result = Object.fromEntries(Object.keys(labels).map(key => [key, null]))
  const seen = new Set()
  function put(key, value) {
    if (!key || value == null) return
    if (seen.has(key)) throw new Error('Ambiguous field: ' + key)
    seen.add(key)
    result[key] = parseValue(value, key.endsWith('Fen'))
  }
  if (typeof input === 'string') {
    if (input.length > 1_000_000 || /基于\s*【创建时间】|报表数据基于/.test(input)) throw new Error('Unsupported report')
    const text = input.normalize('NFKC').replace(/[\u200b\ufeff]/g, '')
    const names = [...dictionary.keys()].sort((a,b) => b.length - a.length).join('|')
    for (const match of text.matchAll(new RegExp(names, 'g'))) {
      const tail = text.slice(match.index + match[0].length).replace(/^\s*(?:\((?:元|人|次)\))?\s*:?\s*/, '')
      const token = tail.match(/^(?:¥\s*)?[+-]?\d+(?:,\d+)*(?:\.\d+)?(?:万)?[元人次]?(?![\d.a-z%])/i)?.[0]
      if (token) put(dictionary.get(match[0]), token)
      else if (/^[¥+\d]|^-\d/.test(tail)) throw new Error('Invalid report value')
    }
  } else {
    for (const [name, value] of Object.entries(input)) {
      put(dictionary.get(name.normalize('NFKC').replace(/[\s:]/g, '').replace(/\((元|人|次)\)$/, '')), value)
    }
  }
  return result
}

export const parseSales = input => parseFields(input, salesLabels, sales)

// Importing a ledger row requires an explicit unit and a single canonical column.
// Legacy free-text aliases such as net leads are not valid platform metrics.
export function haitunColumn(name) {
  const label = name.normalize('NFKC').replace(/[\s:]/g,'').replace(/\((元|人|次)\)$/,'')
  if (/净客资|总客资/.test(label) || label==='微信豆消耗') return
  return fields.get(label)
}

export function parseHaitun(input) {
  const result = parseFields(input, adLabels, fields)
  const { cashFen, beansFen, spendFen } = result
  if ([cashFen, beansFen, spendFen].every(Number.isSafeInteger) && Math.abs(cashFen + beansFen - spendFen) > 1)
    throw new Error('Cash and beans do not reconcile')
  return result
}

// A single export window, one order per account and plan. Conflicts require review.
export function parsePlans(rows) {
  if (!Array.isArray(rows) || !rows.length || rows.length > 500) throw new Error('Invalid plan batch')
  const unique = new Map()
  for (const row of rows) {
    const planId = row.planId ?? row['计划ID'] ?? row['计划编号'] ?? row['计划id']
    const accountId = row.accountId ?? row['投放号'] ?? row['投放号昵称'] ?? row['投放账号'] ?? row['投放账户']
    if (typeof planId !== 'string' || !/^[a-z0-9_-]+$/i.test(planId) || /^\d+e[-+]?\d+$/i.test(planId)
        || typeof accountId !== 'string' || !accountId.trim()) throw new Error('Invalid plan identity')
    const plan = { accountId: accountId.trim(), planId, ...parseHaitun(row) }
    const key = JSON.stringify([plan.accountId, planId])
    if (unique.has(key) && JSON.stringify(unique.get(key)) !== JSON.stringify(plan)) throw new Error('Conflicting plan')
    unique.set(key, plan)
  }
  return [...unique.values()]
}
