import {useState,useRef,useEffect} from 'react'
import {adapter,allows,command,pathFor,runProduction,wb} from './studio/commands'
import {access,aliLink,aliHint} from './lib/schedule/delivery.mjs'
import {DailyButton} from './studio/CreativeLab'
import {BatchHandoff} from './studio/BatchHandoff'
import {StatePill} from './studio/SharedPlan'
import {attention,critical,priority,shortTime,mineOnTeam,currentTask} from './studio/productionSchedule'
import {IconCamera,IconScissors,IconArrowRight,IconCheck,IconCalendar,IconFileText,IconVideo,IconChevronRight,IconCloudUpload,IconCloudDownload,IconSend,IconSearch,IconCircleCheck} from '@tabler/icons-react'
import {editor,master as masterForDesk,stage,latest,name,has,fmt,mine,awaitingCut,pendingRaw,rawOwner,liveNotes,receiptsFor,activeCard,label} from './studio/model'
import {capable} from './studio/permissions'
import {cover} from './studio/media'

const when=t=>!t?'':String(t).endsWith('Z')?new Date(t).toLocaleString('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}):String(t).slice(5,16).replace('T',' ').replace('-','/')
const progress=(c,shoot)=>{
 if(stage(c)==='已发布')return '完成'
 if(pendingRaw(c))return shoot?'补链接':'等补链'
 if(stage(c)==='待拍摄')return shoot?(!c.slot?'待排期':currentTask(c)==='看拍摄稿'?'待拍摄':'待交原片'):'待交片'
 if(shoot)return awaitingCut(c)?'等接收':'已接收'
 if(awaitingCut(c))return '待接收'
 if(stage(c)==='待发布')return '待发布'
 if(stage(c)==='待审片')return '等审片'
 if(latest(c)?.decision==='需修改')return '待修改'
 return '剪辑中'
}
const action=(s)=>({'待排期':'安排拍摄','待拍摄':'看拍摄稿','待交原片':'交原片','补链接':'更新链接','等接收':'查看交接','已接收':'查看进度','待交片':'看拍摄稿','等补链':'查看进度','待接收':'接收原片','待发布':'去发布','等审片':'查看审片','待修改':'处理意见','完成':'查看记录'}[s]||'继续剪辑')
/** @type {Record<'shoot'|'edit', Array<[string,string[],typeof IconCamera]>>} */
const groups={
  shoot:[['待排期',['待排期'],IconCalendar],['拍摄与交片',['补链接','待拍摄','待交原片'],IconCamera],['待剪辑接收',['等接收'],IconCloudUpload],['已接收',['已接收','完成'],IconCircleCheck]],
  edit:[['待接收',['待接收'],IconCloudDownload],['剪辑中',['待修改','剪辑中'],IconScissors],['等审片',['等审片'],IconVideo],['待发布',['待发布'],IconSend]]
}
export function CrewDesk({p,cards,calendar}){
 const {db,me}=p
 const [shoot,switchPost]=useState(has(me,'拍摄')),[filter,set]=useState('工作清单'),[query,search]=useState('')
 const roles=groups[shoot?'shoot':'edit']
 const rows=cards.filter(c=>c.approved&&activeCard(c)&&(shoot?(c.worker===me.id||(!c.worker&&rawOwner(c)===me.id)):editor(c)===me.id||mineOnTeam(db,c,me)))
 .map(c=>({c,status:progress(c,shoot),todo:mineOnTeam(db,c,me)}))
 .sort((a,b)=>Number(b.todo)-Number(a.todo)||priority(a.c,b.c))
 const count=rows.filter(r=>r.todo).length
 const filtered=rows.filter(({c,status})=>{
  if(![c.title,c.ip,name(db,c.worker),name(db,editor(c))].join(' ').includes(query.trim()))return false
  if(filter==='工作清单')return !['完成','已接收','待交片','等补链'].includes(status)
  if(filter==='等待拍摄')return ['待交片','等补链'].includes(status)
  return roles.find(([title])=>title===filter)?.[1].includes(status)
 })
 const select=n=>{set(n);search('')}
 const pending=rows.filter(r=>['等补链','待交片'].includes(r.status)).length
 return <main className={'crew-desk '+(shoot?'shoot':'edit')}>
 <div className="crew-title"><div><span>{new Date().toLocaleDateString('zh-CN',{month:'long',day:'numeric',weekday:'long'})}　·　{me.name}</span><h1>{shoot?'我的拍摄':'我的剪辑'}</h1></div>
 <div className="row">{has(me,'拍摄')&&has(me,'剪辑')&&<button className="btn" onClick={()=>{switchPost(!shoot);select('工作清单')}}>{shoot?'切到剪辑':'切到拍摄'}</button>}
 {shoot&&<BatchHandoff p={p} cards={db.cards}/>}<DailyButton p={p}/><button className="btn" onClick={()=>calendar('week')}><IconCalendar size={17}/>看周排期</button></div></div>
 <div className="crew-summary">
 <div className="crew-focus"><small>{shoot?'拍摄任务':'剪辑任务'}</small><strong>{count}<span> 项待我处理</span></strong><span>{shoot?'拍完上传云盘，交给指定剪辑':'接收云盘原片，在剪映制作后交审'}</span></div>
 {roles.map(([title,states,I])=><button aria-pressed={filter===title} key={title} onClick={()=>select(title===filter?'工作清单':title)}><i><I size={20}/></i><span>{title}<b>{rows.filter(r=>states.includes(r.status)).length}</b></span></button>)}</div>
 {rows.some(r=>r.todo)&&<div className="sp-next-task">{rows.filter(r=>r.todo).slice(0,1).map(({c,status})=>
   <button key={c.id} onClick={()=>p.open(c.id)}><b>接下来</b><span>{c.title}</span><small>{attention(c) || (shoot ? (c.slot?shortTime(c.slot)+' 拍摄':'待定时间') : (c.editSlot&&!latest(c)?shortTime(c.editSlot)+' 开剪':c.due&&!masterForDesk(c)?shortTime(c.due)+' 交片':'等待处理'))}</small><strong>{status==='剪辑中'?(latest(c)?'交精剪':'交初剪'):action(status)} <IconArrowRight size={15}/></strong></button>)}</div>}
 <div className="crew-tools"><div><button aria-pressed={filter==='工作清单'} onClick={()=>select('工作清单')}>工作清单</button>{!shoot&&<button aria-pressed={filter==='等待拍摄'} onClick={()=>select('等待拍摄')}>等拍摄交片 · {pending}</button>}{!['工作清单','等待拍摄'].includes(filter)&&<button aria-pressed="true" onClick={()=>select('工作清单')}>{filter} ×</button>}</div>
 <label><IconSearch size={16}/><input type="search" aria-label="搜索我的任务" value={query} onChange={e=>search(e.target.value)} placeholder="搜标题、出镜人、同事"/></label></div>
 <div className="crew-list">
 {filtered.map(({c,status,todo})=>{
 const v=latest(c),thumb=cover(c.thumb)
 const desc= c.linkIssue?c.linkIssue:!c.raw?(c.slot?fmt(c.slot)+'　'+(c.place||''):'拍摄时间待定'):v?(v.kind+' V'+v.rev+'　'+(liveNotes(v).length?liveNotes(v).length+' 条批注　':'')+(v.reason||label(c))):
 (c.footageMemo || (awaitingCut(c)?'原片链接已交付':'已确认原片'))
 const other=shoot?name(db,editor(c)):name(db,c.worker||c.rawProvidedBy||rawOwner(c))
 return <button className="crew-row" key={c.id} onClick={()=>p.open(c.id)}>
 <div className="crew-thumb">{thumb?<img src={thumb} alt=""/>:c.raw?<IconCloudDownload size={26}/>:<IconFileText size={26}/>}</div>
 <div className="crew-work"><div><StatePill c={c} text={status}/><span>{c.ip||'待定出镜人'}</span>{attention(c)&&<em className={'sp-reminder'+(critical(c)?' danger':'')}>{attention(c)}</em>}</div><strong>{c.title}</strong><p>{desc}</p></div>
 <div className="crew-partner"><small>{shoot?'接手剪辑':'原片提供人'}</small><b>{other}</b></div>
 <div className="crew-time"><small>{shoot?c.raw||pendingRaw(c)?'交片时间':'拍摄时间':c.editSlot?'预计开剪':c.due?'成片交期':c.raw?'交片时间':'拍摄时间'}</small><b>{when(shoot?(c.rawChangedAt||c.rawProvidedAt||c.slot):(c.editSlot||c.due||c.rawChangedAt||c.rawProvidedAt||c.slot))||'待安排'}</b>{!shoot&&c.editSlot&&c.due&&<small>{when(c.due)} 交片</small>}</div>
 <span className={'crew-do '+(todo?'on':'')}>{todo?(status==='剪辑中'?(v?'交精剪':'交初剪'):action(status)):['待交片','等补链','等接收','已接收','等审片','完成'].includes(status)?action(status):'查看进度'}<IconChevronRight size={15}/></span>
 </button>
 })}
 {!filtered.length&&<div className="crew-empty"><IconCircleCheck size={32}/><b>{query?'没找到匹配的任务':'这里暂时没有任务'}</b><span>{shoot?'新稿确认派拍后，会出现在你的工作清单里。':'拍摄交了云盘链接后，这里会出现待接收的原片。'}</span>{(query||filter!=='工作清单')&&<button className="btn" onClick={()=>select('工作清单')}>返回工作清单</button>}</div>}
 </div></main>
}


function OpenFolder({p,v}){
 const host=useRef(null)
 useEffect(()=>{
  const controller=new AbortController()
  const ctx=adapter(p,controller)
  const node=access(ctx,v,'/videos/'+v.videoId)
  const hide=()=>ctx.pageSignal.dispatchEvent(new Event('denied'))
  window.addEventListener('pagehide',hide,{signal:controller.signal})
  window.addEventListener('hashchange',hide,{signal:controller.signal})
  window.addEventListener('popstate',hide,{signal:controller.signal})
  host.current.replaceChildren(node)
  return ()=>{controller.abort();node.remove()}
 },[v.videoId,v.handoff.handoffId,v.handoff.rawVersion,p.me.id])
 return <div ref={host}/>
}
export function Handoff({p}){
 const {db,c}=p,v=wb(c),h=v.handoff
 const [fix,change]=useState(false),[why,write]=useState('链接打不开或没有下载权限')
 const [busy,setBusy]=useState(false),[error,warn]=useState('')
 const [ali,showAli]=useState(false)
 const input=useRef(null)
 const canReceive=allows(v,'handoff.accept'),mayReject=allows(v,'handoff.reject')
 const send=allows(v,'handoff.submit')||allows(v,'handoff.repair')
 useEffect(()=>{
   const clear=()=>{if(input.current)input.current.value='';showAli(false)}
   const hide=()=>{if(document.hidden)clear()}
   window.addEventListener('pagehide',clear); document.addEventListener('visibilitychange',hide)
   return ()=>{clear();window.removeEventListener('pagehide',clear);document.removeEventListener('visibilitychange',hide)}
 },[c.id,h?.rawVersion])
 async function submit(action){
   const shareText=input.current?.value.trim()
   if(input.current)input.current.value=''
   showAli(false)
   if(action==='submit'&&!shareText)return warn('请先粘贴原片云盘分享内容。')
   if(action==='submit'&&h&&h.status!=='rejected'&&!confirm('新链接会使旧接收失效，确认补交？'))return
   if(action==='reject'&&!why.trim())return warn('请告诉拍摄人哪里需要处理。')
   setBusy(true);warn('')
   const ok=await runProduction(p,api=>command(api,pathFor(c)+'/handoffs'+(action==='submit'?'':'/'+h.handoffId+'/'+action),
     {rawVersion:h?.rawVersion??0,...action==='submit'&&{shareText},...action==='reject'&&{reason:why.trim()}}),
     action==='accept'?'已接收，现在可以领取原片。':action==='reject'?'已请拍摄人补链接。':'原片已交给 '+name(db,c.editor)+'。',warn)
   if(ok)change(false)
   setBusy(false)
 }
 if(!h&&!send)return null
 return <section className="crew-receive">
  <div className="crew-pair">
   <div><i><IconCamera size={18}/></i><span><small>拍摄交片</small><b>{name(db,c.worker)}</b></span></div>
   <span className="crew-line"><small>{h?.status==='accepted'?'已接收':h?.status==='submitted'?'等待接收':h?'待补链接':'待交片'}</small><IconArrowRight size={20}/></span>
   <div><i><IconScissors size={18}/></i><span><small>剪辑</small><b>{name(db,c.editor)}</b></span></div>
  </div>
  {c.linkIssue&&<p className="notice">剪辑反馈 · {c.linkIssue}</p>}
  {send&&(!h||h.status==='rejected'||fix?<div className="crew-send stack">
    <label>原片云盘链接<input ref={input} type="password" autoComplete="off" spellCheck={false} onInput={e=>showAli(aliLink(e.currentTarget.value))}
     placeholder="粘贴百度或阿里云盘分享内容，提交后清空"/></label>
    {ali&&<small role="status">{aliHint}</small>}
    <div className="actionbar">{fix&&<button className="btn" onClick={()=>{showAli(false);change(false)}}>取消</button>}
    <button className="btn primary" disabled={busy} onClick={()=>submit('submit')}>{h?'重新交片':'交给 '+name(db,c.editor)+' 剪辑'}</button></div>
  </div>:<button className="link3" onClick={()=>change(true)}>更正原片链接</button>)}
  {allows(v,'handoff.access')&&<OpenFolder p={p} v={v}/>}
  {canReceive&&<p>接收后可按需领取链接。原片有缺漏或打不开时，可请拍摄人重新交片。</p>}
  {(canReceive||mayReject)&&(!fix?<div className="actionbar">
   {mayReject&&<button className="btn" onClick={()=>change(true)}>链接有问题</button>}
   {canReceive&&<button className="btn primary" disabled={busy} onClick={()=>submit('accept')}><IconCheck size={16}/>确认接收，开始剪辑</button>}
  </div>:<div className="stack"><label>需要拍摄人处理的问题<input value={why} maxLength={300} onChange={e=>write(e.target.value)}/></label>
   <div className="actionbar"><button className="btn" onClick={()=>change(false)}>返回</button><button className="btn primary" disabled={busy||!why.trim()} onClick={()=>submit('reject')}>请拍摄补链接</button></div></div>)}
  {error&&<div role="alert">{error}</div>}
 </section>
}
export function ProductionRecord({p,c}){
 const {me,db}=p
 
 return <section className="crew-record">
 <h3>制作档案</h3>
 <div className="crew-track">{[['稿件',name(db,c.author),'第 '+c.revision+' 稿'],['拍摄',c.worker?name(db,c.worker):'已有原片',when(c.rawProvidedAt)],['剪辑',name(db,editor(c)),c.clips.length+' 版'],['审片',name(db,c.judge),c.clips.reduce((n,v)=>n+liveNotes(v).length,0)+' 条批注']].map(([t,n,x])=><div key={t}><small>{t}</small><b>{n}</b><span>{x||'已记录'}</span></div>)}</div>
 <details><summary>查看原稿与分镜</summary><p className="prose">{c.body}</p>{c.shots.map((s,i)=><p key={i}>{s.duration}　{s.visual}</p>)}</details>
 
 </section>
}
