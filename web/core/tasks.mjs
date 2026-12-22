import {classify,mine} from './workflow-stage.mjs'
import {videoLink} from './route.mjs'
import {clock,slot} from './calendar.mjs'

export function roleHome(me) {
  const has=role=>me.domainRoles.includes(role)
  if (has('boss')) return {key:'boss',title:'工作概览'}
  if (has('ops')) return {key:'ops',title:'制作管理'}
  if (has('editor') && has('shooter')) return {key:'crew',title:'我的拍剪'}
  if (has('editor')) return {key:'edit',title:'我的剪辑'}
  if (has('shooter')) return {key:'shoot',title:'我的拍摄'}
  if (has('acting_reviewer')) return {key:'review',title:'我的审片'}
  return {key:'library',title:'作品库'}
}
export const hasStudio=me=>['editing','review','publishing'].some(x=>me.navigation.includes(x))
export function firstInStudio(rows,me) {
  const assigned=rows.filter(v=>mine(v,me.personId))
  return (assigned.find(v=>classify(v).key==='review') ??
    assigned.find(v=>classify(v).key==='edit') ??
    rows.find(v=>classify(v).key==='review' && v.allowedActions?.includes('review.note')) ??
    rows.find(v=>v.latestCut?.sourceBound) ?? rows[0])?.videoId
}
export function nextStep(v,me) {
  const {key,text}=classify(v), id=me.personId, mineNow=mine(v,id)
  const allowed=a=>v.allowedActions?.includes(a)
  const open=(label,tab)=>({label,tab})
  const studio=label=>({label,href:videoLink(v.videoId)})
  if (key==='draft') return open(allowed('manuscript.review') ? '审稿' : mineNow ? text==='待改稿' ? '改稿' : '补稿' : '看稿','manuscripts')
  if (key==='shoot' && mineNow) return text==='待拍摄' && v.latestManuscript ? open('看拍摄稿','manuscripts') :
    open(text==='待补链' ? '重新交片' : '交原片','handoff')
  if (allowed('handoff.accept')) return open('接收原片','handoff')
  if (key==='review' && hasStudio(me) && allowed('review.note')) return studio('审片')
  if (hasStudio(me) && mineNow && (key==='edit' || key==='warning'))
    return studio(text==='待返修' ? '改剪交新版' : text==='初剪参考' ? '交精剪' : '交剪辑版')
  if (key==='release' && mineNow && hasStudio(me)) return studio('去发布')
  if (key==='release') return text==='已发布' ? open('看档案','dossier') : open('发布安排','publishing')
  if (key==='shoot' && allowed('schedule.write') && !v.shootAt) return open('定时间','overview')
  if (key==='edit' && hasStudio(me) && v.assignedEditorId===id) return studio('查看进度')
  if (v.latestCut && hasStudio(me) && (allowed('schedule.write') || v.assignedEditorId===id)) return studio('查看成片')
  return open(key==='receive' ? '查交接' : '看进度',key==='receive' ? 'handoff':'overview')
}
export function eventsFor(v) {
  const result=[]
  const add=(value,label,tone,when)=>{if(value) result.push({day:value.slice(0,10),label,tone,when:when??value.slice(11,16)})}
  if (classify(v).key==='draft') return result
  add(v.shootAt,'拍摄','shoot')
  add(v.scheduledDate,'开剪','edit',v.editWindowStartMin!=null ? clock(v.editWindowStartMin) : slot(v))
  add(v.due,'交片','review')
  for(const t of v.publishTasks??[]) if(t.status==='published' && t.publishedAt)
    add(new Date(t.publishedAt+28800000).toISOString(),'已发布','release')
  return result
}
export function priority(v) {
  const {key,text}=classify(v)
  const urgent=['待返修','待改稿','待补链'].includes(text)
  return [urgent ? '0' : key==='review' ? '1' : '2', (key==='shoot' ? v.shootAt : v.due) || '9999'].join('/')
}
export const inProgress=v=>!['archive','warning'].includes(classify(v).key) && classify(v).text!=='已发布'
