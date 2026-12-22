import { uid, receiptsFor, type DB, type OrganicSnapshot, type AdSnapshot, windows } from '../core/model'
import { difference, official } from '../core/metrics'
import { integer, fen, event } from '../core/operations'

export const maxBytes = 4000000
function checked(rows: string[][]) {
  if (rows.length < 2 || rows.length > 501 || rows.some((r) => r.length > 120))
    throw Error('请提供表头和 1–500 行数据，最多 120 列')
  if (rows.some((r) => r.some((x) => /^[=+@-]/.test(x.trim())))) throw Error('仅接受纯值，请移除公式')
  return rows
}
// RFC-style quoting including escaped quotes and embedded newlines. No workbook code is evaluated.
export function csv(text: string) {
  if (text.length > maxBytes) throw Error('文件超过 4 MB')
  const delim = text.split(/\r?\n/, 1)[0].includes('\t') ? '\t' : ','
  const rows: string[][] = []
  let row: string[] = [],
    s = '',
    quoted = false
  for (let i = 0; i <= text.length; i++) {
    const ch = text[i] ?? '\n'
    if (ch === '"') {
      if (quoted && text[i + 1] === '"') {
        s += '"'
        i++
      } else quoted = !quoted
    } else if (!quoted && (ch === delim || ch === '\n' || ch === '\r')) {
      row.push(s.trim())
      s = ''
      if (row.length > 120 || rows.length > 501) throw Error('最多 500 行、120 列')
      if (ch !== delim) {
        if (row.some(Boolean)) rows.push(row)
        row = []
      }
    } else s += ch
  }
  if (quoted) throw Error('引号未闭合')
  return checked(rows)
}
export function stringify(rows: string[][]) {
  return rows.map((r) => r.map((x) => '"' + x.replaceAll('"', '""') + '"').join(',')).join('\n')
}
// Read only the first sheet. Bound both declared sizes and actual streamed bytes.
export async function worksheet(buffer: ArrayBuffer) {
  if (buffer.byteLength > maxBytes) throw Error('表格超过 4 MB')
  const view = new DataView(buffer),
    decoder = new TextDecoder('utf8', { fatal: true })
  const u = (k: number) => view.getUint16(k, true),
    n = (k: number) => view.getUint32(k, true)
  let end = buffer.byteLength - 22
  while (end >= 0 && end > buffer.byteLength - 65560 && n(end) !== 0x06054b50) end--
  if (end < 0 || n(end) !== 0x06054b50 || u(end + 10) > 500) throw Error('无效工作簿')
  const docs = new Map<string, Document>()
  let budget = 12000000
  for (let i = 0, k = n(end + 16); i < u(end + 10); i++) {
    if (n(k) !== 0x02014b50 || u(k + 8) & 1) throw Error('目录损坏或加密')
    const path = decoder.decode(new Uint8Array(buffer, k + 46, u(k + 28)))
    const method = u(k + 10),
      size = n(k + 20),
      length = n(k + 24),
      off = n(k + 42)
    k += 46 + u(k + 28) + u(k + 30) + u(k + 32)
    if (/vba|macro|externalLinks|embeddings|activeX|\.bin$|\.{2}|\\/i.test(path))
      throw Error('不接受宏、外部链接或嵌入对象')
    if (
      !/^(?:xl\/(?:sharedStrings|worksheets\/sheet\d+|workbook)\.xml|\[Content_Types\]\.xml|.*\.rels)$/.test(
        path,
      )
    )
      continue
    if (
      docs.has(path) ||
      length > 5000000 ||
      (budget -= length) < 0 ||
      ![0, 8].includes(method) ||
      n(off) !== 0x04034b50 ||
      u(off + 8) !== method
    )
      throw Error('工作簿过大或异常')
    const start = off + 30 + u(off + 26) + u(off + 28)
    if (start + size > n(end + 16) || decoder.decode(new Uint8Array(buffer, off + 30, u(off + 26))) !== path)
      throw Error('文件目录不一致')
    const raw = new Blob([buffer.slice(start, start + size)]).stream()
    const reader = (method === 0 ? raw : raw.pipeThrough(new DecompressionStream('deflate-raw'))).getReader()
    const out = new Uint8Array(length)
    let pos = 0
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        if (pos + value.length > length) throw Error('解压长度异常')
        out.set(value, pos)
        pos += value.length
      }
    } finally {
      await reader.cancel()
    }
    if (pos !== length) throw Error('工作表被截断')
    const xml = decoder.decode(out)
    if (/<!DOCTYPE|<!ENTITY|macroEnabled|vbaProject|TargetMode\s*=\s*["']External/i.test(xml))
      throw Error('不接受宏、外部链接或实体')
    const doc = new DOMParser().parseFromString(xml, 'application/xml')
    if (
      doc.getElementsByTagNameNS('*', 'parsererror').length ||
      doc.getElementsByTagNameNS('*', 'f').length ||
      doc.getElementsByTagNameNS('*', 'definedName').length
    )
      throw Error('请移除公式和定义名称，另存为纯值表')
    docs.set(path, doc)
  }
  const sheet = docs.get('xl/worksheets/sheet1.xml')
  if (!sheet) throw Error('未找到第一张工作表')
  const nodes = (x: Document | Element | undefined, k: string) =>
    Array.from(x?.getElementsByTagNameNS('*', k) || [])
  const strings = nodes(docs.get('xl/sharedStrings.xml'), 'si').map((x) => x.textContent || '')
  const rows = nodes(sheet, 'row')
  if (rows.length > 501) throw Error('最多导入 500 行')
  let chars = 0
  return checked(
    rows
      .map((r) => {
        const cols: string[] = []
        for (const c of nodes(r, 'c')) {
          const letters = c.getAttribute('r')?.match(/^[A-Z]+/)?.[0]
          const ix = letters
            ? [...letters].reduce((a, v) => a * 26 + v.charCodeAt(0) - 64, 0) - 1
            : cols.length
          if (ix >= 120 || ix < cols.length) throw Error('列数或顺序异常')
          const t = c.getAttribute('t'),
            v = nodes(c, 'v')[0]?.textContent || ''
          const val = t === 's' ? strings[integer(v)] : t === 'inlineStr' ? nodes(c, 'is')[0]?.textContent : v
          if (val == null || (chars += val.length) > maxBytes) throw Error('文本值缺失或过长')
          while (cols.length < ix) cols.push('')
          cols.push(val.trim())
        }
        return cols
      })
      .filter((r) => r.some(Boolean)),
  )
}
export const adFields = [
  '计划ID',
  '观测时间',
  '累计消耗(元)',
  '付费播放',
  '组件点击',
  '平台添加',
  '计数周期',
  '期初基线',
  '曝光',
  '账户ID',
]
export const naturalFields = [
  '回执ID',
  '观测时间',
  '窗口',
  '播放',
  '点赞',
  '评论',
  '收藏',
  '转发',
  '均播秒',
  '2s留存',
  '3s留存',
  '5s留存',
  '完播率',
  '主页访问',
  '新增关注',
  '自然加微',
  '高频原话',
]
const aliases = [
  /计划|planid/i,
  /时间|日期|time|observed/i,
  /消耗|花费|spend/i,
  /播放|views/i,
  /点击|click/i,
  /添加|加微|adds/i,
  /周期|scope/i,
  /基线|baseline/i,
  /曝光|impression/i,
  /账户|账号|accountid/i,
]
export function autoMap(head: string[], organic: boolean) {
  return (organic ? naturalFields : adFields).map((label, i) =>
    head.findIndex((x) =>
      organic ? (i === 1 ? aliases[1].test(x) : x.includes(label)) : aliases[i].test(x),
    ),
  )
}
function instant(v: string, at: number) {
  const raw =
    +v > 35000 && +v < 65000
      ? new Date(Math.round((+v - 25569) * 86400) * 1000).toISOString().slice(0, 19)
      : v.replace(' ', 'T').replaceAll('/', '-')
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:\d\d)?$/.test(raw))
    throw Error('时间须含年月日与时分')
  const t = Date.parse(/Z$|[+-]\d\d:\d\d$/.test(raw) ? raw : raw + '+08:00')
  if (
    !Number.isFinite(t) ||
    t > at ||
    new Date(raw.slice(0, 10) + 'T00:00:00Z').toISOString().slice(0, 10) !== raw.slice(0, 10)
  )
    throw Error('时间无效或晚于当前时间')
  return new Date(t).toISOString()
}
export type ImportResult = {
  accepted: number
  skipped: number
  issues: string[]
  batchId: string
  at: string
  type: string
  by: string
}
export function ingest(
  d: DB,
  rows: string[][],
  organic: boolean,
  by: string,
  source = '本机导表',
  at = Date.now(),
): ImportResult {
  checked(rows)
  const batchId = uid(),
    m = d.media,
    issues: string[] = []
  let skipped = 0,
    accepted = 0
  const ads: AdSnapshot[] = [],
    natural: OrganicSnapshot[] = []
  const count = (v: string) => (v === '' || v == null ? undefined : integer(v))
  const decimal = (v: string, limit = 100) => {
    if (!v) return undefined
    const n = Number(v.replace(/%$/, ''))
    if (!Number.isFinite(n) || n < 0 || n > limit) throw Error('请核对留存与时长')
    return n
  }
  rows.slice(1).forEach((row, i) => {
    try {
      const [id, time, ...v] = row,
        observedAt = instant(time, at)
      if (organic) {
        const r = d.cards.flatMap(receiptsFor).find((r) => r.id === id && id)
        const window = windows.find(
          (w) => w === v[0] || (w === 'total' && v[0] === '累计') || (w === '7d' && v[0] === '7天'),
        )
        if (
          !window ||
          !r ||
          Date.parse(observedAt) - Date.parse(r.at) <
            { '24h': 24, '72h': 72, '7d': 168, total: 0 }[window] * 3600000
        )
          throw Error('回执、窗口或发布时间不匹配')
        natural.push({
          receiptId: id,
          window,
          observedAt,
          source,
          plays: integer(v[1]),
          likes: integer(v[2]),
          comments: integer(v[3]),
          saves: integer(v[4]),
          shares: integer(v[5]),
          avgWatchSec: decimal(v[6], 86400),
          hold2s: decimal(v[7]),
          hold3s: decimal(v[8]),
          hold5s: decimal(v[9]),
          finishRate: decimal(v[10]),
          profileVisits: count(v[11]),
          newFollows: count(v[12]),
          organicAdds: count(v[13]),
          commentHighlights: v[14] ? [v[14]] : [],
        })
      } else {
        const p = m.plans.find((p) => p.id === id)
        if (!p || (v[7] && p.accountId !== v[7])) throw Error('计划与投放账户不匹配')
        const scope = v[4] || 'lifetime'
        if (!['daily', '每日', '日清零', '累计', 'lifetime'].includes(scope)) throw Error('未知计数周期')
        ads.push({
          planId: id,
          accountId: p.accountId,
          observedAt,
          batchId,
          source,
          counterScope: ['daily', '每日', '日清零'].includes(scope) ? 'daily' : 'lifetime',
          baseline: ['是', '1', 'true'].includes(v[5]),
          spendFen: /分|spendfen/i.test(rows[0][2]) ? integer(v[0]) : fen(v[0]),
          views: integer(v[1]),
          clicks: integer(v[2]),
          adds: integer(v[3]),
          impressions: count(v[6]),
        })
      }
    } catch (e) {
      issues.push('第 ' + (i + 2) + ' 行 · ' + (e as Error).message)
    }
  })
  const sort = (a: { observedAt: string }, b: { observedAt: string }) =>
    Date.parse(a.observedAt) - Date.parse(b.observedAt)
  for (const x of natural.sort(sort)) {
    const old = m.organic.find(
      (o) => official(o) && o.receiptId === x.receiptId && o.window === x.window && sort(o, x) === 0,
    )
    if (old) {
      const same = Object.keys(x).every(
        (k) =>
          k === 'source' ||
          k === 'observedAt' ||
          JSON.stringify(old[k as keyof OrganicSnapshot]) === JSON.stringify(x[k as keyof OrganicSnapshot]),
      )
      if (same) skipped++
      else issues.push(x.receiptId + ' 同窗同时刻冲突')
    } else {
      m.organic.push(x)
      accepted++
    }
  }
  const touched = new Set<string>()
  // Reject every conflicting observation within a batch, independent of file order.
  const groups = new Map<string, AdSnapshot[]>()
  for (const x of ads) {
    const k = JSON.stringify([x.accountId, x.planId, x.counterScope, x.observedAt])
    const group = groups.get(k) || []
    group.push(x)
    groups.set(k, group)
  }
  const candidates: AdSnapshot[] = []
  for (const group of groups.values()) {
    const first = group[0]
    if (group.some((x) => JSON.stringify(x) !== JSON.stringify(first))) {
      issues.push(first.planId + ' ' + first.observedAt + ' 同时刻冲突 · 隔离 ' + group.length + ' 行')
      continue
    }
    candidates.push(first)
    skipped += group.length - 1
  }
  for (const x of candidates.sort(sort)) {
    const history = m.snapshots.filter(
      (s) => s.planId === x.planId && s.accountId === x.accountId && official(s),
    )
    const before = difference(history, at),
      after = difference([...history, x], at)
    if (after.duplicates > before.duplicates) {
      skipped++
      continue
    }
    const bad = after.issues.find(
      (k) =>
        !k.includes('缺期初') &&
        after.issues.filter((t) => t === k).length > before.issues.filter((t) => t === k).length,
    )
    if (bad) {
      issues.push(x.observedAt + ' · ' + bad)
      continue
    }
    m.snapshots.push(x)
    accepted++
    touched.add(x.planId)
  }
  if (touched.size) m.snapshots.sort(sort)
  for (const id of touched) {
    const diff = difference(
      m.snapshots.filter((s) => s.planId === id),
      at,
    )
    issues.push(...diff.issues)
    event(m.plans.find((p) => p.id === id)!, by, '更新累计快照')
  }
  const result = {
    batchId,
    type: organic ? '自然流量' : '投流累计',
    by,
    at: new Date(at).toISOString(),
    accepted,
    skipped,
    issues,
  }
  ;(m.imports ??= []).unshift(result)
  return result
}
