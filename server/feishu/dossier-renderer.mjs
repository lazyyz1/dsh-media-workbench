import { anchors, sections } from '../../shared/contracts/dossier-v2.mjs'
import { sha256 } from '../../shared/contracts/office-identity-v1.mjs'
import { LAYOUT, validId } from './kb-targets.mjs'
import { BlockBuilder, digest } from './block-builder.mjs'
import { renderDossierFunnelSvg } from './funnel-chart.mjs'
import { display, money, policyOf, projectDossier } from './projection.mjs'

export const frameBytes = frame => Buffer.isBuffer(frame) ? frame : frame?.png
const roleNames = new Map([['boss','负责人'],['editor','剪辑'],['shooter','拍摄'],['ops','运营'],['media_buyer','投放']])

export function buildDossierV2Plan(dossier, options = {}) {
  const projectionPolicy = policyOf(options)
  const { videoId,mode,financial,longText,safe,count,number,m,checks,verdict,story,videoEntry,transcriptSource,transcript }
    = projectDossier(dossier,projectionPolicy,options.approvedOrigins)
  const paid = mode === 'paid'
  const b = new BlockBuilder()
  const header = (id, text, level = 2) => {
    b.anchor(id)
    b.root(b.text(text, 'heading' + level))
  }
  const table = (rows, widths) => b.root(b.table(rows, widths))
  const sales = dossier.sales ?? {}
  const metric = value => display(count(value))
  const chartSvg = renderDossierFunnelSvg(dossier, { projectionPolicy })
  const items = dossier.analysis?.recommendations ?? dossier.actions ?? []
  if (!Array.isArray(items) || items.length > 12) throw new Error('Invalid actions')
  const actions = items.map(item => {
    const row = [roleNames.get(item.role) ?? '待分配',safe(item.action)]
    const key = item.action_id ?? digest(row)
    if (!validId(key)) throw new Error('Invalid action id')
    return { row,key }
  })
  if (new Set(actions.map(x => x.key)).size !== actions.length) throw new Error('Duplicate action id')
  b.anchor('top.verdict')
  b.root(b.callout([b.text('15 秒结论  ｜  ' + safe(dossier.status ?? dossier.rating), 'text', { bold: true }),
    b.text(verdict), b.text('核心胜因或死因  ·  ' + safe(dossier.reason)),
    b.text('下一步  ·  ' + (actions[0]?.row.join('  ·  ') ?? '待核'))]))
  const cards = [
    financial ? ['累计消耗',money(m.spendFen)] : [paid ? '付费播放' : '自然播放',display(paid ? m.paidPlays : m.organicPlays)],
    [paid ? '平台添加人数' : '留存率',paid ? display(m.addPeople) : display(m.retentionPct,'%')],
    [paid ? '点击人数' : '完播率',paid ? display(m.clickPeople) : display(m.completionPct,'%')],
    [paid ? '有效咨询' : '分享次数',paid ? metric(sales.valid) : display(m.shares)],
  ]
  const columns = cards.map(([label,value],i) => {
    b.anchor('top.kpi.slot' + (i+1))
    return b.column(b.text(label),b.text(value,'text',{ bold: true, text_color: [4,5,6,3][i] }))
  })
  b.anchor('top.identity')
  b.root(b.grid(columns))
  table([['基础信息','内容'],['视频唯一编号',videoId],['出镜IP与账号',safe(dossier.ipAccount)],
    ['业务线与推广产品',safe(dossier.lineProduct)],['发布日期',safe(dossier.publishDate)],
    ['流量方式',paid ? '投流' : '自然流'],['当前效果评级',safe(dossier.rating)],
    ['成片规格',safe(dossier.specification)],['声画概览',safe(dossier.avOverview)],
    ['原视频入口',videoEntry],['可复用标签',safe(dossier.reuseTags)]],[230,570])
  header('sec1.chart','01 效果漏斗与投流画像',1)
  b.root(b.image('chart',sha256(chartSvg),800,460))
  header('sec1.funnel','效果漏斗')
  const na = '不适用'
  const ad = (value,suffix) => paid ? display(value,suffix) : na
  const funds = (label,value) => financial ? [label,value] : ['—',na]
  const rows = [['总播放量',display(m.totalPlays)],['自然播放',display(m.organicPlays)],
    ['留存率',display(m.retentionPct,'%')],['完播率',display(m.completionPct,'%')],['分享次数',display(m.shares)],
    ['付费播放',ad(m.paidPlays)],['展示次数',ad(m.impressions)],['点击人数',ad(m.clickPeople)],['点击次数',ad(m.clickCount)],
    ['添加人数',ad(m.addPeople)],['添加次数',ad(m.addCount)],['有效咨询',metric(sales.valid)],
    ['点击转添加（人数）',ad(m.clickedToAddedPct,'%')],['每百次点击添加',ad(m.addsPer100ClicksPct)],
    ['每万付费播放添加',ad(m.addsPer10kPaid)],['客资产出率',ad(m.leadYieldPct,'%')],
    funds('累计消耗',money(m.spendFen)),funds('添加成本',money(m.costPerAddedFen)),
    funds('空耗金额',money(m.idleSpendFen)),funds('空耗率',display(m.idleSpendPct,'%')),
    funds('每千付费播放成本',display(m.cpmYuan,' 元')),funds('现金',money(m.cashFen)),
    funds('微信豆金额与数量',money(m.beansFen) + ' / ' + display(m.beansCount,' 豆'))]
  table([['阶段 / 指标','观测结果'],...rows],[410,390])
  header('sec1.profile','投流画像')
  table([['计划编号','目标人群',financial ? '预算' : '补充信息'],
    financial ? [safe(dossier.planId),safe(dossier.targeting),money(m.budgetFen)] : [na,na,na]],[260,340,200])
  header('sec2.frames','02 关键帧与五幕叙事',1)
  b.root(b.grid(Array.from({ length: 4 }, (_, i) => {
    const frame = dossier.frames?.[i]
    const bytes = frameBytes(frame)
    const image = b.image('frame' + i, bytes ? sha256(bytes) : null, 180, 102)
    return b.column(image, b.text('镜头 ' + (i+1) + '  ·  ' + display(number(frame?.timeSec),'s')))
  })))
  header('sec2.story','五幕内容结构')
  table([['幕','起点','画面','作用'],...story],[110,110,300,280])
  header('sec3.craft','03 拍剪质量体检',1)
  table([['检测项','画面与声音实测值'],...checks],[360,440])
  header('sec4.formula','04 爆款公式与下条迭代清单',1)
  table([['环节','可复用做法'],...['hook','proof','cta'].map((key,i) =>
    [['开场','举证','行动引导'][i],safe(dossier.formula?.[key])])],[180,620])
  header('sec4.actions','下条迭代行动')
  table([['主责','本轮行动'],[0,1].map(i => actions.map(x => x.row[i]).join('\n') || '待核')],[160,640])
  for (const { row,key } of actions) {
    b.text(row.join('  ·  '),'todo')
    const todo = b.nodes.at(-1)
    todo.block_id = 'action_' + key
    b.root(todo.block_id)
  }
  header('sec5.sales','05 匿名销售质量与衍生追踪',1)
  table([['去重新增','有效咨询','非目标','待核实','成交'],
    ['total','valid','invalid','pending','won'].map(k => metric(sales[k]))],[160,160,160,160,160])
  header('sec5.derivatives','衍生追踪')
  const ids = (dossier.derivatives ?? []).filter(id => typeof id === 'string' && /^[A-Z]{2,12}-[A-Z0-9]{2,12}-\d{2,6}$/.test(id))
  b.root(b.text(ids.map(safe).join('  /  ') || '暂无已核实衍生作品','bullet'))
  header('sec6.transcript','06 原稿、口播逐字稿与同步记录',1)
  b.root(b.text('原稿  ·  ' + longText(dossier.manuscript),'quote'), b.text('口播逐字稿  ·  ' + transcriptSource + '  ·  ' + transcript,'quote'))
  header('sec6.evidence','6.1 证据台账',3)
  b.root(b.text((dossier.evidenceIds ?? []).map(safe).join('  /  ') || '暂无已核实证据','bullet'))
  header('sec6.workflow','6.2 同步与版本',3)
  b.root(b.text('来源版本 ' + metric(dossier.version) + '  ·  同步状态 ' + safe(dossier.syncStatus) + '  ·  保留人工修改。'),b.divider())
  header('protected.boss_note','6.3 老板 / 主管人工批注区',3)
  b.root(b.text('此处留给老板与主管手动批注，后续同步不会改写。'))
  return { sections,chartSvg,layoutVersion: LAYOUT,...b.build(anchors) }
}
