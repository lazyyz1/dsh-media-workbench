import { type Report, type Action, distinct, breakdown } from './report'

// 仅用于对照 1.1 部门协议的本机前端评审。输入须为已按权限裁剪的整个部门。
export function previewSnapshot(d: Report, personIds: string[]) {
  const allowed = new Set(personIds)
  if (d.team.some((m) => !allowed.has(m.id)) || d.events.some((e) => e.who && !allowed.has(e.who))) {
    throw new Error('该原型只演示完整部门，不能把全员合计用于受限人员范围')
  }
  const volume = (...actions: Action[]) => distinct(d.events.filter((e) => actions.includes(e.action)))
  const value = (metricId: string, label: string, n?: number, unit = '条', note = '') => ({
    metricId,
    label,
    value: n ?? null,
    unit,
    note,
  })
  const flow = [
    value('submitted', '提稿', volume('提稿')),
    value('revised', '改稿', volume('改稿')),
    value('scripts_checked', '审稿', volume('审稿')),
    value('scheduled', '安排拍摄', volume('排期')),
    value('raw', '交原片', volume('交原片')),
    value('rough', '初剪提交', volume('初剪')),
    value('fine', '精剪提交', volume('精剪')),
    value('approved', '审片通过', d.passed.length),
    value('published', '发布作品', distinct(d.posts)),
    value('receipts', '平台发布', d.posts.length, '次'),
    ...(d.withOps ? [value('reviewed', '复盘与拆解', volume('复盘', '拆解'))] : []),
  ]
  const detail = d.ads?.sample ? '演示数据' : '按有汇总的日期合计'
  const outcomes = [
    ...(d.ads
      ? [
          value('spend', '投流消耗', d.ads.spend == null ? undefined : d.ads.spend / 100, '元', detail),
          value('adds', '平台添加', d.ads.adds, '人', detail),
        ]
      : []),
    ...(d.withOps
      ? [
          value('sales_new', '销售新增', d.sales?.total, '人'),
          value('sales_valid', '有效客资', d.sales?.good, '人'),
          value('attributed', '可定位到作品', d.sales?.matched, '人'),
        ]
      : []),
  ]
  const stageRows = d.stagesNow.map((g) => ({ label: g.stage, count: g.items.length }))
  const recent = d.events
    .slice(0, 200)
    .map((e) => ({ personId: e.who || null, action: e.action, at: e.time, workId: e.card || null }))
  const late = d.pending.filter((c) => c.late || c.missed).length
  return {
    schemaVersion: 1,
    schemaRevision: '1.1',
    department: 'production',
    label: '新媒体部',
    status: 'delayed',
    watermark: null,
    coverage: {
      sampleSize: d.works.length,
      preview: true,
      from: d.dates[0],
      to: d.dates.at(-1),
      days: d.dates.length,
      ...(d.ads ? { adDays: d.ads.coverage, adSample: d.ads.sample, adAsOf: d.ads.updated ?? null } : {}),
      ...(d.withOps ? { m1AsOf: d.asOf ?? null } : {}),
      records: d.events.length,
      shown: recent.length,
    },
    metrics: [
      value('active_works', '推进作品', d.works.length),
      value('open_works', '当前待跟进', d.pending.length),
      ...flow,
      ...outcomes,
    ],
    members: d.team.map((m) => ({
      personId: m.id,
      attendance: 'unknown',
      attributes: {
        role: m.role,
        works: m.count,
        actions: m.events.length,
        pending: m.tasks.length,
        summary: breakdown(m.events).join(' · ').slice(0, 120),
      },
    })),
    sections: [
      {
        sectionId: 'outputs',
        type: 'metricGroup',
        title: '环节产出',
        metricIds: flow.map((m) => m.metricId),
      },
      { sectionId: 'current', type: 'distribution', title: '当前待跟进', rows: stageRows },
      { sectionId: 'events', type: 'records', title: '近期工作记录', rows: recent },
      ...(outcomes.length
        ? [
            {
              sectionId: 'results',
              type: 'metricGroup',
              title: '投放与获客',
              metricIds: outcomes.map((m) => m.metricId),
            },
          ]
        : []),
    ],
    alerts: late ? [{ category: 'schedule', label: '已过计划时间', count: late, severity: 'warning' }] : [],
  }
}
