import {useState} from 'react'
import {type App} from './model'
import {Badge} from './Publish'
import {useEffect} from 'react'
export function RuleCenter({p}:{p:App}){
 const [data,load]=useState<any>(),[error,warn]=useState(''),[busy,wait]=useState(false)
 const fmt=t=>t?new Date(t).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'}):'尚无记录'
 async function get(kind?:string){
   if(busy)return
   wait(true);warn('')
   try{
     if(kind)await p.api('/rules/'+kind+'/refresh',{method:'POST',body:{}})
     load(await p.api('/rules/center'))
     if(kind)p.toast('规则已更新')
   }catch(e){warn(e.message)}finally{wait(false)}
 }
 useEffect(()=>{void get()},[])
 return <main className="settings rules">
   <div className="between top"><div><h1>知识库与规则中心</h1>
     <p>从飞书读取当前生效的规则，源表内容保持不变。</p></div>
     <button className="btn" onClick={()=>location.hash='#make?page=board'}>返回工作台</button>
   </div>
   {error&&<p className="notice" role="alert">{error} <button className="r-link" onClick={()=>get()}>重试</button></p>}
   {busy&&<p role="status">正在读取…</p>}
   {data&&<><section className="box stack"><h3>一视频一档目录</h3><div className="row">{data.directories.map(d=><span key={d.destinationId}>{d.label}</span>)}</div><small>每部作品只绑定一份飞书正式档案。</small></section>
   {data.rules.map(r=>{
     const index=r.ruleKind==='pacing_rules'?'08':'09', action='rules.'+index+'.refresh'
     return <section key={index} className="box stack"><div className="between">
       <h3>{index==='08'?'投流止损与加投规则':'平台违禁词库'}</h3>
       {data.allowedActions.includes(action)&&r.allowedActions.includes(action)&&
        <button className="btn" data-action={'refresh-'+index} aria-label={index==='08'?'同步投流止损与加投规则':'同步平台违禁词库'} disabled={busy} onClick={()=>get(r.ruleKind)}>同步最新规则</button>}</div>
       <span>{r.status==='ACTIVE'?'生效中':r.status==='STALE'?'待同步':'未就绪'} · {r.itemCount} 条</span>
       <small>上次同步　{fmt(r.fetchedAt)}　 有效期至　{fmt(r.expiresAt)}</small>
       {r.status!=='ACTIVE'&&<p>还没有可用的规则，请点击「同步最新规则」从飞书读取。</p>}
     </section>
   })}</>}
 </main>
}
export default function Settings({p}:{p:App}){
 const {db,viewer:me}=p
 const [grants,setGrants]=useState<any[]|null>(null)
 const [busy,setBusy]=useState(false)
 const [err,setErr]=useState('')
 const roleOptions:[string,string][]=[['boss','老板/超级管理员'],['ops','运营'],['media_buyer','投手'],['shooter','拍摄'],['editor','剪辑']]
 const loadGrants=async()=>{
   if(!me.boss)return
   setBusy(true);setErr('')
   try{const r=await p.api('/admin/grants');setGrants(r.principals||[])}
   catch(e:any){setErr(e?.message||'读取权限列表失败')}
   finally{setBusy(false)}
 }
 useEffect(()=>{if(me.boss)void loadGrants()},[me.boss])
 async function toggleRole(member:any,role:string){
   if(busy)return
   const existing=(member.roles||[]) as {projectId:string;businessLine:string;role:string}[]
   const scope=existing[0]||{projectId:member.accounts?.[0]?.projectId||'default',businessLine:member.accounts?.[0]?.businessLine||'default'}
   const hasRole=existing.some(r=>r.role===role)
   const nextRoles=hasRole?existing.filter(r=>r.role!==role):[...existing,{projectId:scope.projectId,businessLine:scope.businessLine,role}]
   const isCrew=nextRoles.some(r=>r.role==='shooter'||r.role==='editor'||r.role==='admin')
   const nextAccounts=(member.accounts||[]).map((a:any)=>({...a,canViewFunds:isCrew?false:Boolean(a.canViewFunds)}))
   setBusy(true);setErr('')
   try{
     await p.api('/admin/grants',{method:'POST',body:{
       personId:member.personId,employmentEpoch:member.employmentEpoch,grantVersion:member.grantVersion,
       roles:nextRoles,accounts:nextAccounts,
     }})
     p.toast('成员分工已更新')
     await loadGrants()
   }catch(e:any){setErr(e?.message||'保存失败')}
   finally{setBusy(false)}
 }
 return <main className="settings">
   <div className="between top">
     <div><h1>人员分工与发布账号</h1>
       <p>从公司办公系统同步成员与账号，超级管理员可在此调整新媒体内部角色，具体拍剪分工在每条作品上调整。</p></div>
     <button className="btn" onClick={()=>location.hash='#make?page=board'}>返回制作管理</button>
   </div>
   {err&&<p className="notice" role="alert">{err}</p>}
   <section className="box stack"><h3>成员分工</h3>
     {me.boss&&grants?grants.map(m=><div key={m.personId} className="person-line">
       <div className="row" style={{flexWrap:'wrap',gap:'8px 14px',alignItems:'center'}}>
         <b style={{whiteSpace:'nowrap'}}>{m.displayName||m.personId}</b>
         {roleOptions.map(([code,label])=><label key={code} style={{display:'inline-flex',alignItems:'center',gap:4,fontSize:13,cursor:'pointer'}}>
           <input type="checkbox" disabled={busy} checked={(m.roles||[]).some((r:any)=>r.role===code)} onChange={()=>void toggleRole(m,code)}/>
           <span>{label}</span>
         </label>)}
       </div>
     </div>):db.members.map(m=><div key={m.id} className="person-line"><div className="row" style={{flexWrap:'wrap',gap:'8px 14px'}}><b style={{whiteSpace:'nowrap'}}>{m.name}</b>
     <span>{m.rights.join('、')||'作品协作人'}</span></div></div>)}
   </section>
   <section className="box stack"><h3>发布账号</h3>
     {db.accounts.map(a=><div className="acct-line" key={a.id}><div className="row" style={{flexWrap:'wrap',gap:'8px 12px'}}><Badge channel={a.channel}/><span style={{whiteSpace:'nowrap'}}>{a.name}</span></div></div>)}
   </section>
 </main>
}
