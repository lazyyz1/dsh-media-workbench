import React,{useEffect,useState,useRef} from 'react'
import {RelaunchPanel} from './dossier/RelaunchPanel'
import {api,dayCN} from './session'
import {money} from './lib/core/metrics.mjs'
import {checkIdentity} from './lib/studio/submission.mjs'
const path='/imports/haitun/materials'
export function MaterialSync({snapshot,day}){
 const settings=snapshot.materials
 const [a,setA]=useState(settings?.day||day),[b,setB]=useState(settings?.through||day)
 const [current,show]=useState(null),[busy,wait]=useState(false),[error,warn]=useState(''),[selected,select]=useState('')
 const live=useRef(null)
 const refresh=async()=>{
    const signal=live.current.signal
    const result=await api(path,{signal})
    if(!signal.aborted)show(result)
 }
 useEffect(()=>{
   live.current=new AbortController()
   refresh().catch(e=>{if(e.name!=='AbortError')warn(e.message)})
   return ()=>live.current.abort()
 },[])
 const running=current?.pending
 useEffect(()=>{
   if(!running)return
   const id=setTimeout(()=>refresh().catch(e=>warn(e.message)),2700)
   return ()=>clearTimeout(id)
 },[current])
 async function sync(){
   if(busy)return
   wait(true);warn('')
   try{
     if(!a||!b||a>b||Date.parse(b)-Date.parse(a)>6*86400000||b>dayCN())throw Error('请选择连续的 1 至 7 天。')
     const signal=live.current.signal
     await checkIdentity({api,me:snapshot.me,current:()=>!signal.aborted},signal)
     const r=await window.harnessHaitun.sync({day:a,through:b})
     if(!r?.ok)throw Error(r?.message||'未读到完整素材明细，请检查日期与账号。')
     if(!r.stored){
       if(!r.report)throw Error('当前工作台未返回可保存的素材数据。')
       await api(path+'/observations',{method:'POST',signal,body:{report:r.report}})
     }
     await refresh()
   }catch(e){warn(e.message)}finally{wait(false)}
 }
 const active=current?.items?.find(i=>i.id===selected)
 async function action(body){
   const signal=live.current.signal
   await checkIdentity({api,me:snapshot.me,current:()=>!signal.aborted},signal)
   await api(path,{method:'POST',signal,body})
   await refresh()
 }
 const locked=busy||running
 return <section className="vx mat-sync">
  <div className="mat-top"><div><h3>素材明细与重投</h3><small>按计划创建日期查累计数据，单独核对，不加到上方日报。{settings.isolated?'仅更新本机已核对的飞书验收档。':''}</small></div>
   <div className="mat-filters">
    <input aria-label="素材起始日期" type="date" value={a} max={dayCN()} disabled={locked} onChange={e=>setA(e.target.value)}/>至
    <input aria-label="素材截止日期" type="date" value={b} max={dayCN()} disabled={locked} onChange={e=>setB(e.target.value)}/>
    <button className="vx-primary" disabled={locked} onClick={sync}>{busy?'正在逐条核对…':running?'正在更新飞书…':settings.isolated?'同步素材并更新飞书':'同步素材明细'}</button>
   </div>
  </div>
  {error&&<p role="alert">{error}</p>}
  {current?.message&&<p role="status">{current.message}</p>}
  {current?.items?.length>0&&<><div className="mat-list">{current.items.map(i=>
    <button key={i.id} aria-pressed={i.id===selected} onClick={()=>select(selected===i.id?'':i.id)}>
     <b>{i.title}</b><small>{i.plans.length} 个计划 · {money(i.spendFen)} · {i.state}</small>
     <strong>{i.review.headline} →</strong>
    </button>)}</div>
   {active&&<><div className="mat-top"><strong>{active.title} · {active.publishedAt}</strong>
    <span>{active.state}</span></div>
    <div className="mat-analysis">
      <h3>{active.review.headline}</h3><p>{active.review.why}</p>
      {active.review.findings.map(t=><p key={t}>{t}</p>)}
      <p><b>下一轮怎么试　</b>{active.review.action}</p><p>{active.review.measure}</p>
      {active.review.limits.length>0&&<details><summary>统计口径与样本限制</summary>{active.review.limits.map(t=><small key={t}>{t}</small>)}</details>}
    </div>
    <RelaunchPanel key={active.id} history={active.history} plans={active.plans} period="本素材累计" refresh={refresh}
      save={!locked&&active.history?body=>action({...body,idOfVideo:active.id}):null}/>
    {active.history&&<small>保存后会把重投理由、改动和判断同步到这条视频的飞书验收档。请勿填写客户信息。</small>}
   </>}
  </>}
  {current?.rows?.length>0&&<details><summary>查看全部素材 · {current.rows.length} 条</summary>{current.rows.map((r,i)=>
    <details key={i}><summary>{r.info} · {money(r.spendFen)} · {r.plans.length} 个计划</summary>
      <p>浏览 {r.views} 次 · 点击 {r.people} 人 · {r.idleFen<0?'平台空耗出现负值':'空耗 '+money(r.idleFen)}</p>
      {r.plans.map(p=><p key={p.planId}>{p.planId} · 消耗 {money(p.spendFen)} · {p.people} 人点击 · {p.adds} 人添加</p>)}
    </details>)}</details>}
 </section>
}
