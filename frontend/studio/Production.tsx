import React,{useEffect,useState} from 'react'
import {crewUrl,directory,runProduction,pathFor,command,wb,allows} from './commands'
import {createPortal} from 'react-dom'
import {Shell} from './shared'
import {name} from './model'

export function Delegation({p}:any){
  const v=wb(p.c),cut=v.latestCut
  const [open,show]=useState(false),[people,set]=useState<any[]>([]),[actor,select]=useState(''),[until,choose]=useState('')
  const [error,warn]=useState('')
  const path=pathFor(p.c)+'/cuts/'+cut?.cutVersionId
  useEffect(()=>{
    if(!open)return
    const controller=new AbortController()
    p.api(path+'/delegate-options',{signal:controller.signal}).then((data:any)=>{
      if(!controller.signal.aborted&&data.videoId===v.videoId&&data.cutVersionId===cut.cutVersionId)set(data.delegates)
    }).catch((e:any)=>{if(!controller.signal.aborted)warn(e.message)})
    return ()=>controller.abort()
  },[open,path,cut?.delegations?.length])
  if(!allows(cut,'delegation.write'))return null
  const assign=async()=>{
    const expiresAt=Date.parse(until+':00+08:00')
    if(!actor||!Number.isFinite(expiresAt)||expiresAt<=Date.now()||expiresAt>Date.now()+7*86400000)
      return warn('请选择代审人和未来七天以内的结束时间。')
    const ok=await runProduction(p,api=>command(api,path+'/delegations',{actingReviewerId:actor,expiresAt}),'已委派本版',warn)
    if(ok){select('');choose('');warn('')}
  }
  return <><button className="link3" data-action="delegate-panel" onClick={()=>show(true)}>委派代审</button>
    {open&&createPortal(<div className="overlay3 production-dialog"><Shell title="临时代审" close={()=>show(false)}>
      <div className="stack slim"><b>{p.c.title} · 精剪 V{cut.cutNo}</b>
        {!cut.delegations.length&&<small>本版暂无有效委派</small>}
        {cut.delegations.map((d:any)=><div className="between" key={d.delegationId}>
          <span>{d.personLabels?.[d.actingReviewerId]||name(p.db,d.actingReviewerId)} · 至 {new Date(d.expiresAt+28800000).toISOString().slice(0,16).replace('T',' ')}</span>
          <button className="btn" onClick={()=>runProduction(p,api=>command(api,path+'/delegations/'+d.delegationId,{},'DELETE'),'已撤销委派',warn)}>撤销委派</button>
        </div>)}
        <label>代审人<select name="actingReviewerId" value={actor} onChange={e=>select(e.target.value)}>
          <option value="">{people.length?'请选择代审人':'没有可委派的人员'}</option>
          {people.map(item=><option key={item.personId} value={item.personId}>{item.displayName||item.personId}</option>)}
        </select></label>
        <label>有效至（北京时间）<input name="expiresAt" type="datetime-local" value={until} onChange={e=>choose(e.target.value)}/></label>
        {error&&<small role="alert">{error}</small>}
        <button className="btn primary" disabled={!actor||!until} onClick={assign}>委派此版</button>
      </div></Shell></div>,document.body)}
  </>
}

export function VersionHistory({p}:any) {
  const v=wb(p.c),[current,load]=useState(0),[text,set]=useState(''),[error,warn]=useState('')
  useEffect(()=>{
    set('');warn('')
    if(!current)return
    const controller=new AbortController()
    p.api(pathFor(p.c)+'/manuscripts/'+current,{signal:controller.signal}).then((r:any)=>{
      if(controller.signal.aborted)return
      if(r.videoId!==v.videoId||r.version!==v.version||r.revisionNo!==current)throw Error('稿件已更新，请刷新。')
      set(r.contentMarkdown)
    }).catch((e:any)=>{if(!controller.signal.aborted)warn(e.message)})
    return ()=>controller.abort()
  },[current,v.videoId,v.version])
  if(!v.manuscripts?.length)return null
  return <details className="trail" onToggle={e=>{if(!e.currentTarget.open){load(0);set('')}}}>
    <summary data-action="history-manuscripts">历史稿件 · {v.manuscripts.length} 版</summary>
    {v.manuscripts.map((m:any)=><div data-revision={m.revisionNo} key={m.revisionNo}>
      <div className="between"><b>第 {m.revisionNo} 稿</b><small>{({submitted:'已提交',approved:'已通过',returned:'待改稿',draft:'待改稿',superseded:'已替代'} as any)[m.reviewStatus]||'待核对'}</small>
      <button className="link3" onClick={()=>{set('');load(current===m.revisionNo?0:m.revisionNo)}}>{current===m.revisionNo?'收起正文':'查看正文'}</button></div>
      {m.returnReason&&<p>{m.returnReason}</p>}
      {current===m.revisionNo&&text&&<pre className="manuscript">{text}</pre>}
    </div>)}
    {error&&<small role="alert">{error}</small>}
  </details>
}

export function ProductionCrew({p,scope,value,onChange,locked=false,includeIP=false}:any){
  const [people,set]=useState<any>()
  const [error,warn]=useState('')
  const url=scope && crewUrl(scope)
  useEffect(()=>{
    const controller=new AbortController()
    set(undefined);warn('')
    if(url&&!locked)p.api(url,{signal:controller.signal}).then((options:any)=>{
      if(controller.signal.aborted)return
      if(crewUrl(options)!==url)throw Error('项目范围已变化。')
      set(options)
    }).catch((e:any)=>{if(!controller.signal.aborted)warn(e.message)})
    return ()=>controller.abort()
  },[url,locked])
  function select(key:string,label:string,rows:any[],optional=false){
    const id=value[key]||''
    const display=(personId:string)=>p.db.members.find((m:any)=>m.id===personId)?.name||personId
    if(locked)return <label>{label}<b>{display(id)||'未指定'}</b></label>
    return <label>{label}<select name={key} value={id} disabled={!people} onChange={e=>onChange({...value,[key]:e.target.value})}>
      <option value="">{!people?'正在读取…':optional?'交片时指定':'请选择'+label}</option>
      {rows?.map(r=><option key={r.personId} value={r.personId}>{r.displayName||display(r.personId)}</option>)}
    </select></label>
  }
  return <>
    <div className="pair">{select('assignedShooterId','拍摄',people?.shooters)}
      {select('assignedEditorId','剪辑',people?.editors)}</div>
    <div className="pair">{select('assignedReviewerId','审片人',people?.reviewers,true)}
      {includeIP&&<label>出镜账号<select name="destinationId" value={value.destinationId||''}
        onChange={e=>onChange({...value,destinationId:e.target.value})}><option value="">请选择</option>
        {directory.map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>}</div>
    {error&&<div role="alert">{error}</div>}
  </>
}
