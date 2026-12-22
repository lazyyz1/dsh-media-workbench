import {dashboard} from '../ads/kpi.mjs'
import {feedback,natural,period} from '../ads/reporting.mjs'
import {imports} from '../ads/imports.mjs'
import {money,funds,plays,adds,format} from '../core/metrics.mjs'
import {simpleImport,singleFilm} from '../ads/insights.mjs'
import {today} from '../core/calendar.mjs'
import {el,section,row,line,muted,badge,command,can,fold,chooser,
  status,chinaTime,tabs,action} from '../ui.mjs'

import {dossier} from '../components/dossier.mjs'
export {syncLabel} from '../components/dossier.mjs'

const source = {haitun_csv:'海豚 CSV',haitun_excel:'海豚表格',vlm_screenshot:'授权截图',manual_verified:'人工核验'}
function snapshot(ctx,s,actions=true) {
  const m = s.financial
  const path = '/imports/ad-candidates/'+s.snapshotId
  return el('article',{class:'snapshot','data-video-id':s.videoId},row(el('strong',{},ctx.videos.find(v=>v.videoId===s.videoId)?.topicTitle ?? s.videoId ?? '多条作品混投'),status(s.stagingStatus),source[s.sourceKind]),
    row(el('span',{},s.platform+' / '+s.accountId),el('span',{},'计划 '+s.planId),muted(s.businessDate+' · '+(s.windowKind==='daily'?'当日':'累计'))),
    row(muted(chinaTime(s.windowStart)+' — '+chinaTime(s.windowEnd)),s.sourceAssetId && muted('证据 '+s.sourceAssetId)),
    s.intake && row(s.intake.mode==='historical'?badge('历史补录','warn'):s.intake.publishTaskId && badge('已核对发布回执','good'),
      s.intake.sourceRefHash && muted('来源指纹 '+s.intake.sourceRefHash.slice(0,12)),
      s.intake.fileSha256 && muted((s.intake.evidence==='local_image'?'本地图片指纹 ':'原文件指纹 ')+s.intake.fileSha256.slice(0,12))),
    actions && s.videoId && !s.intake && s.stagingStatus==='candidate' &&
      muted('这条候选没有记录发布核对方式。请先确认作品、账号和日期。'),
    row(badge(s.attributionLevel==='exact_video' ? '单片归因' : '混投不均摊',s.attributionLevel==='exact_video' ? 'edit' : 'warn'),
      badge(({debit:'支出',credit:'收入',adjustment:'调整'})[m?.direction]??'方向 —')),
    el('dl',{},Object.entries({...funds,revenueFen:'收入'}).map(([key,name])=>
      el('div',{},el('dt',{},name),key.endsWith('Fen') ?
        [el('dd',{'data-field':key+'-yuan'},money(m?.[key])),el('dd',{'data-field':key},m?.[key]==null ? '—' : m[key]+' 分')] :
        el('dd',{},format(key,m?.[key])))),
      Object.entries({...adds,...plays,clickUsers:'点击人数',clickTimes:'点击次数'}).map(([key,name])=>
        el('div',{},el('dt',{},name),el('dd',{},s[key]??'—')))),
    s.stagingStatus==='conflict_halted' && badge('数据有冲突，已暂停入账。请核对上一次记录和统计时间。','bad'),
    actions && row(can(s,'funds.confirm') && command(ctx,'确认入账',path+'/confirm'),
      can(s,'funds.reject') && command(ctx,'拒绝',path+'/reject')))
}

function candidates(ctx,snapshots) {
  const controls=el('div',{class:'segmented'}),list=el('div')
  function filter(key) {
    const items=snapshots.filter(s=>key==='all' || key===s.stagingStatus).sort((a,b)=>Number(a.stagingStatus==='confirmed')-Number(b.stagingStatus==='confirmed'))
    for (const b of controls.children) b.setAttribute('aria-pressed',String(b.dataset.action===key))
    list.replaceChildren(...items.map(s=>snapshot(ctx,s)))
    if (!items.length) list.append(muted('暂无记录'))
  }
  for (const [key,text] of Object.entries({all:'全部',candidate:'待确认',conflict_halted:'冲突停账',confirmed:'已确认'}))
    controls.append(action(key,text,()=>filter(key)))
  filter('all')
  const area=section('授权账号候选区 · '+snapshots.length,muted('以下是所有日期的原始记录，确认后才会计入日报。'),simpleImport(ctx),
    (can(ctx,'funds.write') || ctx.videos.some(item=>can(item,'funds.write'))) && imports(ctx,source),controls,list)
  area.className='candidate-area'
  return area
}
export async function ads(ctx) {
  if (!ctx.me.canViewFunds || !ctx.me.navigation.includes('funds')) return line('当前无资金查看权限。')
  const {snapshots,rejectedDates=[]}=await ctx.api('/imports/ad-candidates')
  if (!ctx.current()) return
  const v=ctx.video
  const info=v?.canViewFunds ? await ctx.api('/videos/'+v.videoId+'/insights') : null
  if(!ctx.current())return
  const rows=[...snapshots,...rejectedDates.map(businessDate=>({businessDate,stagingStatus:'rejected'}))]
  const denied=()=>line(v?'你没有这条作品的数据权限。':'先创建一条作品，再回来查看效果。')
  const {state}=ctx
  state.range??={from:today(),to:today()}
  if (location.hash && !state.adsTab) state.adsTab='performance'
  const report=(local,mode)=>dashboard(local,rows,s=>snapshot(local,s,false),mode,
    mode && info ? ()=>natural(local,v,info,true):null)
  const picker=local=>v&&chooser(local)
  const screen=tabs(ctx,'adsTab',{
    candidates:['投流日报',local=>el('div',{},el('h1',{},'投流日报'),report(local,false),candidates(local,snapshots))],
    views:['视频数据',local=>el('div',{},el('h1',{},'视频表现'),report(local,true))],
    performance:['单片复盘',local=>el('div',{},el('div',{class:'mast'},el('h1',{},'单片复盘'),picker(local)),
      info && period(local),
      info ? el('div',{class:'single-film'},singleFilm({...v,sales:info.feedback},state.range),
        feedback(local,v,info),natural(local,v,info),
        fold('全部日期的效果明细',v.performance.length?v.performance.map(p=>snapshot(local,{...p,financial:p},false)):muted('暂无记录'))) : denied())],
    sync:['作品档案与二创',local=>el('div',{},el('div',{class:'mast'},el('h1',{},'作品档案与二创'),picker(local)),
      v ? dossier(local,v,{inAds:true}) : muted('暂无作品'))]
  })
  screen.firstElementChild.classList.add('subnav')
  return el('div',{class:'ads'},screen)
}
