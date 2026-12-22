import {DatabaseSync} from 'node:sqlite'
import {parseMaterials} from '../../shared/parsers/haitun-materials.mjs'
import {prepareMaterials} from '../../shared/parsers/material-archive.mjs'
import {validateRelaunch} from './relaunches.mjs'
import {sha256} from '../../shared/contracts/office-identity-v1.mjs'
import {cleanText} from '../feishu/projection.mjs'
import {transaction} from '../db/connection.mjs'

// Scope is supplied by the host. Only a trusted reader may call store, never
// the web view. The host supplies the pre-verified allocation/document pairs.
export function openMaterialReview({path,scope,grants=[],deliver,canAccess,range}){
 if(!scope||typeof canAccess!=='function'||!range)throw Error('MATERIAL_CONFIG')
 const db=new DatabaseSync(path,{timeout:4000})
 const owner=sha256(JSON.stringify(scope))
 db.exec(`CREATE TABLE IF NOT EXISTS captures(
  owner TEXT NOT NULL, digest TEXT NOT NULL, stamp TEXT NOT NULL, payload TEXT NOT NULL,PRIMARY KEY(owner,digest));
  CREATE TABLE IF NOT EXISTS decisions(
  owner TEXT NOT NULL, video TEXT NOT NULL, token TEXT NOT NULL, stamp INTEGER NOT NULL, request_hash TEXT NOT NULL,
  event TEXT NOT NULL, payload TEXT NOT NULL, PRIMARY KEY(owner,token));
  CREATE TABLE IF NOT EXISTS deliveries(
  owner TEXT NOT NULL, video TEXT NOT NULL, digest TEXT NOT NULL, state TEXT NOT NULL, stamp INTEGER NOT NULL,
  result TEXT, PRIMARY KEY(owner,video,digest))`)
 let closed=false,busy=null
 const allowed=()=>{if(closed||!canAccess())throw Error('MATERIAL_ACCESS')}
 function current(){
   const row=db.prepare('SELECT * FROM captures WHERE owner=? ORDER BY stamp DESC LIMIT 1').get(owner)
   if(!row)return {}
   const report=parseMaterials(JSON.parse(row.payload))
   if(report.fingerprint!==row.digest)throw Error('MATERIAL_CHANGED')
   const history=new Map()
   for(const grant of grants){
     const seen=new Map()
     for(const e of db.prepare('SELECT * FROM decisions WHERE owner=? AND video=? ORDER BY rowid').all(owner,grant.id)){
       const v=JSON.parse(e.payload)
       seen.set(v.id,{...v,createdAt:e.stamp})
     }
     history.set(grant.id,[...seen.values()])
   }
   return {report,items:prepareMaterials(report,grants,history)}
 }
 const delivery=(i)=>db.prepare('SELECT * FROM deliveries WHERE owner=? AND video=? AND digest=?').get(owner,i.id,i.revision)
 const mark=(item,status,detail=null)=>db.prepare('INSERT OR REPLACE INTO deliveries VALUES(?,?,?,?,?,?)')
   .run(owner,item.id,item.revision,status,Date.now(),JSON.stringify(detail))
 function enqueue(report,items){
   if(!deliver||!items.length)return
   for(const item of items)mark(item,'pending')
   const jobs=[...items]
   const run=async()=>{
     while(jobs.length){
       const item=jobs.shift()
       try{
         allowed()
         const result=await deliver(item,report,()=>!closed&&canAccess()&&delivery(item)?.state==='pending')
         if(!result?.verified)throw Error('MATERIAL_VERIFY')
         mark(item,'synced',result)
         console.info('verified material dossier',result.revision,result.images,result.unchanged?'unchanged':'updated')
       }catch(e){
         mark(item,'failed')
         console.info('material sync incomplete',e.name,e.kind||'',e.stack?.split('\n').find(l=>l.includes('file:///'))?.split('/').at(-1)?.slice(0,65))
       }
     }
   }
   busy=run().finally(()=>{busy=null})
 }
 function store(payload){
   allowed()
   if(busy)throw Error('MATERIAL_BUSY')
   const report=parseMaterials(payload)
   if(Math.abs(Date.parse(report.capturedAt)-Date.now())>180000)throw Error('MATERIAL_STALE')
   const {items}=transaction(db,()=>{
     const previous=db.prepare('SELECT stamp FROM captures WHERE owner=? ORDER BY stamp DESC LIMIT 1').get(owner)
     if(previous&&previous.stamp>report.capturedAt)throw Error('MATERIAL_STALE')
     db.prepare('INSERT OR REPLACE INTO captures VALUES(?,?,?,?)').run(owner,report.fingerprint,report.capturedAt,JSON.stringify(payload))
     return current()
   })
   console.info('material captured',report.rows.length,report.planCount,items.length)
   enqueue(report,items)
 }
 function review(input,key){
   allowed()
   if(!deliver||busy||typeof key!=='string'||key.length>140)throw Error('MATERIAL_BUSY')
   const {idOfVideo,...body}=input,token=sha256(key),hash=sha256(JSON.stringify(input))
   const prior=db.prepare('SELECT request_hash FROM decisions WHERE owner=? AND token=?').get(owner,token)
   if(prior){if(prior.request_hash!==hash)throw Error('MATERIAL_CONFLICT');return}
   const updated=transaction(db,()=>{
     const {items}=current(),selected=items?.find(i=>i.id===idOfVideo)
     if(!selected)throw Error('MATERIAL_UNBOUND')
     const {item,action}=validateRelaunch(selected,body,p=>{
       if(!selected.plans.includes(p))throw Error('MATERIAL_UNBOUND')
     })
     if(!cleanText(item.note,true))throw Error('MATERIAL_NOTE')
     db.prepare('INSERT INTO decisions VALUES(?,?,?,?,?,?,?)').run(owner,idOfVideo,token,Date.now(),hash,action,
       JSON.stringify({...item,withdrawn:action==='withdraw'}))
     return current()
   })
   enqueue(updated.report,updated.items.filter(i=>i.id===idOfVideo))
 }
 function read(){
   allowed()
   const {report,items}=current()
   if(!report)return {message:'请选择海豚计划的创建日期，最多连续 7 天。',items:[],rows:[]}
   const list=items.map(i=>{
     const saved=delivery(i),result=saved?.result&&JSON.parse(saved.result)
     const state=saved?.state==='synced'?'飞书已回读 · 修订 '+result.revision:saved?.state==='failed'?'写入未完成，请重试':busy?'正在更新飞书':'待重新同步'
     return {id:i.id,title:i.title,publishedAt:i.row.publishedAt,plans:i.plans,spendFen:i.row.spendFen,review:i.review,
      history:deliver?{revision:i.revision,records:i.records}:null,state,url:saved?.state==='synced'?i.url:null}
   })
   const done=items.filter(i=>delivery(i)?.state==='synced').length
   return {message:report.day+' 至 '+report.through+' · 已读取 '+report.rows.length+' 条素材、'+report.planCount+' 个计划。'+
     (list.length?'已核对 '+list.length+' 条作品，飞书回读 '+done+' / '+list.length+'。':'该时间段没有已登记的档案关联。')+
     (report.rows.length>list.length?'其余素材只保留来源。':''),pending:!!busy,items:list,rows:report.rows}
 }
 return {store,review,read,settings:{day:range[0],through:range[1],isolated:!!deliver},
    async stop(){await busy;closed=true;db.close()}}
}
