import {el,action,section,muted,fold,field} from '../ui.mjs'
import {metrics,format,funds,plays,adds,money} from '../core/metrics.mjs'
import {breakdown,rank,conversion,measures} from './insights.mjs'
import {today,shift} from '../core/calendar.mjs'
import {dailyBrief} from './summary.mjs'

const values=(fields,data)=>el('dl',{},Object.entries(fields).map(([k,text])=>{
  const {value,note}=data[k]
  return el('div',{},el('dt',{},text),el('dd',{'data-field':k},format(k,value),note && muted(note)))
}))
const flow={candidate:'待确认候选',conflict_halted:'冲突停账',confirmed:'已确认记录',rejected:'已拒绝'}
export function sale(s) {
  const title=s.businessDate+' · '+s.platform+' / '+s.accountId
  return el('div',{class:'sale'},muted(title),
    s.trackingCode && muted('追踪码 '+s.trackingCode+' · 来源指纹 '+s.sourceRefHash.slice(0,12)),
    s.platformAdds!=null && muted('销售表记录的平台添加 '+s.platformAdds+' 人'),
    measures(['净客资',s.netNewLeads],['有效咨询',s.validConsults],['成交',s.closedDeals]))
}
export function dashboard(ctx,rows,raw,videoMode=false,extraPanel) {
  const {state}=ctx
  const end=today()
  const range=state.range??={from:end,to:end}
  const from=field('startDate','起始日期','date',{value:range.from}),to=field('to','截止日期','date',{value:range.to})
  const output=el('div',{class:'dashboard'})
  const controls=el('form',{class:'range',onsubmit:e=>{
    e.preventDefault()
    const {startDate:from,to}=e.currentTarget.elements
    if (from.value>to.value) return ctx.tell('起始日期不能晚于截止日期。',true)
    apply(from.value,to.value)
  }},action('today','今日',()=>apply(end,end)),action('week','近 7 日',()=>apply(shift(end,-6),end)),
    from,to,el('button',{type:'submit'},'应用日期'))
  function apply(start,finish) {
    range.from=controls.elements.startDate.value=start
    range.to=controls.elements.to.value=finish
    ctx.tell()
    const m=metrics(rows,[],start,finish)
    const {counts}=m
    const stats=breakdown(rows,start,finish)
    const number=(name,value,caption)=>section(name,el('strong',{class:'big'},value??'—'),muted(caption))
    const group=el('div',{class:'numbers'},videoMode ? [
      number('总播放',stats.plays,'平台回传次数'),number('自然播放',stats.organic,'未提供时不估算'),
      number('付费播放',stats.paid,'平台注明付费的播放'),number('播完次数',stats.complete,'按作品日报统计')
    ]:[
      number('现金消耗',money(m.values.cashSpendFen.value),'不含微信豆'),
      number('平台添加人数',stats.adds,'跨计划未去重'),
      number('每人现金成本',money(stats.cost),'现金消耗 ÷ 添加人数'),
      number('待核对',counts.candidate,counts.conflict_halted?'另有 '+counts.conflict_halted+' 条数据冲突':'按所选日期统计')
    ])
    const overview=el('div',{class:'insight'},rank(ctx,stats,videoMode),conversion(stats))
    const summary=el('div',{class:'kpis'},
      section('资金消耗',muted('支出方向 · 金额按元'),values(funds,m.values)),
      section('播放流量结构',muted('计划口径 · 跨计划未去重'),values(plays,m.values)),
      section('平台转化',muted('按计划统计，跨日未去重'),values(adds,m.values)),
      section('核对进度',muted('范围内全部记录'),el('dl',{},Object.entries(flow).map(([k,name])=>
        el('div',{},el('dt',{},name),el('dd',{},counts[k])))),muted('详见单片复盘')))
    const area=(name,items)=>fold(name+' · '+items.length,items.length ? items.map(raw) : muted('此范围暂无记录'))
    const extra=fold('展开明细 · 现金、微信豆、播放与混投',summary,
      el('div',{class:'disclosure'},area('混投 · 不均摊',m.mixed),area('累计记录 · 不求和',m.cumulative),
        area('收入 · 单列',m.credits),area('调整 · 单列',m.adjustments)))
    output.replaceChildren(el('p',{class:'scope'},'北京时间 · 仅统计已确认、能对应到单条作品的投流日报。缺少数据用“—”表示。'),
      group,...videoMode?[]:[dailyBrief(ctx,rows,stats,start,finish)],overview,extra)
    if (extraPanel) output.append(extraPanel())
  }
  apply(range.from,range.to)
  return el('div',{},controls,output)
}
