import { ratio } from '../../shared/metrics/calculator.mjs'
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
  const label = content => [{ content,style:{ bold:true } }]
  const pairTable = (rows,widths) => b.root(b.table(rows.map(([k,v,k2,v2]) =>
    [label(k),v,label(k2),v2]),widths,{ headerRow:false }))
  const palette = (background_color,emoji_id) => ({ background_color,border_color:background_color,emoji_id })
  const rating = safe(dossier.rating ?? dossier.status)
  const red = /高空耗|避坑|不达标/.test(rating)
  const color = red ? palette(1,'warning') : /爆款|达标/.test(rating) ? palette(4,'trophy') : palette(3,'bulb')
  b.anchor('top.verdict')
  b.root(b.callout([
    b.text([...label('老板 15 秒结论｜'+rating),{ content:'  —  '+verdict }]),
    b.text((red ? '核心死因：' : '核心胜因：')+safe(dossier.reason ?? dossier.analysis?.hypotheses?.[0]?.text),'text',{ bold:true }),
    b.text([...label('下一步最高优动作：'),{ content:actions[0]?.row.join(' · ') ?? '待核' }]),
  ],color))
  const pct = (n,d) => ratio(n,d,100,1)
  const percent = n => n==null ? '待核' : n.toFixed(1).replace(/\.0$/,'')+'%'
  const progress = pct(m.spendFen,m.budgetFen)
  const net = count(sales.total), valid = count(sales.valid), won = count(sales.won)
  const unit = n => money(ratio(m.spendFen,n,1,0))
  const netRate = pct(net,m.addPeople)
  const cpm = m.cpmYuan != null ? '¥' + m.cpmYuan.toFixed(2) : money(ratio(m.spendFen,m.impressions,1000,0))
  const reach = m.totalPlays ?? (paid ? m.paidPlays : m.organicPlays)
  const reachUnit = m.totalPlays != null ? ' 播' : paid ? ' 付费播' : ' 自然播'
  const plays = reach == null ? '待核' : reach >= 10000 ? (reach/10000).toFixed(2)+' 万' + reachUnit.trim() : display(reach, reachUnit)
  const cards = [
    financial ? [5,'moneybag','投流消耗 / 进度',money(m.spendFen)+' · '+percent(progress),
      '空耗 '+money(m.idleSpendFen)+' · 占 '+percent(m.idleSpendPct)]
      : [5,'eyes','自然播放 / 总播放',display(m.organicPlays),'总播放 '+display(m.totalPlays)],
    financial ? [4,'dart','净客资 / 单成本',display(net,' 人')+' · '+unit(net),
      '平台添加 '+display(m.addPeople)+' · 净率 '+percent(netRate)]
      : [4,'dart','留存 / 完播',percent(m.retentionPct),'完播率 '+percent(m.completionPct)],
    [6,'bar_chart','曝光 / 点击转化',plays+' · '+display(m.clickPeople,' 人'),
      financial ? 'CPM '+cpm+' · 点转加 '+percent(m.clickedToAddedPct) : '分享 '+display(m.shares,' 次')],
    [2,'speech_balloon','互动 / 销售闭环','有效咨询 '+display(valid)+' · 分享 '+display(m.shares),
      '成交 '+(won==null ? '待回传' : display(won,' 单'))],
  ]
  const columns = cards.map(([tone,emoji,title,main,sub],i) => {
    b.anchor('top.kpi.slot'+(i+1))
    const gray = { text_color:7 }
    return b.column(b.callout([b.text([{ content:title+'\n',style:gray },
      { content:main,style:{ bold:true,text_color:tone } },{ content:'\n'+sub,style:gray }])],palette(tone,emoji)))
  })
  b.anchor('top.identity')
  b.root(b.grid(columns))
  pairTable([
    ['视频编号 / 评级',[...label(videoId),{ content:'  '+rating,style:{ bold:true,background_color:color.background_color } }],
      '出镜IP与账号',safe(dossier.ipAccount)],
    ['流量方式',paid ? '投流' : '自然流','业务线与推广产品',safe(dossier.lineProduct)],
    ['发布日期',safe(dossier.publishDate),'成片规格',safe(dossier.specification)],
    ['声画硬体检',safe(dossier.avOverview),'原视频入口',videoEntry],
    ['可复用标签',safe(dossier.reuseTags),'复盘状态',safe(dossier.syncStatus)],
  ],[115,285,115,285])
  header('sec1.chart','01 效果漏斗与投流画像',1)
  b.root(b.image('chart',sha256(chartSvg),800,460))
  header('sec1.funnel','效果漏斗')
  function stage(name,value,rate,efficiency,{ good=60, goodText='表现达标', warnText='待优化' }={}) {
    const n = rate==null || rate<=0 ? 0 : Math.max(1,Math.min(10,Math.round(rate/10)))
    const signal = rate==null ? '⚪ 待核' : rate===0 ? '🔴 暂无转化' :
      rate>100 ? '🟡 核对统计口径' : rate>=good ? '🟢 '+goodText : '🟡 '+warnText
    return [label(name),value,[{ content:'█'.repeat(n)+'░'.repeat(10-n)+' '+percent(rate),
      style:{ inline_code:true } }],efficiency,signal]
  }
  const total = '总播放量 '+display(m.totalPlays)+'\n自然播放 '+display(m.organicPlays)
  const exposureBase = m.impressions ?? (paid ? m.paidPlays : m.totalPlays)
  table([['漏斗环节','真实数据','进度 / 转化率可视化',financial ? '核心效率 / 单价' : '关键指标','信号诊断'],
    stage(financial ? '① 预算与展示' : '① 曝光与播放',total,financial ? progress : pct(m.organicPlays,m.totalPlays),
      financial ? 'CPM '+cpm+'\n付费播 '+display(m.paidPlays) : paid ? '付费播 '+display(m.paidPlays) : '留存 '+percent(m.retentionPct),
      financial ? { good:80, goodText:'跑量稳健', warnText:'持续观察跑量进度' }
        : { good:35, goodText:'自然留存良好', warnText:'核对前3秒留人' }),
    stage('② 组件点击',display(m.clickPeople,' 人')+' · '+display(m.clickCount,' 次'),pct(m.clickPeople,exposureBase),
      financial ? unit(m.clickPeople)+' / 人' : '点击 / 曝光',
      { good:0.15, goodText:'点击转化活跃', warnText:'点击偏平，可优化顶部大字' }),
    stage(paid ? '③ 平台添加' : '③ 互动承接',paid ? display(m.addPeople,' 人')+' · '+display(m.addCount,' 次') : display(m.shares,' 次'),
      paid ? m.clickedToAddedPct : pct(m.shares,m.organicPlays),financial ? money(m.costPerAddedFen)+' / 人' : paid ? '点转加' : '分享 / 播放',
      { good:10, goodText:'承接效率健康', warnText:'检查引导语与入口' }),
    stage(paid ? '④ 去重净客资' : '④ 核心转化',paid ? display(net,' 人') : '完播 '+percent(m.completionPct),
      paid ? netRate : m.completionPct,financial ? unit(net)+' / 个' : paid ? '去重 / 添加' : '完播率',
      { good:60, goodText:'净率达标可复用', warnText:'核对客资去重质量' }),
    stage('⑤ 销售有效 / 成交',display(valid,' 人')+' · '+display(won,' 单'),pct(valid,net),
      financial ? unit(valid)+' / 有效' : '有效 / 去重',
      { good:40, goodText:'受众精准可放量', warnText:'跟进销售咨询质量' }),
  ],[125,135,185,145,210])
  header('sec1.profile',financial ? '投流画像与口径' : '互动与数据口径')
  pairTable(financial ? [
    ['互动表现','分享 '+display(m.shares),'付费播放',display(m.paidPlays)],
    ['投放策略',safe(dossier.strategy),'计划编号',safe(dossier.planId)],
    ['定向人群',safe(dossier.targeting),'数据口径','点击与添加分列人数、次数'],
    ['现金',money(m.cashFen),'微信豆',money(m.beansFen)+' · '+display(m.beansCount,' 豆')],
  ] : [
    ['互动表现','分享 '+display(m.shares),'自然播放',display(m.organicPlays)],
    ['留存率',percent(m.retentionPct),'完播率',percent(m.completionPct)],
    ['点击人数',display(m.clickPeople),'点击次数',display(m.clickCount)],
    ['数据口径','分列人数与次数','来源说明','按实测记录，不推算自然播放'],
  ],[125,275,125,275])
  header('sec2.frames','02 关键帧与五幕叙事',1)
  b.root(b.grid(Array.from({ length: 4 }, (_, i) => {
    const frame = dossier.frames?.[i]
    const bytes = frameBytes(frame)
    const image = b.image('frame' + i, bytes ? sha256(bytes) : null, 180, 102)
    return b.column(image, b.text('镜头 ' + (i+1) + '  ·  ' + display(number(frame?.timeSec),'s')))
  })))
  header('sec2.story','五幕内容结构')
  table([['时间码','幕次角色','原话金句与画面要点','核心说服作用','新人下一条怎么复用'],
    ...story.map(([name,time,visual,purpose],i) => [time,
      [{ content:'①②③④⑤'[i]+' '+name,style:{ bold:true,text_color:[1,2,5,6,4][i] } }],
      (dossier.story?.[i]?.quote ? safe(dossier.story[i].quote)+'\n' : '')+visual,purpose,safe(dossier.story?.[i]?.reuse)])],
    [88,92,240,190,190])
  header('sec3.craft','03 拍剪质量体检',1)
  const advice = ['压缩重复铺垫','核对导出帧率','统一口播响度','预留峰值余量','切点跟随语义','复核停顿与气口']
  table([['环节维度','评估状态','实测表现','下一条复刻 / 精剪优化动作'],
    ...checks.map(([key,value],i) => [label(key),value==='待核' ? '🟡 待核' :
      i===3 && dossier.craft.peakDb>=0 ? '⚠️ 触顶' : '✅ 已测',value,advice[i]])],[120,92,294,294])
  header('sec4.formula','04 爆款公式与下条迭代清单',1)
  b.root(b.callout([b.text([...label('本片亮点｜'),{ content:safe(dossier.formula?.highlight ?? dossier.reason) }])],palette(3,'bulb')))
  table([['环节','可复用做法'],...['hook','proof','cta'].map((key,i) =>
    [['开场','举证','行动引导'][i],safe(dossier.formula?.[key])])],[180,620])
  header('sec4.actions','下条迭代行动')
  table([['主责','本轮行动'],[0,1].map(i => actions.map(x => x.row[i]).join('\n') || '待核')],[160,640])
  for (const { row,key } of actions) {
    b.text('【'+row[0]+'】 '+row[1],'todo')
    const todo = b.nodes.at(-1)
    todo.block_id = 'action_' + key
    b.root(todo.block_id)
  }
  header('sec5.sales','05 匿名销售质量与衍生追踪',1)
  table([['追踪维度','当前状态','回传口径与沉淀内容','对下一轮决策的作用'],
    ['去重新增',metric(net),'按核实的去重人数回传','核对真实增量'],
    ['有效咨询',metric(valid),'仅匿名汇总有效咨询','判断受众匹配度'],
    ['非目标与待核',metric(sales.invalid)+' / '+metric(sales.pending),'分列非目标与待核人数','排查引导偏差'],
    ['成交与衍生',metric(won),'仅核实成交与衍生片号','决定复用方向']],[140,120,300,240])
  header('sec5.derivatives','衍生追踪')
  const ids = (dossier.derivatives ?? []).filter(id => typeof id === 'string' && /^[A-Z]{2,12}-[A-Z0-9]{2,12}-\d{2,6}$/.test(id))
  b.root(b.text(ids.map(safe).join('  /  ') || '暂无已核实衍生作品','bullet'))
  header('sec6.transcript','06 原稿、口播逐字稿与同步记录',1)
  b.root(b.text('原稿  ·  ' + longText(dossier.manuscript),'quote'), b.text('口播逐字稿  ·  ' + transcriptSource + '  ·  ' + transcript,'quote'))
  header('sec6.evidence','6.1 证据台账',3)
  b.root(b.text((dossier.evidenceIds ?? []).map(safe).join('  /  ') || '暂无已核实证据','bullet'))
  header('sec6.workflow','6.2 同步与版本',3)
  const pacingAdvice = (dossier.advice ?? []).slice(0,3).map(safe)
  b.root(b.text('来源版本 ' + metric(dossier.version) + '  ·  同步状态 ' + safe(dossier.syncStatus) + '  ·  保留人工修改。'
    + (pacingAdvice.length ? '\n08 人工复核建议｜'+pacingAdvice.join(' · ') : '')),b.divider())
  header('protected.boss_note','6.3 老板 / 主管人工批注区',3)
  const note = []
  b.root(b.callout(note,palette(6,'bulb')))
  note.push(b.text('此处留给老板与主管手动批注，后续同步不会改写。','text',{ bold:true }),b.text('请在此批注'))
  return { sections,chartSvg,layoutVersion: LAYOUT,...b.build(anchors) }
}
