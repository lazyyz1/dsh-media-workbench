import {action,el,muted,row,select} from '../ui.mjs'
import {formatPerson} from '../core/people.mjs'
import {eventsFor,inProgress} from '../core/tasks.mjs'
import {classify,mine} from '../core/workflow-stage.mjs'

const subject=(id,record)=>id ? {id,name:formatPerson(id,record.personLabels)} : null
const reviewer=v=>v.latestCut?.designatedReviewerId ? subject(v.latestCut.designatedReviewerId,v.latestCut) :
  subject(v.assignedReviewerId,v)
const staff=(v,active)=>{
  const {key}=classify(v)
  const shoot=subject(v.assignedShooterId,v),edit=subject(v.assignedEditorId,v)
  const publish=v.publishTasks?.filter(t=>!active||t.status==='pending'&&t.approvalId===v.latestCut?.approvalId)
    .map(t=>subject(t.assignedPublisherId,t)).filter(Boolean)??[]
  if(!active) {
    const assigned=subject(v.assignedReviewerId,v)
    const versionReviewer=v.latestCut?.designatedReviewerId && v.latestCut.designatedReviewerId!==v.assignedReviewerId ?
      reviewer(v) : null
    return [shoot,edit,assigned,versionReviewer,...publish].filter(Boolean)
  }
  if(!inProgress(v))return []
  if(key==='release')return publish
  return [key==='shoot'?shoot:key==='review'?reviewer(v):['edit','receive'].includes(key)?edit:null].filter(Boolean)
}
export function attention(v,now=new Date(Date.now()+28800000).toISOString().slice(0,16)){
  const {key,text}=classify(v)
  if(!inProgress(v))return ''
  if(['待返修','待补链','待改稿'].includes(text))return text
  if(key==='review' && v.latestCut?.openMustFixCount)return '有必改项'
  if(key!=='release' && v.due && v.due<now)return '交期已过'
  if(['shoot','receive'].includes(key) && v.scheduledDate && v.editWindowStartMin!=null) {
    const start=eventsFor(v).find(e=>e.label==='开剪')
    if(start&&start.day+'T'+start.when<=now)return key==='shoot'?'开剪前缺原片':'到点未接收'
  }
  if(key==='shoot' && v.shootAt && v.shootAt<=now)return '拍摄已到点'
  if(key==='shoot' && !v.shootAt && !v.production?.existingFootage)return '拍摄时间待定'
  if(key==='edit' && !v.scheduledDate)return '开剪时间待定'
  return ''
}

// Only visible references from this week's events or the unplanned pool can
// contribute. Never use a different assignment's label for a historical actor.
export function weekPlan(rows,days,me,mode='',personKey=''){
  const people=new Map()
  const week=rows.flatMap(v=>{
    const events=eventsFor(v)
    if(events.length ? !events.some(e=>days.includes(e.day)) : ['archive','warning','draft'].includes(classify(v).key))return []
    const keys=active=>new Set(staff(v,active).map(p=>{
      const id=JSON.stringify([p.id,p.name])
      if(!people.has(id))people.set(id,{...p,key:id,active:0,participation:0})
      return id
    }))
    const involved=keys(false),active=keys(true)
    for(const id of involved)people.get(id).participation++
    for(const id of active)people.get(id).active++
    const mineNow=mine(v,me.personId)
    return [{v,involved,active,mineNow,participated:mineNow || staff(v,false).some(p=>p.id===me.personId),
      reason:attention(v)}]
  })
  const all=[...people.values()].sort((a,b)=>b.active-a.active||b.participation-a.participation||a.name.localeCompare(b.name,'zh'))
  const selected=people.get(personKey)
  const candidates=week.filter(item=>!selected || item.involved.has(personKey) || item.active.has(personKey))
  const conditions={joined:item=>item.participated,attention:item=>!!item.reason,
    lead:item=>selected ? item.active.has(personKey) : item.active.size>0}
  const match=Object.hasOwn(conditions,mode) ? conditions[mode]:()=>true
  const matching=candidates.filter(match)
  const counts={all:candidates.length}
  for(const [key,test] of Object.entries(conditions))counts[key]=candidates.filter(test).length
  return {all,counts,selected,rows:matching.map(o=>o.v),flags:matching.filter(o=>o.reason)}
}

export function planning(ctx,rows,days,render) {
  const {state,me}=ctx,mode=state.weekMode??''
  const info=weekPlan(rows,days,me,mode,state.weekPerson)
  if(!info.selected)delete state.weekPerson
  const {counts,selected,all,flags}=info
  const change=(next,key=state.weekPerson)=>{state.weekMode=next;state.weekPerson=key;render()}
  const filter=select('weekPerson',[['','全部人员'],...all.map(p=>[p.key,p.name+' · 参与 '+p.participation])],
    selected?.key??'',e=>change(mode==='lead'?'lead':'',e.target.value))
  filter.required=false
  filter.setAttribute('aria-label','按人筛选排期')
  const controls=[['','全部',counts.all],['joined','我参与',counts.joined],['lead','主责中',counts.lead],['attention','需跟进',counts.attention]]
    .map(([key,label,total])=>{
      const node=action('week-'+(key||'all'),label+' '+total,()=>change(key))
      node.setAttribute('aria-pressed',String(key===mode))
      return node
    })
  const loads=all.filter(p=>p.active).map(p=>{
    const active=p.key===selected?.key && mode==='lead'
    const node=action('workload',[el('strong',{},p.name),el('span',{},p.active+' 项主责'),muted('参与 '+p.participation+' 部')],
      ()=>change(active?'':'lead',active?'':p.key))
    node.setAttribute('aria-pressed',String(active))
    return node
  })
  const panel=el('section',{class:'week-plan'},row(filter,...controls,
    (mode||selected)&&action('week-reset','重置',()=>change('',''),'quiet')),
    loads.length>0 && el('div',{class:'crew-totals'},loads),muted('本周与时间待定的作品按片去重。点成员看主责，选择人员看参与。'),
    mode==='attention'&&el('div',{class:'follow-queue'},flags.length ? flags.map(({v,reason})=>
      action('follow-item',[el('strong',{},reason),el('span',{},v.topicTitle)],()=>ctx.select(v.videoId,
        v.handoff?.status==='rejected'||v.handoff?.status==='submitted'?'handoff':'overview'))) : muted('没有需要跟进的安排。')))
  return {days,panel,rows:info.rows}
}
