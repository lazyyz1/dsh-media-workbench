import {thumbnail} from '../components/thumbnail.mjs'
import {el,row,muted,badge,action,person,stages} from '../ui.mjs'
import {lanes,classify,mine,progress} from '../core/workflow-stage.mjs'
import {today,slot} from '../core/calendar.mjs'
import {eventsFor,nextStep} from '../core/tasks.mjs'
import {icon} from '../components/icon.mjs'
import {elapsed} from './history.mjs'
import {attention} from './planning.mjs'

export function stepButton(ctx,v) {
  const {href,label,tab}=nextStep(v,ctx.me)
  return href ? el('a',{class:'step',href},label,icon('arrow',14)) :
    action('step',[label,icon('arrow',14)],()=>ctx.select(v.videoId,tab),'step')
}
export function tile(ctx,v) {
  const stage=classify(v).key
  return thumbnail(ctx,v,el('span',{class:'art','data-tone':stage},icon(stage,21)))
}
export function card(ctx,v) {
  const {key,text}=classify(v),c=v.latestCut
  const own=mine(v,ctx.me.personId)
  const title=el('div',{class:'card-title'},tile(ctx,v),el('div',{},el('h3',{},v.topicTitle),muted(v.videoId+' · '+v.label)))
  const staff=row(person(v.assignedShooterId,v,'拍摄 '),person(v.assignedEditorId,v,'剪辑 '))
  const when=key==='shoot' && v.shootAt ? '拍摄 '+v.shootAt.slice(5).replace('T',' ') :
    v.scheduledDate ? '开剪 '+v.scheduledDate.slice(5)+' '+slot(v) : ''
  const reason=key==='draft' ? v.latestManuscript?.returnReason : key==='shoot' ? v.handoff?.returnReason : c?.returnReason
  const plan=el('div',{class:'plan'},when, v.due && muted('交片 '+v.due.slice(5).replace('T',' ')))
  const meta=el('div',{class:'meta'},row(badge(text,key),c && muted(stages[c.stage]+' v'+c.cutNo)),
    reason && el('span',{class:'reason'},reason),
    c?.rawBindingStatus==='stale' && v.handoff && muted('原片 v'+v.handoff.rawVersion+(v.handoff.status==='submitted' ? ' 待接收' : v.handoff.status==='rejected' ? ' 已退回' : ' 已接收')),
    c?.openMustFixCount>0 && badge(c.openMustFixCount+' 条必改','bad'),muted(progress(v)))
  const library=ctx.state.view==='catalog'
  if(library && v.production)plan.append(muted(v.production.elapsedMs==null?
    '审片 '+v.production.reviewCount+' 次':'制作 '+elapsed(v.production.elapsedMs)))
  if(v.production?.existingFootage)meta.append(badge('已有原片'))
  const controls=el('div',{class:'card-actions'},action('detail','详情',()=>ctx.select(v.videoId)),
    library && action('history-open','制作记录',()=>ctx.select(v.videoId,'history'),'quiet'),stepButton(ctx,v))
  return el('article',{class:'card'+(own ? ' mine' : ''),'data-video-id':v.videoId,'data-tone':key,
    'aria-pressed':String(ctx.state.id===v.videoId),onclick:e=>{
      if (!e.target.closest('button,a') && !document.querySelector('main[aria-busy]')) ctx.select(v.videoId)
    }},title,meta,staff,plan,controls)
}
const empty=()=>el('p',{class:'empty'},'暂无作品')
export function historyList(ctx,rows) {
  const history=rows.filter(v=>['warning','archive'].includes(classify(v).key))
  return history.length ? el('section',{class:'history'},el('h2',{},'需要核对与历史记录'),catalog(ctx,history)) : null
}
export function board(ctx,rows) {
  const groups=[['draft'],['shoot'],['receive','edit'],['review'],['release']]
  const columns=groups.map(keys=>{
    const group=rows.filter(v=>keys.includes(classify(v).key))
    const key=keys.at(-1)
    return el('div',{class:'lane','data-tone':key},el('h2',{},icon(key),key==='release' ? '发布与留档':lanes[key],el('span',{},group.length)),
      group.length ? group.map(v=>card(ctx,v)) : empty())
  })
  return el('div',{},el('div',{class:'lanes'},columns),historyList(ctx,rows))
}
export function catalog(ctx,rows) {
  return el('div',{class:'catalog','data-view':'catalog'},el('div',{class:'table-head'},
    ['作品','进度','分工','时间安排','下一步'].map(s=>el('span',{},s))),
    rows.length ? rows.map(v=>card(ctx,v)) : empty())
}
// Always take the person's label from the same object as their assignment.
export function eventOwner(v,label,prefix='') {
  if (label==='已发布') return null
  if (label==='拍摄') return person(v.assignedShooterId,v,prefix)
  if (label==='交片' && classify(v).key==='review') {
    const cut=v.latestCut
    return cut.designatedReviewerId ? person(cut.designatedReviewerId,cut,prefix) :
      person(v.assignedReviewerId,v,prefix)
  }
  return person(v.assignedEditorId,v,prefix)
}
export function calendar(ctx,rows,render,plan) {
  const state=ctx.state,days=plan.days
  const events=rows.flatMap(v=>eventsFor(v).map(event=>({event,v})))
  const move=offset=>{state.offset=offset;render()}
  const unplanned=rows.filter(v=>!eventsFor(v).length && !['archive','warning','draft'].includes(classify(v).key))
  return el('div',{class:'calendar'},row(action('previous-week','上一周',()=>move(state.offset-1)),
    action('this-week','本周',()=>move(0)),action('next-week','下一周',()=>move(state.offset+1)),
    el('strong',{},days[0]+' — '+days[6]),muted('北京时间')),plan.panel,
    el('div',{class:'days'},days.map((day,i)=>{
      const items=events.filter(x=>x.event.day===day).sort((a,b)=>a.event.when.localeCompare(b.event.when))
      return el('div',{class:'lane'+(day===today() ? ' today' : '')},
        el('h2',{},'周'+'一二三四五六日'[i]+' '+day.slice(5),el('span',{},items.length)),
        items.length ? items.map(({v,event})=>{
          const handler=eventOwner(v,event.label)
          const flag=attention(v)
          const cell=action('schedule-item',[el('span',{},event.when+' · '+event.label),el('strong',{},v.topicTitle),handler,
            flag&&el('small',{class:'reason'},flag)],
            ()=>ctx.select(v.videoId,event.label==='已发布'?'publishing':'overview'),'event')
          cell.dataset.tone=event.tone
          cell.title=v.topicTitle
          return cell
        }) : muted('无安排'))
    })),unplanned.length>0 && el('div',{class:'lane'},el('h2',{},'时间待定'),unplanned.map(v=>card(ctx,v))))
}
