// 海豚素材的浏览数不一定是付费播放，分开保留。
export const adLabels = {
  spend: '消耗金额',
  views: '加热浏览',
  visitors: '组件点击人数',
  adds: '成功添加人数',
  paidViews: '付费播放量',
  totalPlays: '总播放量',
  leads: '总客资数',
  clicks: '组件点击次数',
  cpm: '千次展示成本',
  idle: '空耗金额',
  ctr: '组件点击率',
  progress: '加热进度',
}
export const moneyKeys = ['spend', 'cpm', 'idle']
export const terms = {
  paidViews: ['付费播放量', '付费播放', '付费浏览量', '付费浏览'],
  totalPlays: ['总播放量', '总播放'],
  leads: ['总客资数', '总客资'],
  clicks: ['组件点击次数', '点击组件次数'],
  cpm: ['千次展示成本', '千次展现成本', 'CPM'],
  idle: ['空耗金额', '空耗值', '空耗'],
  ctr: ['组件点击率'],
  progress: ['加热进度', '消耗进度'],
  spend: ['累计消耗金额', '实际消耗金额', '消耗金额', '已消耗金额', '投放消耗', '累计消耗', '已消耗'],
  visitors: ['组件点击人数', '点击组件人数', '点击人数'],
  adds: [
    '成功添加通讯录人数',
    '成功添加企业微信人数',
    '添加通讯录人数',
    '成功添加人数',
    '添加企微人数',
    '添加人数',
    '平台添加',
    '净客资数',
    '净客资',
  ],
  views: ['加热浏览量', '加热浏览', '浏览量', '浏览数', '浏览'],
}
const clean = (s) => s.normalize('NFKC').replace(/[\s:,，￥¥元]/g, '')
const value = (s) => {
  const match = clean(s)
    .replace(/点击[↑↓]?\d+$/, '')
    .replace(/%$/, '')
    .match(/^(\d+(?:\.\d+)?)(万)?(?:人|次)?$/)
  return !match ? undefined : +match[1] * (match[2] ? 10000 : 1)
}
export function readAd(words, text = '', keys = terms) {
  const fields = {},
    weak = []
  const ordered = Object.values(keys)
    .flat()
    .sort((a, b) => b.length - a.length)
  const rows = text
    ? text
        .replace(/(\s*\n\s*)(?=[¥￥\d])/g, ' ')
        .replace(new RegExp('(' + ordered.join('|') + ')', 'g'), '\n$1')
        .split(/\n/)
        .map((text, i) => ({ text, x: 0, y: i * 40, w: 100, h: 10 }))
    : words
  for (const [k, names] of Object.entries(keys)) {
    const found = []
    for (const w of rows) {
      const str = clean(w.text),
        name = names.find((t) => str.startsWith(t))
      if (!name) continue
      const tail = str.slice(name.length).replace(/^[?？]+/, '')
      let n = value(text ? tail.match(/^\d+(?:\.\d+)?万?/)?.[0] || '' : tail)
      if (n == null && !tail && !text) {
        const candidates = words
          .filter((t) => t !== w && value(t.text) != null)
          .map((t) => {
            const top = t.y - w.y,
              dx = t.x - w.x,
              near = Math.max(16, w.h || 16)
            const dist =
              top > near * 0.6 && top < near * 5 && Math.abs(dx) < Math.max(near * 2, w.w * 0.55)
                ? top + Math.abs(dx)
                : Math.abs(top) < near * 0.6 && dx >= w.w * 0.7 && dx < w.w + near * 6
                  ? dx - w.w + Math.abs(top) + near
                  : Infinity
            return { dist, n: value(t.text) }
          })
          .filter((t) => Number.isFinite(t.dist))
          .sort((a, b) => a.dist - b.dist)
        if (candidates.length) {
          n = candidates[0].n
          weak.push(k)
        }
      }
      if (n != null) found.push(n)
    }
    if (found.length === 1 && (!['progress', 'ctr'].includes(k) || found[0] <= 100)) fields[k] = found[0]
    if (found.length > 1) weak.push(k)
  }
  return { fields, weak: [...new Set(weak)] }
}

export const isAd = (fields) => Object.keys(fields).some((k) => !['views', 'totalPlays'].includes(k))
export const salesKeys = {
  total: ['新增客户', '新增客资', '首次新增', '新增'],
  valid: ['有效客户', '有效客资', '有效人数', '有效'],
  invalid: ['非目标客户', '非目标', '无效客户', '无效', '不符合目标'],
  pending: ['待确认', '待核实', '未核实'],
  won: ['已成交', '成交人数', '成交'],
}
export function readSales(words, text = '') {
  const parsed = readAd(words, text.replace(/无效/g, '非目标'), salesKeys)
  const vals = parsed.fields
  if (text)
    for (const [k, names] of Object.entries(salesKeys)) {
      if (vals[k] != null) continue
      const found = text.match(
        new RegExp('(?:^|[，,、。\\s])([0-9]+)(?:个|位|人)(?:' + names.join('|') + ')'),
      )
      if (found) vals[k] = +found[1]
    }
  for (const k of Object.keys(vals)) if (!Number.isSafeInteger(vals[k]) || vals[k] > 99999) delete vals[k]
  const { total, valid, invalid, pending } = vals
  if (total == null && [valid, invalid, pending].every(Number.isFinite))
    vals.total = valid + invalid + pending
  if (
    Number.isFinite(total) &&
    Number.isFinite(valid) &&
    Number.isFinite(invalid) &&
    total >= valid + invalid &&
    pending == null
  )
    vals.pending = total - valid - invalid
  return vals
}
