import {useState} from 'react'
import {IconBrandWechat,IconBrandTiktok,IconExternalLink,IconCircleCheckFilled} from '@tabler/icons-react'
import {type DetailProps,name,latest} from './model'
import {Copy} from './shared'
import {composer} from './connections'
import {allows,runProduction,command,wb,adapter} from './commands'
import {dispatchAccounts} from '../lib/studio/release.mjs'
import './publish.css'
export function Badge({ channel }: { channel: string }) {
  return channel === '视频号' ? (
    <span className="badge wx">
      <IconBrandWechat size={18} />
      视频号
    </span>
  ) : (
    <span className="badge dy">
      <IconBrandTiktok size={17} />
      抖音
    </span>
  )
}

const channel=(key:string)=>key==='wechat_channels'?'视频号':'抖音'
const time=(t:number)=>new Date(t+28800000).toISOString().slice(0,16)
// Keep only retry keys for the current document. The server independently verifies
// the approval and each account before writing the next task.
const batches=new Map<string,any>()
const batchKey=(p:any,approvalId:string)=>JSON.stringify([p.session.tenantId,p.session.personId,p.session.employmentEpoch,
  p.session.grantVersion,p.session.authzVersion,p.c.id,approvalId])

export async function addTasks(p:DetailProps,selected:any[],approvalId:string,cutVersionId:string){
  const ctx=adapter(p)
  const batch={videoId:p.c.id,cutVersionId,approvalId,
    items:selected.map(({platform,accountId})=>({platform,accountId,key:crypto.randomUUID(),done:false}))}
  batches.set(batchKey(p,approvalId),batch)
  try{
    const result=await dispatchAccounts(ctx,batch)
    if(result&&!result.error)batches.delete(batchKey(p,approvalId))
    return result?.error?'已通过，部分账号未建任务，请在发布页核对后补充。':'已通过并安排 '+selected.length+' 个账号发布。'
  }catch{return '本版已通过，请在发布页核对任务，补充未完成的账号。'}
}

function Destination({p,t}:any){
 const {me,db}=p
 const [raw,set]=useState(''),[post,change]=useState(''),[reason,why]=useState('')
 const [when,book]=useState(time(t.publishedAt||Date.now())),[error,warn]=useState('')
 const [correct,show]=useState(false)
 const title=channel(t.platform)
 const published=t.status==='published'
 const receipt=t.revisions?.at(-1)
 const by=t.assignedPublisherId
 const claim=()=>runProduction(p,api=>command(api,'/publish-tasks/'+t.taskId+'/claim',{version:t.version}),'已领取发布',warn)
 async function save(){
   const publishedAt=t.publishedAt??Date.parse(when+':00+08:00')
   const link=raw.trim()
   if(!post.trim()&&!link)return warn('请填写作品编号或链接。')
   if(!Number.isSafeInteger(publishedAt)||publishedAt>Date.now())return warn('请填写实际发布时间，不能晚于现在。')
   if(published&&!reason.trim())return warn('请说明更正原因。')
   const ok=await runProduction(p,api=>command(api,'/publish-tasks/'+t.taskId+'/receipt',{
      version:t.version,publishedAt,actualPublisherId:by,platformPostId:post.trim()||null,
      platformUrl:link||null,reason:reason.trim()||'平台作品公开后回填'
   }),published?'已记录更正，历史回执保留。':'已保存发布回执。',warn)
   if(ok){show(false);warn('')}
 }
 return <section className="post-item" aria-label={title+' · '+t.accountId}>
  <div className="post-dest"><div className="post-ident">
   <div className="row"><Badge channel={title}/><b>{t.accountId}</b></div>
   <small>{published?'已发布':by?'等待回填':'待领取'}{by?' · '+name(db,by):''}</small>
  </div>
  {allows(t,'publish.claim')&&<button className="btn primary" onClick={claim}>领取发布</button>}
  {!published&&by===me.id&&allows(t,'receipt.write')&&<a href={composer[title]} target="_blank" rel="noreferrer noopener"
      className={'btn post-jump '+(title==='视频号'?'post-wx':'post-dy')}>去{title}发布 <IconExternalLink size={15}/></a>}
  {receipt?.platformUrl&&<a className="link3" href={receipt.platformUrl} rel="noopener noreferrer" target="_blank">查看作品 <IconExternalLink size={14}/></a>}
  </div>
  {published&&<div className="post-record"><p>{receipt?.platformPostId||receipt?.platformUrl}</p>
    <small>{time(t.publishedAt).replace('T',' ')} · 实际发布 {name(db,t.actualPublisherId)} · 记录 {name(db,t.recordedByPersonId)}</small>
    {t.revisions?.length>0&&<details><summary>回填与更正记录 · {t.revisions.length} 次</summary>{t.revisions.map((r:any)=>
      <div className="revision" key={r.revisionNo}>
       <p>第 {r.revisionNo} 次 · {r.platformPostId||r.platformUrl} · {r.reason}</p>
       <small className="byline"><span>实际发布人 {r.personLabels?.[r.actualPublisherId]||r.actualPublisherId}</span>
       <span>记录人 {r.personLabels?.[r.recordedByPersonId]||r.recordedByPersonId}</span></small>
      </div>)}</details>}
    {allows(t,'receipt.write')&&<button className="link3" onClick={()=>show(!correct)}>{correct?'取消':'更正回执'}</button>}</div>}
  {allows(t,'receipt.write')&&by&&(!published||correct)&&<div className="stack slim">
    <small>{by===me.id?'本人发布':'为 '+name(db,by)+' 代填，实际发布人不变。'}</small>
    <div className="post-input"><input aria-label={title+'分享链接 '+t.accountId} placeholder={'粘贴'+title+'公开作品链接'}
       value={raw} onChange={e=>set(e.target.value)}/></div>
    <label>作品编号（和链接任选其一）<input value={post} onChange={e=>change(e.target.value)}/></label>
    {!published&&<label>实际发布时间（北京时间）<input type="datetime-local" value={when} onChange={e=>book(e.target.value)}/></label>}
    {published&&<label>更正原因<input value={reason} onChange={e=>why(e.target.value)}/></label>}
    <button className="btn primary" onClick={save}>{published?'保存更正':'保存发布回执'}</button>
  </div>}
  {error&&<div role="alert">{error}</div>}
 </section>
}

export default function Publish(p:DetailProps){
 const v=wb(p.c),cut=v.latestCut
 const [selected,set]=useState<string[]>([])
 const [error,warn]=useState('')
 const tasks=v.publishTasks.filter((t:any)=>t.approvalId===cut?.approvalId&&['pending','published'].includes(t.status))
 const all=v.publishAccounts||[],done=tasks.filter((t:any)=>t.status==='published').length
 const choices=all.filter((a:any)=>selected.includes(a.accountId))
 const key=batchKey(p,cut?.approvalId)
 const retry=batches.get(key)
 const missing=retry?.items.filter((a:any)=>all.some((b:any)=>b.accountId===a.accountId&&b.platform===a.platform))||[]
 const retryFailed=()=>runProduction(p,async()=>{
    const result=await dispatchAccounts(adapter(p),retry)
    if(result&&!result.error)batches.delete(key)
    return result?.message
 },'已核对发布任务',warn)
 const add=async()=>{
    if(!choices.length||!confirm('确认创建所选账号的发布任务？仍需本人前往对应平台发布。'))return
    if(await runProduction(p,()=>addTasks(p,choices,cut.approvalId,cut.cutVersionId),undefined,warn))set([])
 }
 if(!cut||cut.status!=='approved'||cut.rawBindingStatus!=='current')return <p className="notice">本片当前不可发布，请核对最终版。</p>
 return <div className="post-flow stack">
  <div className="between"><small>使用剪映导出的精剪 V{latest(p.c)?.rev} 原文件。</small>
    <Copy label="复制发布内容" text={[p.c.title,p.c.caption].filter(Boolean).join('\n')} toast={p.toast}/></div>
  <div className="post-heading between"><b className="row">{tasks.length&&done===tasks.length?
    <><IconCircleCheckFilled size={18}/>全部账号已发布</>:tasks.length>1?'多平台发布':'发布安排'}</b><small>{tasks.length?`${done} / ${tasks.length} 个账号已回填`:'尚未选择发布账号'}</small></div>
  <div className="post-destinations">{tasks.map((task:any)=><Destination key={task.taskId+':'+task.version} p={p} t={task}/>)}</div>
  {missing.length>0&&allows(v,'publish.create')&&<div className="notice">
    未完成的发布安排：{missing.map((a:any)=>channel(a.platform)+' '+a.accountId).join('、')}
    <button className="btn" data-action="retry-publishing" onClick={retryFailed}>核对并重试未完成账号</button></div>}
  {all.length>0&&allows(v,'publish.create')&&<details open={!tasks.length}><summary>添加发布账号</summary>
   {all.map((a:any)=><label key={a.accountId} className="check"><input type="checkbox" checked={selected.includes(a.accountId)}
       onChange={e=>set(e.target.checked?[...selected,a.accountId]:selected.filter(id=>id!==a.accountId))}/>
       {channel(a.platform)} · {a.accountId}</label>)}
   <button className="btn primary" disabled={!choices.length} onClick={add}>创建发布任务</button>
  </details>}
  {allows(cut,'approval.revoke')&&<details><summary>需要撤销定稿？</summary>
    <button className="plain danger" onClick={()=>{if(confirm('确定撤销本版终审并冻结后续发布和投流？'))
     runProduction(p,api=>command(api,'/videos/'+p.c.id+'/cuts/'+cut.cutVersionId+'/revoke-approval',{version:cut.version}),'已撤销终审',warn)}}>撤销终审并冻结</button></details>}
  {error&&<div role="alert">{error}</div>}
 </div>
}
