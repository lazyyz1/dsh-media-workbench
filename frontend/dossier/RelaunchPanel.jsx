import React,{useState} from 'react'
import {IconArrowRight,IconRefresh,IconChevronRight} from '@tabler/icons-react'
import {money,total} from '../lib/core/metrics.mjs'
import {reasons,changes,goals,tips,canPair,compare,reasonFor,verdicts} from '../../shared/plan-runs.mjs'

const label=p=>p.platform==='wechat_channels'?'视频号':p.platform==='douyin'?'抖音':p.platform
const num=n=>n==null?'—':n.toLocaleString('zh-CN')
const metric=(k,n,delta=false)=>n==null?'—':k==='waste'?n/10+(delta?' 个百分点':'%'):k==='adds'?n/10+' 人':money(n)
const short=d=>d.slice(5).replace('-','/')
function Comparison({a,b,goal}){
 const {before,after,delta}=compare(a,b,goal)
 return <div className="pr-compare"><span>{goals[goal]}</span>
   <strong>{metric(goal,before)} <IconArrowRight size={14}/> {metric(goal,after)}</strong>
   {delta==null?<span>暂时无法比较</span>:<span>{delta===0?'持平':(delta>0?'高了 ':'低了 ')+metric(goal,Math.abs(delta),true)}</span>}
   <small>{a.days!==b.days?'统计天数不同，先核对投放时长。':a.end>=b.start?'统计日期有重叠，请核对两条计划各自跑了多久。':'只比较各自的记录，不能只凭差额判断原因。'}</small>
 </div>
}
function Editor({source,targets,item,busy,cancel,submit}){
 const initial=reasonFor(source)
 const [reason,reasonTo]=useState(initial),[change,changeTo]=useState(tips[initial][0])
 const [goal,goalTo]=useState(tips[initial][1]),[note,write]=useState(''),[targetId,pick]=useState('')
 const target=targets.find(p=>p.id===targetId)
 const send=e=>{
   e.preventDefault()
   if(item&&!target||!item&&!note.trim())return
   submit(item?{action:'attach',id:item.id,targetId:target.id}:
     {action:'prepare',sourceId:source.id,reason,change,note:note.trim(),goal,...target&&{targetId:target.id}})
 }
 return <form className="pr-edit" onSubmit={send}>
  <h4>{item?'关联新计划':'换方案重投'} <span>沿用这条视频 · 原计划 {source.planId}</span></h4>
  <fieldset disabled={busy}>
   {!item&&<>
    <legend>为什么再跑一次？</legend>
    <div className="pr-choices">{Object.entries(reasons).map(([key,name])=><button type="button" key={key} aria-pressed={key===reason} onClick={()=>{
      reasonTo(key);changeTo(tips[key][0]);goalTo(tips[key][1])
    }}>{name}</button>)}</div>
    <p className="pr-tip">{tips[reason][2]}</p>
    <div className="pr-control">
     <label>主要改什么<select value={change} onChange={e=>changeTo(e.target.value)}>{Object.entries(changes).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
     <label>重点看什么<select value={goal} onChange={e=>goalTo(e.target.value)}>{Object.entries(goals).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
    </div>
    <label>具体怎么改<input value={note} required maxLength={160} onChange={e=>write(e.target.value)}
      placeholder={change==='bid'?'例如，出价从 500 豆改为 600 豆，其他不变':change==='window'?'例如，把全天改成晚间 7 点到 10 点':'例如，把全国改为有线下校区的城市'}/></label>
   </>}
   {!!targets.length&&<label>{item?'选择在海豚建好的计划':'已经在海豚建好了？'}
    <select value={targetId} onChange={e=>pick(e.target.value)} required={!!item}>
      <option value="">{item?'请选择新计划':'还没建，先记下方案'}</option>
      {targets.map(p=><option key={p.id} value={p.id}>{p.planId} · {p.start} · {money(p.spend)}</option>)}
    </select></label>}
   {target?<Comparison a={source} b={target} goal={item?.goal||goal}/>:<p className="pr-tip">{item?'还没看到新计划？请先同步并确认同一账号、同一视频的新计划日报。':'这里只记录方案。请到海豚另建计划，旧计划是否继续跑由你决定。'}</p>}
   <div className="pr-actions">
    <button type="button" className="vx-outline" onClick={cancel}>取消</button>
    <button className="vx-primary" disabled={item?!target:!note.trim()}>{busy?'正在保存…':item?'确认关联':target?'保存并关联':'保存方案'}</button>
   </div>
  </fieldset>
 </form>
}
function PlanLine({p,editable,onStart}){
 return <div className="pr-line">
  <div className="pr-plan"><b>{p.planId}</b><small>{label(p)} · {p.accountId}<br/>{p.period||short(p.start)+(p.days>1?' – '+short(p.end)+' · '+p.days+' 天':'')}</small></div>
  <div className="pr-stats">{[['消耗',money(p.spend)],['空耗',money(p.idle)],[p.days>1?'添加人次':'添加人数',num(p.added)],['每人添加成本',money(p.cost)]].map(([k,v])=><div key={k}><small>{k}</small><b>{v}</b></div>)}</div>
  {editable&&!p.ambiguous&&<button type="button" className="pr-again" onClick={onStart}><IconRefresh size={14}/>换方案重投</button>}
 </div>
}
export function RelaunchPanel({plans,history,save,refresh,period='已确认日报',details}){
 const [editing,set]=useState(null),[busy,wait]=useState(false),[error,warn]=useState(''),[message,say]=useState('')
 const records=history?.records||[]
 if(!plans.length)return null
 const visible=records.filter(r=>!r.withdrawn),past=records.filter(r=>r.withdrawn)
 const editable=!!save&&!!history
 const close=()=>{set(null);warn('')}
 const start=(p,item)=>{say('');warn('');set({id:p.id,item})}
 const submit=async body=>{
   if(busy)return
   wait(true);warn('');say('')
   try{
     await save({...body,revision:history.revision})
     close()
     say(body.action==='assess'?'已记录投手判断，未改变投放状态。':body.action==='withdraw'?'已撤回这条记录，海豚计划和原账不变。':body.targetId?'已关联，原计划和新计划分别保留。':'方案已记录。去海豚另建计划，同步并确认日报后回来关联。')
   }catch(e){warn(e.message||'未能保存，请刷新后重试。')}
   finally{wait(false)}
 }
 const withdraw=r=>{if(confirm('只撤回这条重投记录，不会改动海豚计划和已确认的消耗。继续吗？'))submit({action:'withdraw',id:r.id})}
 const spend=total(plans.map(p=>p.spend)).value
 const unlinked=editable&&plans.length>1?plans.filter((p,i)=>i>0&&!visible.some(r=>r.targetId===p.id)&&!visible.some(r=>r.sourceId===p.id)):[]
 return <section className="vx-box pr">
   <div className="pr-top"><h3>投放计划 <span>{plans.length}</span></h3><div>{period} · 合计消耗 <b>{money(spend)}</b></div></div>
   {unlinked.length>0&&!editing&&<p className="pr-hint">检测到同视频新计划 {unlinked.map(x=>x.planId).join('、')}，如果是换方案重投，点对应原计划的「换方案重投」一句话记下改动，AI 复盘会自动结合前后效果一起分析。</p>}
   {message&&<p role="status" className="pr-msg">{message}</p>}
   {plans.map(p=>{
     const editingThis=editing?.id===p.id
     const relations=visible.filter(t=>t.sourceId===p.id)
     const targets=plans.filter(x=>canPair(p,x,records))
     const prior=visible.find(r=>r.targetId===p.id)
     const old=prior&&plans.find(x=>x.id===prior.sourceId)
     return <article className="pr-row" key={p.key}>
       {old&&<small className="pr-parent">从 {old.planId} 调整后重投</small>}
       <PlanLine p={p} editable={editable&&!editing&&!busy} onStart={()=>start(p)}/>
       {p.ambiguous&&<p className="pr-hint">同一天有多份记录，先核对素材和金额，再做比较。</p>}
       {p.notice?<p className="pr-hint">{p.notice}</p>:p.added===0&&p.spend>0&&<p className="pr-hint">已有消耗，暂时没人添加。先检查添加入口，再看人群是否合适。</p>}
       {relations.map(r=>{
         const next=plans.find(x=>x.id===r.targetId)
         return <div key={r.id} className="pr-note">
          <div className="pr-top"><b>{reasons[r.reason]} · {changes[r.change]}</b><small>{next?'重投到 '+next.planId:'待关联新计划'}</small></div>
          <p>{r.note}</p>
          {next?<Comparison a={p} b={next} goal={r.goal}/>:<small>重点看{goals[r.goal]}。在海豚新建，确认日报后再关联。</small>}
          {next&&<div className="pr-decision">
           <small>投手判断{r.verdict&&r.createdAt?' · '+new Date(r.createdAt).toLocaleDateString('zh-CN',{timeZone:'Asia/Shanghai'}):''}</small>
           {editable&&!editing?<div className="pr-choices">{Object.entries(verdicts).map(([k,v])=>
             <button key={k} aria-pressed={r.verdict===k} disabled={busy||p.ambiguous||next.ambiguous}
               onClick={()=>{if(r.verdict!==k)submit({action:'assess',id:r.id,verdict:k})}}>{v}</button>)}</div>:
             <span>{verdicts[r.verdict]||'待复盘'}</span>}
          </div>}
          {editable&&!editing&&<div className="pr-actions">
           <button type="button" disabled={busy} className="pr-link" onClick={()=>withdraw(r)}>撤回记录</button>
           {!next&&<button type="button" disabled={busy} className="vx-outline" onClick={()=>start(p,r)}>关联新计划</button>}
          </div>}
         </div>
       })}
       {editingThis&&<Editor key={p.id} source={p} item={editing.item} targets={targets} busy={busy} cancel={close} submit={submit}/>}
       {details&&<details><summary>查看日报明细 <IconChevronRight size={13}/></summary>{details(p)}</details>}
     </article>
   })}
   {error&&<p role="alert">{error} {refresh&&<button className="pr-link" onClick={refresh}>刷新核对</button>}</p>}
   {past.length>0&&<details><summary>已撤回 · {past.length} 条</summary>{past.map(r=><p key={r.id}>{plans.find(x=>x.id===r.sourceId)?.planId} · {reasons[r.reason]} · {r.note}</p>)}</details>}
   <small className="pr-foot">同一计划跨日只列一次，人数未跨日、跨计划去重。— 表示数据不足。{plans.length>1?'只有手动关联的计划才记为重投。':''}</small>
 </section>
}
