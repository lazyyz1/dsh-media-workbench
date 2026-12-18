import { anchors, sections, templates } from '../../shared/contracts/dossier-v2.mjs'
import { sha256 } from '../../shared/contracts/office-identity-v1.mjs'
import { BlockBuilder } from './block-builder.mjs'
import { renderDossierFunnelSvg } from './funnel-chart.mjs'
import { display, money, projectDossier } from './projection.mjs'

export const frameBytes = frame => Buffer.isBuffer(frame) ? frame : frame?.png
const roleNames = new Map([['boss','负责人'],['editor','剪辑'],['shooter','拍摄'],['ops','运营'],['media_buyer','投放']])

export function buildDossierV2Plan(dossier, { visibilityTier = 'sanitized' } = {}) {
  const { videoId, mode, financial, safe, count, number, m, checks, funnel, verdict, story } = projectDossier(dossier, visibilityTier)
  const paid = mode === 'paid'
  const b = new BlockBuilder()
  const header = (id, text, level = 2) => {
    b.anchor(id)
    b.root(b.text(text, 'heading' + level))
  }
  const table = (rows, widths) => b.root(b.table(rows, widths))
  const sales = dossier.sales ?? {}
  const metric = value => display(count(value))
  const chartSvg = renderDossierFunnelSvg(dossier, { visibilityTier })
  b.anchor('top.verdict')
  b.root(b.callout([b.text('15 秒速览  ·  ' + videoId, 'text', { bold: true }), b.text(verdict)]))
  const cards = [
    financial ? ['spend','累计消耗',money(m.spendFen)] : ['leads',paid ? '付费播放' : '自然播放',display(paid ? m.paidPlays : m.organicPlays)],
    ['leads',paid ? '平台添加人数' : '留存率',paid ? display(m.addPeople) : display(m.retentionPct,'%')],
    ['clicks',paid ? '点击人数' : '完播率',paid ? display(m.clickPeople) : display(m.completionPct,'%')],
    ['sales',paid ? '有效咨询' : '分享次数',paid ? metric(sales.valid) : display(m.shares)],
  ]
  const columns = cards.map(([key,label,value],i) => {
    b.anchor('top.kpi.' + key)
    return b.column(b.text(label),b.text(value,'text',{ bold: true, text_color: [4,5,6,3][i] }))
  })
  b.anchor('top.identity')
  b.root(b.grid(columns))
  table([['永久片号','观测类型','平台','版本'],
    [videoId,paid ? '投放' : '自然流',safe(dossier.platform),metric(dossier.version)]],[260,180,200,160])
  header('sec1.chart','01   效果与节奏',1)
  b.root(b.image('chart',sha256(chartSvg),800,460))
  header('sec1.funnel','效果漏斗')
  const rows = funnel.map(([name,n,suffix]) => [name,display(n,suffix)])
  if (paid) rows.push(['点击次数',display(m.clickCount)],['添加次数',display(m.addCount)],
    ['点击转添加（人数）',display(m.clickedToAddedPct,'%')],['每万付费播放添加',display(m.addsPer10kPaid)])
  if (financial) rows.push(['累计消耗',money(m.spendFen)],['添加成本',money(m.costPerAddedFen)],['空耗率',display(m.idleSpendPct,'%')])
  table([['阶段 / 指标','观测结果'],...rows],[410,390])
  if (financial) {
    header('sec1.targeting','计划与定向')
    table([['计划编号','目标人群','预算'],[safe(dossier.planId),safe(dossier.targeting),money(m.budgetFen)]],[260,340,200])
  }
  header('sec2.frames','02   关键帧与叙事',1)
  b.root(b.grid(Array.from({ length: 4 }, (_, i) => {
    const frame = dossier.frames?.[i]
    const bytes = frameBytes(frame)
    const image = b.image('frame' + i, bytes ? sha256(bytes) : null, 180, 102)
    return b.column(image, b.text('镜头 ' + (i+1) + '  ·  ' + display(number(frame?.timeSec),'s')))
  })))
  header('sec2.story','五幕内容结构')
  table([['幕','起点','画面','作用'],...story],[110,110,300,280])
  header('sec3.craft','03   拍剪硬体检',1)
  table([['检测项','FFmpeg 观测值'],...checks],[360,440])
  header('sec4.formula','04   可复用结构与迭代',1)
  table([['环节','可复用做法'],...['hook','proof','cta'].map((key,i) =>
    [['开场','举证','行动引导'][i],safe(dossier.formula?.[key])])],[180,620])
  header('sec4.actions','下条迭代行动')
  const items = dossier.analysis?.recommendations ?? dossier.actions ?? []
  if (!Array.isArray(items) || items.length > 12) throw new Error('Invalid actions')
  const actions = items.length ? items.map(a => [roleNames.get(a.role) ?? '待分配', safe(a.action)])
    : [['待分配','补充下一条验证动作']]
  table([['主责','动作'],...actions],[160,640])
  for (const row of actions) b.root(b.text(row.join('  ·  '),'todo'))
  header('sec5.sales','05   匿名转化与衍生作品',1)
  table([['去重新增','有效咨询','非目标','待核实','成交'],
    ['total','valid','invalid','pending','won'].map(k => metric(sales[k]))],[160,160,160,160,160])
  header('sec5.derivatives','衍生追踪')
  const ids = (dossier.derivatives ?? []).filter(id => typeof id === 'string' && /^[A-Z]{2,12}-[A-Z0-9]{2,12}-\d{2,6}$/.test(id))
  b.root(b.text(ids.join('  /  ') || '暂无已核实衍生作品','bullet'))
  header('sec6.transcript','06   原稿、听写与证据',1)
  b.root(b.text('原稿  ·  ' + safe(dossier.manuscript),'quote'), b.text('听写  ·  ' + safe(dossier.transcript),'quote'))
  header('sec6.evidence','6.1 证据台账',3)
  b.root(b.text((dossier.evidenceIds ?? []).map(safe).join('  /  ') || '暂无已核实证据','bullet'))
  header('sec6.workflow','6.2 同步与版本',3)
  b.root(b.text('来源版本 ' + metric(dossier.version) + '  ·  仅同步受管内容，保留人工修改。'),b.divider())
  header('protected.boss_note','6.3 老板 / 主管人工批注区',3)
  b.root(b.text('此处留给老板与主管手动批注，后续同步不会改写。'))
  const allowed = anchors.filter(a => a.immutable || templates[mode].writable.includes(a.id)
    && (financial || !['top.kpi.spend','sec1.targeting'].includes(a.id)))
  return { sections, chartSvg, ...b.build(allowed) }
}
