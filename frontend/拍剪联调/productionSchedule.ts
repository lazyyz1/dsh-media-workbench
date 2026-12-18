import { type Card,type DB,type Member, activeCard,stage,editor,label,mine,has,rawOwner,owners,
  now,latest,pendingRaw,awaitingCut,receiptsFor,master,log } from './model'
import { manages } from './permissions'

export const lanes=['shoot','receive','edit','review','release'] as const
export const laneNames={shoot:'拍摄交片',receive:'待接原片',edit:'剪辑制作',review:'待审片',release:'待发布',done:'已发布',draft:'审稿'}
export type Step=keyof typeof laneNames
export function step(c:Card):Step{
 if(!c.approved)return 'draft'
 if(pendingRaw(c))return 'shoot'
 switch(stage(c)){
  case '待拍摄': return 'shoot'
  case '待审片':return 'review'
  case '待发布':return 'release'
  case '已发布':return 'done'
  default:return awaitingCut(c)?'receive':'edit'
 }
}
export function stateText(c:Card){
 if(pendingRaw(c))return c.linkIssue?'补链接':'补原片'
 const v=latest(c)
 switch(step(c)){
  case 'shoot':return !c.slot?'待排期':c.slot>now()?'待拍摄':'待交原片'
  case 'receive':return '待接收'
  case 'edit':return v?.decision==='需修改'?'退回修改':!v?'初剪中':v.withdrawnAt?'待重交':'精剪中'
  case 'review':return '精剪待审'
  default:return label(c)
 }
}
export const planned=(c:Card)=>activeCard(c)&&c.approved
export function activeProduction(c:Card){return planned(c)&&step(c)!=='done'}
export const received=(c:Card)=>!!c.raw && !awaitingCut(c)
export function canSeeFull(db:DB,c:Card,m:Member){
 if(!activeCard(c))return false
 if(manages(m)||mine(db,c,m))return true
 if(!c.approved)return false
 return (has(m,'拍摄')&&(c.worker===m.id || (!c.worker && rawOwner(c)===m.id))) ||
   (has(m,'剪辑') && editor(c)===m.id) || (has(m,'审片')&&m.id===c.judge) ||
   (has(m,'发布')&&receiptsFor(c).some(r=>r.by===m.id))
}
export const mineOnTeam=(db:DB,c:Card,m:Member)=>activeProduction(c)&&owners(db,c).includes(m.id)&&mine(db,c,m)
export function involved(db:DB,c:Card,id:string){
 return !!id && [c.worker,editor(c),c.judge,c.author,c.reviewer,c.rawOwnerId,...owners(db,c),...receiptsFor(c).map(r=>r.by)].includes(id)
}
export function currentTask(c:Card,time=now()) {
 const v=latest(c)
 switch(step(c)){
  case 'shoot':return pendingRaw(c)?'补原片链接':!c.slot?'安排拍摄时间':c.slot>time?'看拍摄稿':'拍摄并交原片'
  case 'receive':return '确认接收原片'
  case 'edit':return v?.decision==='需修改'?'修改后再送审':!v?'提交初剪':'提交精剪'
  case 'review':return '审核精剪'
  case 'release':return !c.publishTasks?.some(t=>!t.blockedReason&&['pending','awaiting_receipt','platform_review'].includes(t.status))?'检查发布安排':receiptsFor(c).length?'补齐发布链接':'发布并回填'
  default:return '查看档案'
 }
}
export function attention(c:Card,time=now()){
 if(!activeProduction(c))return ''
 if(pendingRaw(c))return c.linkIssue?'需补链接':'原片未交'
 if(step(c)==='release'&&c.publishTasks.some(t=>t.status==='blocked'))return '发布待交接'
 if(!master(c)&&c.due && c.due<time)return '成片逾期'
 if(latest(c)?.decision==='需修改')return '待返修'
 if(c.urgent)return '加急'
 if(c.editSlot && c.editSlot<=time && !received(c))return !c.raw?'开剪前缺原片':'到点未接收'
 if(step(c)==='shoot'&&c.slot && c.slot<=time)return '拍摄到点'
 if(!master(c)&&c.due?.slice(0,10)===time.slice(0,10))return '今天交片'
 return ''
}
export function critical(c:Card,time=now()){
 return activeProduction(c)&&!!(pendingRaw(c)||c.urgent||(!master(c)&&c.due&&c.due<time)||latest(c)?.decision==='需修改')
}
export const actionTime=(c:Card)=>step(c)==='shoot'?c.slot||c.due:step(c)==='receive'?c.editSlot||c.due:master(c)?'':c.due||c.editSlot
export const shortTime=(s?:string)=>s?s.slice(5,16).replace('-','/').replace('T',' '):''
export function priority(a:Card,b:Card,time=now()){
 const score=(c:Card)=>critical(c,time)?3:attention(c,time)?2:step(c)==='receive'?1:0
 return score(b)-score(a)||(actionTime(a)||'z').localeCompare(actionTime(b)||'z')
}
export function teamRows(db:DB,m:Member,scope='team',person='',q=''){
 const key=q.trim().toLowerCase()
 return db.cards.filter(c=>activeProduction(c)&&
  (scope==='team'||(scope==='mine'&&mineOnTeam(db,c,m))||(scope==='follow'&&!!attention(c))||(scope==='related'&&involved(db,c,m.id)))&&
  (!person||owners(db,c).includes(person))&&(!key||[c.title,c.ip, ...db.members.filter(x=>involved(db,c,x.id)).map(x=>x.name)].join(' ').toLowerCase().includes(key)))
  .sort((a,b)=>priority(a,b))
}
export const canPlanEdit=(c:Card,m:Member)=>activeProduction(c)&&!master(c)&&(manages(m)||(editor(c)===m.id&&has(m,'剪辑')&&m.id!==c.worker))
export function planConflict(d:DB,c:Card){
 if(!activeProduction(c)||master(c))return ''
 if(c.slot&&c.editSlot && c.editSlot<c.slot)return '开剪时间不能早于拍摄时间，请先调整排期。'
 if(c.due && c.slot&&c.due<c.slot)return '成片交期不能早于拍摄时间。'
 if(c.due && c.editSlot&&c.due<c.editSlot)return '成片交期不能早于开剪时间。'
 if(c.editSlot){
   const clash=d.cards.find(x=>x.id!==c.id&&activeProduction(x)&&!master(x)&&editor(x)===editor(c)&&x.editSlot===c.editSlot)
   if(clash)return '剪辑在这一时间已安排《'+clash.title+'》，请另选开剪时间。'
 }
 return ''
}
export function scheduleEdit(d:DB,c:Card,m:Member,editSlot:string,due:string){
 if(!canPlanEdit(c,m))throw Error('仅负责人或本片剪辑可以调整排期。')
 if(!manages(m)&&due!==(c.due||''))throw Error('成片交期由负责人调整。')
 if([editSlot,due].some(s=>s&&(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(s)||!Number.isFinite(Date.parse(s)))))throw Error('请核对日期和时间。')
 const proposed={...c,editSlot,due}
 const issue=planConflict(d,proposed)
 if(issue)throw Error(issue)
 if((c.editSlot||'')===editSlot&&(c.due||'')===due)throw Error('排期没有变化。')
 c.editSlot=editSlot
 c.due=due
 log(c,m,'调整剪辑排期 · 开剪 '+(shortTime(editSlot)||'待定')+' · 成片交期 '+(shortTime(due)||'待定'),'schedule.edit')
}
export type Milestone={kind:'shoot'|'edit'|'due'|'post';at:string;by:string;done:boolean;c:Card;name:string}
export function milestones(c:Card):Milestone[]{
 if(!planned(c))return []
 const entries:Milestone[]=[]
 if(c.slot&&c.worker)entries.push({kind:'shoot',at:c.slot,by:c.worker,done:!!c.raw||!!c.rawProvidedAt,c,name:'拍摄'})
 if(c.editSlot)entries.push({kind:'edit',at:c.editSlot,by:editor(c),done:!!latest(c),c,name:'开剪'})
 if(c.due)entries.push({kind:'due',at:c.due,by:step(c)==='review'?c.judge:editor(c),done:!!master(c),c,name:'成片交期'})
 for(const r of receiptsFor(c))entries.push({kind:'post',at:r.at.replace(' ','T'),by:r.by,done:true,c,name:r.platform+'已发'})
 return entries
}
export function weekOf(day:string,offset=0){
 const midnight=new Date(day+'T12:00'),base=midnight.getDate()-((midnight.getDay()+6)%7)+7*offset
 return Array.from({length:7},(_,i)=>{
  const d=new Date(midnight);d.setDate(base+i)
  return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-')
 })
}
