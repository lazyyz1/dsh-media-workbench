import {el,action,muted,fold,badge,row,chinaTime} from '../ui.mjs'
import {money,metrics} from '../core/metrics.mjs'
import {thumbnail} from '../components/thumbnail.mjs'
import {icon} from '../components/icon.mjs'

export function reviewFocus(rows,stats){
  const waiting=rows.find(r=>r.stagingStatus==='conflict_halted') ?? rows.find(r=>r.stagingStatus==='candidate')
  const low=stats.items.filter(r=>r.clicks>0 && r.adds!=null && r.adds<=r.clicks)
    .sort((a,b)=>a.adds/a.clicks-b.adds/b.clicks || b.clicks-a.clicks)[0]
  if(low && low.adds===0 && waiting?.stagingStatus!=='conflict_halted')
    return {id:low.id,headline:low.clicks+' 人点击，尚无添加',text:'先核对添加入口和引导语。'}
  if(waiting)return {id:waiting.videoId,candidate:true,headline:waiting.stagingStatus==='conflict_halted'?'统计时间或归属有冲突':'有一条日报待核对',
    text:'计划 '+waiting.planId+' · '+waiting.businessDate}
  if(low)return {id:low.id,headline:low.clicks+' 人点击，'+low.adds+' 人添加',text:'按点击后添加比例从低到高，先看这条。'}
  return null
}
export function lastUpdate(rows,start,finish){
  const scoped=rows.filter(r=>r.businessDate>=start && r.businessDate<=finish && r.stagingStatus==='confirmed' &&
    r.windowKind==='daily' && r.attributionLevel==='exact_video' && r.videoId)
  const latest=scoped.reduce((n,r)=>Math.max(n,r.confirmedAt??0),0)
  if(!latest || !scoped.some(r=>r.confirmedAt>0 && r.confirmedAt<latest))return null
  const batch=scoped.filter(r=>r.confirmedAt===latest)
  const m=metrics(batch,[],start,finish)
  return {at:latest,count:batch.length,adds:m.values.platformAddUsers.value,plays:m.values.totalPlays.value,
    cash:batch.every(r=>r.financial?.direction==='debit')?m.values.cashSpendFen.value:null}
}
export function dailyBrief(ctx,rows,stats,start,finish) {
  const focus=reviewFocus(rows.filter(r=>r.businessDate>=start && r.businessDate<=finish),stats)
  const v=ctx.videos.find(v=>v.videoId===focus?.id)
  const update=lastUpdate(rows,start,finish)
  const detail=update?row('最近一批 · '+chinaTime(update.at),muted(update.count+' 条已核对日报')):muted('没有更早的核对记录，暂不计算增量。')
  const text=update ? '新增现金消耗 '+money(update.cash)+'　平台添加 '+(update.adds??'—')+'　播放 '+(update.plays??'—') : '本期简报'
  const jump=()=>{
    const target=document.querySelector('.candidate-area')
    if(!target)return
    target.querySelector('[data-action=all]')?.click()
    target.scrollIntoView({block:'start'})
    target.querySelector('button')?.focus({preventScroll:true})
  }
  return el('div',{class:'report-strip'},
    el('section',{class:'verify-next'},v && thumbnail(ctx,v,el('span',{class:'rank-art'},icon('review',18))),
      el('div',{},row(badge('优先核查','warn'),el('strong',{},focus?.headline??'暂无待核查数据')),
        muted([v?.topicTitle,focus?.text].filter(Boolean).join(' · ') || '先录入已发布作品的真实日报。')),
      focus?.candidate?action('verify-next','核对记录',jump):v && action('review-next','看单片复盘',()=>{
        ctx.state.adsTab='performance';ctx.select(v.videoId)
      })),
    el('section',{class:'latest-report'},detail,fold('查看简报',el('p',{},text),
      row('本期共 '+stats.count+' 条单片日报',muted('点击后添加比例 '+stats.rate)),
      muted('增量只取所选日期内最近一次确认的日报，不把同期累计值重复相加。跨计划人数未去重。'))))
}

