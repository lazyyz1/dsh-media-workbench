import {current} from '../../session'
import { csv, maxBytes, worksheet } from './imports'

export const vendor = 'https://www.ieh5.com/home/short-video/launch-data/launch-data'
export const localKey = 'xsj-haitun-roles-1'
export type Stats = {
  spend: number
  cash?: number
  beans?: number
  views?: number
  clicks?: number
  visitors?: number
  adds: number
  cost?: number
}
export type Item = {
  id: string
  title: string
  owner: string
  target?: string
  budget?: number
  progress?: number
  visitors?: number
  follows?: number
  ctr?: number
  waste?: number
  period?: string
  status: string
  amount: number
  channel: string
  clicks?: number
  adds?: number
  stamp: string
}
export type SamplePoint = { at: string; spend: number; adds: number; visitors?: number }
export type Day = {
  points?: SamplePoint[]
  previous?: { at: string; plans: Item[] }
  sample?: boolean
  reportDay?: string
  observed?: string
  summary?: Stats
  plans?: Item[]
  saved?: string
  loaded?: string
}
export type Days = Record<string, Day>
export function today() {
  return new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10)
}
export function readDays():Days {return current()?.db?.days??{}}
export function yuan(f?: number) {
  return f == null
    ? '—'
    : '¥' + (f / 100).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}
export const avg = (s: Stats) => (s.adds > 0 ? (s.cost ?? Math.round(s.spend / s.adds)) : undefined)
export const count = (v?: number) => (v == null ? '—' : v.toLocaleString('zh-CN'))
function positive(value: string, money = false) {
  const raw = value
    .trim()
    .replace(/^[¥￥]\s*/, '')
    .replace(/元$/, '')
  if (!/^(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?$/.test(raw)) throw Error('无法识别数值，请检查金额和人数')
  const [whole, frac = ''] = raw.replaceAll(',', '').split('.')
  if (!money && Number(frac)) throw Error('人数或次数须是整数')
  const n = Number(money ? whole + frac.padEnd(2, '0') : whole)
  if (!Number.isSafeInteger(n)) throw Error('数字过大')
  return n
}
// 摘要和计划来自海豚两个独立统计范围。不从计划累计数反推日消耗。
const labels = {
  spend: '累计消耗金额',
  cash: '消耗现金金额',
  beans: '消耗微信豆金额',
  views: '浏览数',
  clicks: '组件点击次数',
  visitors: '组件点击人数',
  adds: '成功添加通讯录人数',
  cost: '成功添加通讯录成本',
}
type StatKey = keyof typeof labels
const keys = Object.keys(labels) as StatKey[]
function validate(s: Partial<Stats>): Stats {
  if (s.spend == null || s.adds == null)
    throw Error('请复制「更多 → 加企微」中的累计消耗金额和成功添加通讯录人数。')
  if (s.cash != null && s.beans != null && Math.abs(s.cash + s.beans - s.spend) > 1)
    throw Error('现金与微信豆金额和总消耗不符，请检查是否混选了多个汇总。')
  if (!s.adds) delete s.cost
  return s as Stats
}
function metric(k: StatKey, s: string) {
  return positive(s, ['cash', 'beans', 'spend', 'cost'].includes(k))
}
export function pasteSummary(text: string): Stats {
  if (text.length > maxBytes) throw Error('请只复制投放汇总区域')
  const raw = text.replace(/[\u200b\ufeff]/g, '').replace(/\s+/g, ' ')
  if (raw.includes('基于 【创建时间】') || raw.includes('报表数据基于'))
    throw Error('这是创建时间报表，请改用短视频投放数据的同步时间汇总。')
  const result: Partial<Stats> = {}
  for (const k of keys) {
    const parts = raw.split(labels[k])
    if (parts.length === 1) continue
    const values = parts
      .slice(1)
      .map(
        (chunk) => chunk.match(/^\s*[:：]?\s*[¥￥]?\s*(\d[\d,]*(?:\.\d+)?)(?=\s|元|$|[\u4e00-\u9fff])/u)?.[1],
      )
      .filter(Boolean) as string[]
    if (values.length > 1) throw Error('有多个「' + labels[k] + '」，请只复制一个汇总区域。')
    if (values.length) result[k] = metric(k, values[0])
    else if (['—', '--', '-'].some((d) => parts[1].trim().startsWith(d))) continue
    else if (k === 'spend' || k === 'adds') throw Error('缺少有效的「' + labels[k] + '」数值')
  }
  return validate(result)
}
const neat = (v: string) => v.replace(/[\s：:]/g, '').replace(/[（(](元|人|次)[）)]$/, '')
const getKey = (h: string[], names: string[]) => h.findIndex((x) => names.includes(x))
const clean = (s: string) =>
  s
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .trim()
    .slice(0, 120)
export function parseRows(table: string[][]): Day {
  const start = table.findIndex((r) =>
    r.some((s) => ['计划ID', '计划编号', '计划id', '累计消耗金额'].includes(neat(s))),
  )
  if (start < 0) throw Error('未找到计划ID或加企微汇总表头。支持按订单导出的计划明细。')
  const h = table[start].map(neat),
    rows = table.slice(start + 1).filter((r) => r.some(Boolean))
  const at = (...names: string[]) => getKey(h, names)
  const id = at('计划ID', '计划编号', '计划id')
  if (id < 0) {
    if (rows.length !== 1) throw Error('汇总只接受单日一行。多行计划请保留计划ID列。')
    const s: Partial<Stats> = {}
    for (const k of keys) {
      const v = rows[0][at(labels[k])]
      if (v && v !== '--') s[k] = metric(k, v)
    }
    return { summary: validate(s) }
  }
  if (!rows.length || rows.length > 500) throw Error('请输入 1 至 500 条计划')
  const spend = at('消耗金额', '累计消耗金额'),
    acct = at('投放号', '投放号昵称', '投放账号', '投放账户')
  if (spend < 0 || acct < 0) throw Error('缺少「投放号」或「消耗金额」列，请使用计划明细。')
  const plans = new Map<string, Item>()
  for (const [i, row] of rows.entries()) {
    try {
      const value = (...names: string[]) => clean(row[at(...names)] || '')
      const ref = row[id]?.trim(),
        channel = clean(row[acct] || '').replace(/\s*(在线|离线)$/, '')
      if (!ref || !/^[-_a-zA-Z0-9]+$/.test(ref) || !channel)
        throw Error('需要投放号和文本格式的计划ID，不能用科学计数法')
      const number = (...names: string[]) => {
        const raw = value(...names)
        return !raw || raw === '--' || raw === '—' ? undefined : positive(raw)
      }
      const status = value('状态/操作', '状态', '计划状态', '投放状态').split(/[\s-]|详情/)[0] || '未标注'
      const extraMoney = (s: string) => {
        const str = value(s)
        return !str || /^[-—]+$/.test(str) ? undefined : positive(str, true)
      }
      const percent = (s: string) => {
        const v = value(s).replace(/\s/g, '')
        return /^\d+(\.\d+)?%$/.test(v) ? Number(v.slice(0, -1)) : undefined
      }
      const data: Item = {
        id: ref,
        channel,
        owner: value('被投号', '被投号昵称', '作者名称', '视频号名称', '作者'),
        title:
          value('视频标题', '视频描述', '视频名称', '被投号视频信息') || value('计划名称') || '未命名计划',
        status,
        amount: positive(row[spend] || '', true),
        clicks: number('组件点击次数'),
        adds: number('成功添加通讯录人数'),
        visitors: number('组件点击人数'),
        budget: extraMoney('投放金额'),
        progress: percent('消耗进度'),
        period: value('计划加热时间'),
        follows: number('关注数'),
        ctr: percent('组件点击率'),
        waste: extraMoney('空耗金额'),
        target: value('投放目标'),
        stamp: value('数据更新时间', '同步时间', '更新时间').replace(/^[^\d]*/, ''),
      }
      const k = JSON.stringify([channel, ref])
      if (plans.has(k) && JSON.stringify(plans.get(k)) !== JSON.stringify(data))
        throw Error('同一计划有多条不同数据，请用按订单导出的表格，避免混投重复计算')
      plans.set(k, data)
    } catch (err) {
      throw Error('第 ' + (i + start + 2) + ' 行 · ' + (err as Error).message)
    }
  }
  return { plans: [...plans.values()] }
}
// 可选的只读采集交接格式。仅解析投放汇总与允许的列，不保存页面、凭证或截图。
function batch(text: string): Day {
  const o = JSON.parse(text)
  if (
    o?.source !== 'ieh5:short-video:contacts:v1' ||
    o.basis !== '同步时间' ||
    !/^\d{4}-\d\d-\d\d$/.test(o.day) ||
    o.day > today() ||
    typeof o.summary !== 'string'
  )
    throw Error('无效的数据来源、日期或统计方式。')
  const captured = Date.parse(o.capturedAt)
  if (
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|\+08:00)$/.test(o.capturedAt) ||
    !Number.isFinite(captured) ||
    captured > Date.now() + 60000 ||
    o.day > new Date(captured + 28800000).toISOString().slice(0, 10)
  )
    throw Error('采集时间无效，请检查设备时间。')
  const summary = pasteSummary(o.summary)
  if (keys.some((k) => k !== 'cost' && summary[k] == null) || (summary.adds > 0 && summary.cost == null))
    throw Error('加企微汇总字段不完整，本次数据未更新。')
  const report: Day = { summary, reportDay: o.day, observed: new Date(captured).toISOString() }
  if (o.plansTSV != null) {
    if (typeof o.plansTSV !== 'string' || !Number.isInteger(o.planCount) || o.planCount <= 0)
      throw Error('缺少明细总条数')
    const rows = csv(o.plansTSV)
    const plans = parseRows(rows).plans
    if (!plans || plans.length !== o.planCount || rows.length !== o.planCount + 1)
      throw Error('计划行数不完整或重复，不覆盖原明细。')
    report.plans = plans
  }
  return report
}
export function fromText(raw: string): Day {
  const text = raw.trim().replace(/^\ufeff/, '')
  if (!text) throw Error('请先粘贴海豚智投的数据')
  if (text.length > maxBytes) throw Error('内容过长，请分批核对。')
  if (text.startsWith('{')) return batch(text)
  const first = text.split(/\r?\n/)[0]
  if (
    /(?:计划ID|计划编号|计划id|累计消耗金额)/.test(first) &&
    /[\t,]/.test(first) &&
    /消耗金额|投放号/.test(first) &&
    text.includes('\n')
  ) {
    if (/计划ID|计划编号|计划id/.test(first) || (!/\d/.test(first) && first.includes('成功添加通讯录人数')))
      return parseRows(csv(text))
  }
  return { summary: pasteSummary(text) }
}
export async function fromFile(f: File): Promise<Day> {
  if (!f.size || f.size > maxBytes) throw Error('请选择 4 MB 以内的报表')
  if (/\.xlsx$/i.test(f.name)) return parseRows(await worksheet(await f.arrayBuffer()))
  if (!/\.(csv|tsv|txt|json)$/i.test(f.name)) throw Error('支持 XLSX、CSV、TSV 或复制的汇总文字')
  return fromText(await f.text())
}

