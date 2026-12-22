import {useState,useEffect,useRef} from 'react'
import {IconArrowRight,IconCamera,IconChevronRight,IconChevronLeft,IconCalendar,IconLayoutKanban,IconScissors,IconSend,IconCloudDownload,IconChecks,IconClock,IconCheck,IconVideo,IconSearch,IconUsers,IconCalendarTime,IconLayoutList,IconEye,IconAlertCircle,IconCircleCheck,IconX,IconMessageCircle} from '@tabler/icons-react'
import {type Card,type App,type DB,date,editor,has,latest,liveNotes,master,name,owners,pendingRaw,rawOwner,receiptsFor,unposted,account} from './model'
import {canBook,canShoot,manages} from './permissions'
import {runProduction,schedule,wb,allows} from './commands'
import {cover} from './media'
import {Shell} from './shared'
import {groupOf} from './scheduling'
import {activeProduction,attention,canPlanEdit,canSeeFull,critical,currentTask,involved,laneNames,lanes,milestones,mineOnTeam,planned,planConflict,scheduleEdit,shortTime,stateText,step,teamRows,weekOf} from './productionSchedule'

const icons={shoot:IconCamera,receive:IconCloudDownload,edit:IconScissors,review:IconVideo,release:IconSend,done:IconChecks,draft:IconLayoutList}
const stamp=(s?:string)=>s?(s.startsWith(date())?'今天 '+s.slice(11,16):s.startsWith(date(1))?'明天 '+s.slice(11,16):shortTime(s)):''
const crewName=(db:DB,c:Card)=>owners(db,c).map(id=>name(db,id)).join('、')||'待安排'
const nextStep=(db:DB,c:Card)=>{
 switch(step(c)){
  case 'shoot':return name(db,editor(c))+' 接收原片'
  case 'receive':return '接收后开始初剪'
  case 'edit':return name(db,c.judge)+' 审片'
  case 'review':return '通过后交发布'
  case 'release':return !c.targets.length?'安排发布账号':unposted(c).map(id=>account(db,id)?.channel).join('、')+'待回填'
  default:return ''
 }
}
const statusHint=(c:Card)=>{
 if(pendingRaw(c))return c.linkIssue?'剪辑已退回，等待重新交片':'等拍摄提供原片'
 if(step(c)==='shoot')return c.slot?[stamp(c.slot),c.place].filter(Boolean).join(' · '):'等拍摄人定时间'
 if(step(c)==='receive')return c.editSlot?stamp(c.editSlot)+' 开剪':'原片已交，等待接收'
 if(step(c)==='release')return !c.targets.length?'尚未选择发布账号':receiptsFor(c).length+' / '+c.targets.length+' 个账号已回填'
 return c.due?stamp(c.due)+' 交片':c.editSlot?stamp(c.editSlot)+' 开剪':'成片交期未定'
}
const tone=(c:Card)=>critical(c)?'warning':step(c)
function Initial({value}:{value:string}){
 return <span className="sp-initial" aria-hidden="true" data-index={value.charCodeAt(0)%5}>{value.slice(0,1)}</span>
}
export function StatePill({c,text}:{c:Card;text?:string}){
 return <span className="sp-pill" data-tone={tone(c)}>{text||stateText(c)}</span>
}
function Piece({p,c,show}:{p:App;c:Card;show:(c:Card)=>void}){
 const {db,me}=p
 const own=mineOnTeam(db,c,me),who=crewName(db,c),msg=attention(c)
 const version=latest(c)
 const photo=version&&cover(c.thumb)
 const unresolved=version?liveNotes(version).filter(n=>!n.done).length:0
 return <button className={'sp-work'+(own?' sp-me':'')} data-tone={step(c)} onClick={()=>show(c)}>
  <span className="sp-work-head"><StatePill c={c}/><span>{c.ip||'团队'}{own&&<b className="sp-my-mark"> · 我的</b>}</span></span>
  <span className="sp-work-title">{photo&&<img src={photo} alt=""/>}<strong>{c.title}</strong></span>
  <span className="sp-note"><IconClock size={14}/><span>{statusHint(c)}</span></span>
  {msg&&msg!=='需补链接'&&<span className={'sp-flag'+(critical(c)?' severe':'')}><IconAlertCircle size={14}/>{msg}</span>}
  {version&&<span className="sp-note">{version.kind} V{version.rev}{unresolved>0&&<><IconMessageCircle size={14}/>{unresolved} 条意见</>}</span>}
  <span className="sp-handoff">{step(c)==='shoot'?'交给 '+name(db,editor(c))+' 剪辑':step(c)==='receive'?'由 '+name(db,c.rawProvidedBy||c.worker)+' 交片':step(c)==='edit'?'交给 '+name(db,c.judge)+' 审片':step(c)==='review'?name(db,editor(c))+' 已提交精剪':nextStep(db,c)}</span>
  <span className="sp-owner"><Initial value={who}/><b>{who}</b><span>{own?currentTask(c):'查看进度'}</span><IconChevronRight size={13}/></span>
 </button>
}
function Workload({p,rows,pick,selected}:{p:App;rows:Card[];pick:(id:string)=>void;selected:string}){
 const group=p.db.members.map(m=>({m,work:rows.filter(c=>owners(p.db,c).includes(m.id))}))
   .filter(({work,m})=>work.length||has(m,'拍摄')||has(m,'剪辑'))
   .sort((a,b)=>b.work.length-a.work.length)
 const biggest=Math.max(1,...group.map(g=>g.work.length))
 return <div className="sp-workload">{group.map(({m,work})=>{
   const pieces=lanes.map(s=>({s,n:work.filter(c=>step(c)===s).length})).filter(t=>t.n)
   const summary=pieces.map(t=>laneNames[t.s]+' '+t.n).join('、')||'暂无待办'
   return <button key={m.id} title={summary} aria-label={m.name+' 负责 '+work.length+' 条，'+summary} aria-pressed={selected===m.id} onClick={()=>pick(selected===m.id?'':m.id)}>
    <Initial value={m.name}/><span className="sp-who"><b>{m.name}{p.me.id===m.id?' · 我':''}</b><span className="sp-mini">
     {pieces.map(({s,n})=><i key={s} data-tone={s} style={{width:(n/biggest*100)+'%'}}/>)}</span>
     <small>{summary}</small></span><strong>{work.length}</strong>
   </button>
 })}</div>
}
export function BossPlan({p,go}:{p:App;go:(page:string,id?:string,replace?:boolean,target?:string)=>void}){
 const rows=teamRows(p.db,p.me),flags=rows.filter(c=>attention(c))
 const open=(s:string)=>go('calendar','',false,s)
 return <section className="r-block sp-boss">
   <div className="r-heading"><h2>拍剪分工 <small>{rows.length} 条进行中</small></h2><button className="r-link" onClick={()=>open('all')}>团队排期 <IconArrowRight size={15}/></button></div>
   <Workload p={p} rows={rows} selected="" pick={id=>open('person:'+id)}/>
   {!!flags.length&&<div className="sp-boss-flags">
     <button onClick={()=>open('follow')}><IconAlertCircle size={16}/>{flags.length} 条需跟进 <IconChevronRight size={14}/></button>
     {flags.slice(0,3).map(c=><button key={c.id} onClick={()=>p.open(c.id)}><span>{c.title}</span><small>{crewName(p.db,c)} · {attention(c)}</small><IconChevronRight size={14}/></button>)}
   </div>}
 </section>
}
type Target={p:App;c:Card;show:(c:Card)=>void}
function EditTime({p,c,close}:{p:App;c:Card;close:()=>void}){
 const [time,set]=useState(c.editSlot||''),[due,change]=useState(c.due||''),[err,warn]=useState(''),[busy,lock]=useState(false)
 const admin=manages(p.me)
 const initial=wb(c).editWindowEndMin!=null?wb(c).editWindowEndMin-wb(c).editWindowStartMin:60
 const [duration,minutes]=useState(initial)
 async function save(){
  if(busy)return
  const problem=planConflict(p.db,{...c,editSlot:time,due})
  if(problem)return warn(problem)
  if((c.editSlot||'')===time&&(c.due||'')===due&&duration===initial)return warn('排期没有变化。')
  warn('');lock(true)
  try{
   const ok=await runProduction(p,api=>schedule(api,c,{editSlot:time,due,duration}),'剪辑排期已更新',warn)
   if(ok)close()
  }finally{lock(false)}
 }
 const quick=(n:number)=>{const value=date(n)+'T'+(time.slice(11,16)||'14:00');set(value);warn('')}
 return <div className="sp-timeform">
  <div className="between"><b>剪辑安排 · {name(p.db,editor(c))}</b><button className="link3" onClick={close}>取消</button></div>
  <div className="pair"><label>预计开剪<input type="datetime-local" value={time} onChange={e=>{set(e.target.value);warn('')}}/></label>
  {admin?<label>成片交期<input type="datetime-local" value={due} onChange={e=>{change(e.target.value);warn('')}}/></label>:<p>成片交期　{stamp(c.due)||'待负责人安排'}</p>}</div>
  {time&&<label>预计时长（分钟）<input type="number" min={1} max={1440} value={duration} onChange={e=>minutes(Number(e.target.value))}/></label>}
  <div className="sp-quick"><button onClick={()=>quick(0)}>今天</button><button onClick={()=>quick(1)}>明天</button><button onClick={()=>set('')}>暂不排剪</button></div>
  {err&&<div role="alert">{err}</div>}
  <button className="btn primary" onClick={save} disabled={busy}>保存排期</button>
 </div>
}
function Glance({c,p,close}:{c:Card;p:App;close:()=>void}){
 const [edit,setEdit]=useState(false)
 const {db,me}=p, full=canSeeFull(db,c,me),own=mineOnTeam(db,c,me)
 const responsible=crewName(db,c)
 const done=step(c)==='done'
 const idx=done?5:lanes.indexOf(step(c) as typeof lanes[number])
 const alert=attention(c)
 return <Shell title={c.title} sub={[c.ip||'团队','拍剪排期'].join(' · ')} close={close}>
   <div className="sp-glance">
    <div className="sp-flow">{lanes.map((s,i)=><div key={s} className={i<idx?'passed':i===idx?'now':''} data-tone={s}>
     <i>{i<idx?<IconCheck size={14}/>:i+1}</i><span>{laneNames[s]}</span>
    </div>)}</div>
    <div className="sp-now" data-tone={tone(c)}>
     <div><StatePill c={c}/>{alert&&alert!=='需补链接'&&<small>{alert}</small>}</div>
     <strong>{done?'已发布归档':responsible+' · '+currentTask(c)}</strong>
     {!done&&<p>下一步　{nextStep(db,c)}</p>}
    </div>
    <div className="sp-plan-lines">
     <div><IconCamera/><span>拍摄</span><b>{c.worker?name(db,c.worker):'已有原片'}</b><span>{c.slot?stamp(c.slot):c.raw?'已交原片':'待安排'}{c.place?' · '+c.place:''}</span></div>
     <div><IconScissors/><span>剪辑</span><b>{name(db,editor(c))}</b><span>{c.editSlot?stamp(c.editSlot)+' 开剪':latest(c)?'已交剪辑版本':'开剪时间待定'}</span></div>
     <div><IconVideo/><span>审片</span><b>{name(db,c.judge)}</b><span>{master(c)?'已定稿':c.due?stamp(c.due)+' 前交片':'成片交期待定'}</span></div>
    </div>
    {allows(wb(c),'schedule.write')&&!done&&(edit?<EditTime p={p} c={c} close={()=>setEdit(false)}/>:<button className="btn" onClick={()=>setEdit(true)}><IconCalendarTime size={17}/>{c.editSlot?'调整剪辑排期':'安排剪辑时间'}</button>)}
    {!full&&<small className="sp-readonly"><IconEye size={16}/>团队可看进度，具体操作交给本片负责人。</small>}
    {full&&!edit&&<div className="actionbar"><button className="btn" onClick={close}>返回排期</button><button className="btn primary" onClick={()=>{close();p.open(c.id)}}>{own?currentTask(c):canBook(c,me)?'查看拍摄安排':'打开任务卡'} <IconArrowRight size={16}/></button></div>}
   </div>
 </Shell>
}


const days=['一','二','三','四','五','六','日']
const eventIcon={shoot:IconCamera,edit:IconScissors,due:IconClock,post:IconSend}
const eventTone={shoot:'shoot',edit:'edit',due:'review',post:'release'}
function Week({p,rows,show,batch}:{p:App;rows:Card[];show:(c:Card)=>void;batch:(rows:Card[],handoff:boolean)=>void}){
 const [offset,move]=useState(0),[day,pick]=useState(''),[kind,setKind]=useState('all')
 const week=weekOf(date(),offset)
 const events=rows.flatMap(milestones).filter(e=>week.includes(e.at.slice(0,10))&&(kind==='all'||e.kind===kind)).sort((a,b)=>a.at.localeCompare(b.at))
 const visible=events.filter(e=>!day||e.at.startsWith(day))
   .sort((a,b)=>Number(a.done)-Number(b.done)||a.at.localeCompare(b.at))
 const pending=rows.filter(c=>step(c)==='shoot'&&!c.slot&&!pendingRaw(c))
 const noCut=rows.filter(c=>activeProduction(c)&&!c.editSlot&&!latest(c))
 const unplanned=[...new Set([...pending,...noCut])]
 const bookable=pending.filter(c=>allows(wb(c),'schedule.write'))
 const batchGroups=new Set<string>()
 const weekStep=(n:number)=>{move(n);pick('')}
 return <div className="sp-week">
  <div className="sp-dateline">
   <div><button aria-label="上一周" onClick={()=>weekStep(offset-1)}><IconChevronLeft/></button>
    <b>{week[0].replaceAll('-','/')} – {week[6].slice(5).replace('-','/')}</b>
    <button aria-label="下一周" onClick={()=>weekStep(offset+1)}><IconChevronRight/></button>
    <button onClick={()=>weekStep(0)}>本周</button></div>
   <div className="sp-types">
    {[['all','全部'],['shoot','拍摄'],['edit','开剪'],['due','成片交期'],['post','已发布']].map(([key,title])=><button key={key} onClick={()=>setKind(key)} aria-pressed={key===kind}>{title}</button>)}
   </div>
  </div>
  <div className="sp-dates">{week.map((d,i)=>{
   const on=events.filter(e=>e.at.startsWith(d))
   return <button key={d} className={d===date()?'sp-today':''} aria-label={d+' '+on.length+'项'} aria-pressed={day===d} onClick={()=>pick(day===d?'':d)}>
    <small>{d===date()?'今天':'周'+days[i]}</small><b>{+d.slice(8)}</b>
    <div>{['shoot','edit','due','post'].map(k=>on.some(e=>e.kind===k)?<i key={k} data-tone={eventTone[k as keyof typeof eventTone]}/>:null)}</div>
    <span>{on.length?on.length+' 项':'—'}</span>
   </button>
  })}</div>
  <div className="sp-week-body">
   <section className="sp-agenda">
    <header><h3>{day?day.slice(5).replace('-','/'):offset?'当周安排':'本周安排'} <small>待办 {visible.filter(e=>!e.done).length} · 完成 {visible.filter(e=>e.done).length}</small></h3>{day&&<button className="link3" onClick={()=>pick('')}>查看整周</button>}</header>
    {visible.map((e,i)=>{
      const {c}=e,I=eventIcon[e.kind],team=groupOf(p.db,c)
      const allowBatch=e.kind==='shoot'&&team.length>1&&canShoot(c,p.me)&&!batchGroups.has(c.shootGroupId||'')
      if(allowBatch)batchGroups.add(c.shootGroupId||'')
      return <div className="sp-event-wrap" key={e.kind+':'+c.id+':'+i}>
       <button data-tone={eventTone[e.kind]} className={'sp-event'+(e.by===p.me.id?' belongs':'')} onClick={()=>show(c)}>
        <time>{e.at.slice(11,16)}<small>{e.at.slice(5,10).replace('-','/')}</small></time>
        <span className="sp-type"><I size={15}/>{e.name}</span>
        <span className="sp-e-title"><b>{c.title}</b><small>{e.kind==='shoot'?(c.place||'地点待定')+' · ':''}{c.worker?name(p.db,c.worker)+' 拍摄':'已有原片'} → {name(p.db,editor(c))} 剪辑</small></span>
        <span className="sp-e-who">{name(p.db,e.by)}{e.by===p.me.id?' · 我':''}</span>
        {e.done?<span className="sp-finished"><IconCheck size={14}/>{{shoot:'已拍摄',edit:'已交剪辑版',due:'已定稿',post:'已发'}[e.kind]}</span>:<StatePill c={c}/>}
        <IconChevronRight size={15}/>
       </button>
       {allowBatch&&<button className="link3" onClick={()=>batch(team,true)}>同场批量交原片 · {team.length} 条</button>}
      </div>
    })}
    {!visible.length&&<p className="sp-nothing">这段时间没有符合筛选的安排</p>}
   </section>
   <section className="sp-unplanned">
    <header><h3>未排时间 <small>{unplanned.length} 条</small></h3>
     {bookable.length>1&&<button className="link3" onClick={()=>batch(bookable,false)}>同场排期</button>}
    </header>
    {unplanned.map(c=><button key={c.id} className="sp-unscheduled" onClick={()=>show(c)}><b>{c.title}</b><small>{pending.includes(c)?name(p.db,c.worker)+' 待排拍摄':''}{pending.includes(c)&&noCut.includes(c)?' · ':''}{noCut.includes(c)?name(p.db,editor(c))+' 待排剪辑':''}</small></button>)}
    {!unplanned.length&&<p className="sp-nothing">没有待排任务</p>}
   </section>
  </div>
 </div>
}

export function SharedPlan({p,focus='',batch}:{p:App;focus?:string;batch:(rows:Card[],handoff:boolean)=>void}){
 const {db,me}=p
 const [view,mode]=useState(focus==='week'?'week':'progress')
 const [scope,scopeTo]=useState(['mine','related','follow'].includes(focus)?focus:'team')
 const [person,select]=useState(focus.startsWith('person:')?focus.slice(7):'')
 const [term,search]=useState(''),[id,detail]=useState(''),[team,setTeam]=useState(!!person)
 const [column,pick]=useState('')
 const full=teamRows(db,me)
 const filtered=teamRows(db,me,scope,person,term)
 const schedule=scope==='team'&&!person?db.cards.filter(c=>planned(c)&&(!term.trim()||[c.title,c.ip,...db.members.filter(m=>involved(db,c,m.id)).map(m=>m.name)].join(' ').toLowerCase().includes(term.trim().toLowerCase()))):filtered
 const chosen=db.cards.find(c=>c.id===id&&planned(c))
 const display=(c:Card)=>detail(c.id)
 const change=(s:string)=>{scopeTo(s);select('');search('');pick('')}
 const selectPerson=(s:string)=>{change('team');select(s)}
 const groups=lanes.map(key=>({key,items:filtered.filter(c=>step(c)===key)}))
 const countMine=full.filter(c=>mineOnTeam(db,c,me)).length
 const urgent=full.filter(c=>attention(c))
 const summary=[['team','全组',full.length],['mine','待我处理',countMine],['related','我参与的',full.filter(c=>involved(db,c,me.id)).length],['follow','需跟进',urgent.length]] as const
 useEffect(()=>{
   if(!id)return
   const escape=(e:KeyboardEvent)=>{if(e.key==='Escape'){e.stopImmediatePropagation();detail('')}}
   window.addEventListener('keydown',escape,true)
   return ()=>window.removeEventListener('keydown',escape,true)
 },[id])
 return <main className="sp-main">
  <div className="sp-title">
    <div><h1>拍剪排期</h1><p>{date().slice(5).replace('-','/')} 周{'日一二三四五六'[new Date().getDay()]}　·　{view==='week'?'按拍摄、开剪、交期和发布记录查看':full.length+' 条进行中　·　'+(countMine?countMine+' 条待我处理':'当前没有我的待办')}</p></div>
    <div className="sp-tabs">{[['progress','团队看板',IconLayoutKanban],['week','周排期',IconCalendar]].map(([k,t,I]:any)=><button key={k} aria-pressed={view===k} onClick={()=>{mode(k);pick('')}}><I size={17}/>{t}</button>)}</div>
  </div>
  <div className="sp-tools">
    <div className="sp-filters">{summary.map(([key,title,n])=><button key={key} className={'sp-filter-'+key} aria-pressed={scope===key&&!person} onClick={()=>change(key)}>{title}<b>{n}</b></button>)}</div>
    <div className="sp-search">
     <label><IconSearch size={16}/><input aria-label="搜索团队任务" type="search" placeholder="搜标题、同事、出镜人" value={term} onChange={e=>search(e.target.value)}/></label>
     <button aria-expanded={team} onClick={()=>setTeam(!team)}><IconUsers size={17}/>按人看</button>
    </div>
  </div>
  {team&&<Workload p={p} rows={full} selected={person} pick={selectPerson}/>}
  {person&&<button className="sp-person-tag" onClick={()=>selectPerson('')}>{name(db,person)} 当前负责 · {filtered.length} 条 <IconX size={13}/></button>}
  {view==='week'?<Week p={p} rows={schedule} show={display} batch={batch}/>:<>
   <div className="sp-route">
    {groups.map(({key,items},i)=>{
      const I=icons[key]
      return <button key={key} data-tone={key} aria-pressed={column===key} onClick={()=>pick(column===key?'':key)}>
        <i><I size={19}/></i><span>{laneNames[key]}</span><b>{items.length}</b>
        {i<4&&<IconChevronRight className="sp-connector" size={14}/>}
      </button>
    })}
   </div>
   {column&&<button className="sp-person-tag" onClick={()=>pick('')}>{laneNames[column as typeof lanes[number]]} · 显示所有环节 <IconX size={13}/></button>}
   {!filtered.length?<div className="sp-blank"><IconCircleCheck size={30}/><p>{term?'没有匹配的作品':'当前筛选下没有进行中的任务'}</p><button className="link3" onClick={()=>change('team')}>查看全组</button></div>:
   <div className={'sp-columns'+(column?' focused':'')}>
   {groups.filter(group=>!column||group.key===column).map(({key,items})=><section key={key} data-tone={key} className="sp-column">
    <header><button onClick={()=>pick(column===key?'':key)} aria-pressed={column===key}>
      {(()=>{const I=icons[key];return <I size={18}/>})()}<span>{laneNames[key]}</span><b>{items.length}</b></button></header>
    {items.map(c=><Piece p={p} key={c.id} c={c} show={display}/>)}
    {!items.length&&<p className="sp-empty"><IconCheck size={16}/> 暂无任务</p>}
   </section>)}
   </div>}
  </>}
  {chosen&&<Glance c={chosen} p={p} close={()=>detail('')}/>}
 </main>
}
