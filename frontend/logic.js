// 只在前端运行。来自真实作品、平台手动补充、模拟数据的值始终分开。
export const dayCN = (t) => t?.replace('T', ' ').slice(0, 16)
export const stampCN = (t) => (t ? dayCN(t).slice(5).replace('-', '/') : '未记录')
const at = (t) => (t ? Date.parse(dayCN(t).replace(' ', 'T') + ':00+08:00') : NaN)
const after = (t, h) => new Date(at(t) + (h + 8) * 36e5).toISOString().slice(0, 16).replace('T', ' ')
export const moneyText = (n) => (n == null ? '—' : '¥' + (n / 100).toFixed(2))
export const ratio = (n, d) => (n == null || !d ? null : +((100 * n) / d).toFixed(1))
export const percentText = (n) => (n == null ? '—' : n + '%')
export const probes = {
  naturalFinish: '自然完播率',
  organicHold: '自然 3 秒留存率',
  organicShare: '每千次自然播放转发',
  organicFollow: '每千次自然播放新增关注',
  hold3s: '作品 3 秒留存率',
  finishRate: '作品完播率',
  addRate: '点击后添加比例',
  quality: '有效客户占比',
  cost: '每位有效客资成本',
}
export const probeLabel = (key, n) =>
  n == null
    ? '暂无数据'
    : key === 'cost'
      ? moneyText(n)
      : ['organicShare', 'organicFollow'].includes(key)
        ? String(n)
        : percentText(n)
export const fieldName = { plays: '播放量', hold3s: '3 秒留存', finishRate: '完播率' }
export const safeGet = (key, def = null) => {
  try {
    return JSON.parse(localStorage.getItem(key) || 'null') ?? def
  } catch {
    return def
  }
}
export const flowKey = 'xsj-media-v13/'
export const realKey = (v) => flowKey + 'm1/' + v.id + '/' + v.published
export function simulated(v) {
  const path = v.id === 1 || v.id === 7,
    intro = v.id === 4 || v.id === 2,
    bad = !path && !intro && v.id !== 8
  const adds = path ? 2 : 12
  return {
    demo: true,
    ad: { views: 14000, visitors: 120, spend: 48000, adds, cost: Math.round(48000 / adds) },
    content: { plays: 15000, finishRate: intro ? 18 : 39, hold3s: intro ? 37 : 69 },
    m1: {
      direct: true,
      full: true,
      asOf: after(v.published, 12),
      total: path ? 2 : 10,
      valid: path ? 1 : bad ? 3 : 7,
      pending: path ? 1 : 2,
      invalid: path ? 0 : bad ? 5 : 1,
      won: 1,
      tag: bad ? '人群不符' : '需求明确',
      feedback: bad
        ? '5 位非目标客户中，4 位是个人学习者，1 位只想领资料。有效咨询来自校区负责人。'
        : '有效客户主要问校区培训和具体实施流程。',
    },
  }
}
export const adKey = (r) => (r ? r.at + '-' + (r.digest || JSON.stringify(r.vals)) : 'library')
export function buildEvidence(v, rows, scope, sales) {
  const recent = (type) =>
    rows.filter((r) => r.id === v.id && r.type === type).sort((a, b) => b.at.localeCompare(a.at))[0]
  const capture = recent('ad'),
    contentRow = recent('all')
  const ad = capture
    ? {
        ...capture.vals,
        cost:
          capture.vals.adds && capture.vals.spend != null
            ? Math.round(capture.vals.spend / capture.vals.adds)
            : null,
      }
    : v.totals
  const mismatched = sales?.direct && (sales.match || 'library') !== adKey(capture)
  const m1 = mismatched ? { ...sales, direct: false } : sales
  return { demo: false, ad, m1, capture, content: contentRow?.vals || {}, contentRow, mismatched }
}
export function readMetrics(ev) {
  const s = ev.m1,
    a = ev.ad
  return {
    hold3s: ev.content.hold3s ?? null,
    finishRate: ev.content.finishRate ?? null,
    addRate: ratio(a.adds, a.visitors),
    quality: s?.direct ? ratio(s.valid, s.total) : null,
    cost: s?.direct && s.valid && s.full && a.spend != null ? Math.round(a.spend / s.valid) : null,
  }
}
export function judge(v, ev) {
  const m = readMetrics(ev),
    a = ev.ad,
    s = ev.m1
  const known = s?.direct && s.valid + s.invalid >= 5
  const result = (key, title, reason, action, metric) => ({ key, title, reason, action, metric, metrics: m })
  if (known && s.invalid >= s.valid && s.invalid >= 3 && s.tag === '人群不符')
    return result(
      'target',
      '优先核对投放人群',
      s.total +
        ' 位新增中，' +
        s.valid +
        ' 位有效，' +
        s.invalid +
        ' 位不符合目标。先核对投给了谁，再检查文案会不会让人误解。',
      '先保留原片，核对目标受众与实际咨询人群。',
      'quality',
    )
  if (a.visitors >= 15 && m.addRate != null && m.addRate < 5)
    return result(
      'path',
      '先检查点击后的添加路径',
      a.visitors + ' 人点击组件，平台记录 ' + a.adds + ' 人添加。核对结尾引导与添加页的承诺是否一致。',
      '让结尾说明用户点击后能获得什么，核对添加入口。',
      'addRate',
    )
  if (
    ev.content.plays >= 100 &&
    ((m.hold3s != null && m.hold3s < 50) || (m.finishRate != null && m.finishRate < 25))
  ) {
    const head = m.hold3s != null && m.hold3s < 50
    return result(
      'content',
      head ? '先检查开头是否说清目标人群' : '先检查案例出现得够不够早',
      (head ? '3 秒留存率 ' + m.hold3s : '完播率 ' + m.finishRate) + '%。仅凭这张截图无法确定具体流失时间。',
      head ? '先说清帮谁解决什么问题，再讲方法。' : '把案例提前，减少背景介绍。',
      head ? 'hold3s' : 'finishRate',
    )
  }
  if (known)
    return result(
      'ok',
      '用有效咨询里的问题写下一条',
      '可关联的 ' +
        s.total +
        ' 位新增中有 ' +
        s.valid +
        ' 位有效。' +
        (s.won == null ? '' : '已成交 ' + s.won + ' 位。'),
      '保留受众描述，选销售反馈中具体的问题做演示。',
      'quality',
    )
  if (!a.visitors && !a.adds && a.visitors != null && a.adds != null) {
    if (!a.spend && !a.views)
      return result(
        'wait',
        '这条素材还没有投放数据',
        '海豚暂时没有记录到消耗或浏览。',
        '在海豚确认是否已经开始投放，有浏览后再看表现。',
        'addRate',
      )
    return result(
      'wait',
      '看过的人还没有点击咨询',
      a.views ? '海豚记录了 ' + a.views + ' 次浏览，暂时没有人点击。' : '还没有人点击咨询。',
      '先检查咨询入口能不能打开，结尾有没有说明点击后能得到什么。',
      'addRate',
    )
  }
  if (a.visitors && a.adds === 0)
    return result(
      'wait',
      '有人点进来，还没有人添加',
      a.visitors + ' 人点击咨询，暂时还没有人添加。',
      '检查添加入口能否正常打开。',
      'addRate',
    )
  if (a.adds != null && a.visitors != null)
    return result(
      'wait',
      a.adds ? '加进来的客户符合预期吗？' : '先看看咨询入口好不好找',
      '有 ' +
        a.visitors +
        ' 人点击组件，平台记录 ' +
        a.adds +
        ' 人添加。' +
        (s?.direct ? '销售确认的客户还不多。' : '还需要问销售，这些人是否有实际需求。'),
      '检查视频结尾是否说清服务对象和咨询方式。',
      a.visitors ? 'addRate' : 'quality',
    )
  return result(
    'wait',
    '还需要投流效果数据',
    a.spend != null ? '已记录消耗，还需要点击人数和添加人数。' : '可直接上传海豚单条素材的后台截图。',
    '先看点击与添加，再结合销售反馈判断匹配度。',
    'addRate',
  )
}
