import {useState} from 'react'
import {post,api,dayCN} from '../session'
import {ProductionCrew} from '../studio/Production'

export function Remake({card,snapshot,reload,toast}){
 const v=card.workbench
 const can=a=>v.allowedActions.includes(a)
 const [crew,assign]=useState({}),[busy,wait]=useState(false),[error,warn]=useState('')
 if(!can('remake.submit')&&!v.remakes?.length)return null
 const path='/videos/'+card.id+'/remakes'
 const version=card.rowVersion
 async function submit(url,body,done){
   if(busy)return
   wait(true);warn('')
   try{
     const data=await post(url,{...body,version})
     await reload()
     if(done)done(data)
     else toast('已保存')
   }catch(e){warn(e.message)}finally{wait(false)}
 }
 const form=(run)=>e=>{e.preventDefault();run(Object.fromEntries(new FormData(e.currentTarget)))}
 const scope=snapshot.scopes.find(s=>s.projectId===v.projectId&&s.businessLine===v.businessLine&&s.accountId===v.accountId)
 return <section className="vx-box"><h3>试拍下一版</h3>
 {can('remake.submit')&&<details open={location.hash.endsWith('/remake')}><summary>用这条作品做新稿</summary>
 <form className="live-form" onSubmit={form(b=>submit(path,b,()=>toast('二创已提交，请等待审批')))}>
   <label>这次只改哪一点？<input name="changedVariable" required maxLength={48} placeholder="例如，开头三秒"/></label>
   <label>想验证什么？<textarea name="hypothesis" required maxLength={1000}/></label>
   <button className="vx-primary" disabled={busy}>提交二创</button>
 </form></details>}
 {v.remakes?.map(r=><article key={r.remakeId}>
   <p><b>{r.changedVariable}</b>　{r.status==='submitted'?'待审批':r.status==='approved'?'已批准':'已建新稿'}</p>
   <p>{r.hypothesis}</p>
   {r.status==='submitted'&&can('remake.approve')&&<button className="vx-outline" disabled={busy} onClick={()=>submit('/remakes/'+r.remakeId+'/approve',{})}>批准二创</button>}
   {r.status==='approved'&&can('remake.spawn')&&<details><summary>准备新稿</summary>
     <form className="live-form" onSubmit={form(b=>{
       const data={...b,...crew};if(!data.assignedReviewerId)delete data.assignedReviewerId
       submit('/remakes/'+r.remakeId+'/spawn',data,d=>location.hash='#make?page=board&card='+d.videoId)
     })}>
      <label>标题<input name="topicTitle" required maxLength={180}/></label>
      <label>日期<input name="businessDate" type="date" defaultValue={dayCN()} required/></label>
      <ProductionCrew p={{api,db:snapshot.db}} value={crew} onChange={assign} scope={scope}/>
      <label>新稿正文<textarea name="contentMarkdown" required/></label>
      <button className="vx-primary" disabled={busy||!crew.assignedShooterId||!crew.assignedEditorId}>新建作品并送审</button>
     </form></details>}
  </article>)}
 {error&&<p role="alert" className="fetch-error">{error}</p>}
 </section>
}
