import type { App, Card, DB, Script } from './model'
import { checkIdentity } from '../lib/studio/submission.mjs'

export const wb=(c:any)=>c?.workbench
export const allows=(item:any,key:string)=>item?.allowedActions?.includes(key)===true
export const pathFor=(c:Card)=>'/videos/'+c.id
export const command=(api:any,path:string,body:any,method='POST',key?:string)=>api(path,{method,body,key})
const running=new Set<string>()
export function adapter(p:any,controller=new AbortController()) {
  const {signal}=controller
  const api=async(path:string,options:any={})=>{
    signal.throwIfAborted()
    const res=await p.api(path,{...options,signal:options.signal?AbortSignal.any([signal,options.signal]):signal})
    signal.throwIfAborted()
    return res
  }
  return {api,me:p.session,video:wb(p.c),state:{},current:()=>!signal.aborted,signal,pageSignal:signal,
    cleanup:(fn:()=>void)=>signal.addEventListener('abort',fn,{once:true}),
    result:(message:string,error:boolean)=>({message,error}),
    write:(path:string,body:any,method?:string,key?:string)=>command(api,path,body,method,key),
    tell:p.toast,report:(e:Error)=>p.toast(e.message),reload:p.reload}
}
export async function runProduction(p:any,work:(api:any)=>Promise<any>,msg?:string,fail?:(m:string)=>void):Promise<boolean>{
  const key=[p.session.tenantId,p.session.personId,p.c?.id??'all'].join('|')
  if(running.has(key))return false
  running.add(key)
  try {
    const local=adapter(p)
    await checkIdentity(local)
    const result=await work(local.api)
    await p.reload()
    const text=typeof result==='string'?result:msg
    if(text)p.toast(text)
    return true
  } catch(e:any) {
    if([0,401,403,404,409,503].includes(e.status)||e.partial)await p.reload().catch(()=>{})
    const message=e.message||'操作未完成，请刷新重试。'
    p.toast(message)
    fail?.(message)
    return false
  } finally { running.delete(key) }
}

export const today=()=>new Date(Date.now()+28800000).toISOString().slice(0,10)
export const directory=[['duanzong_b','段局教培 B 端'],['duanzong_c','天工少年 C 端'],['shanshi_b','山石 IP']]
export const scopes=(p:any)=>(p.scopes??p.db.scopes??[]).filter((s:any)=>allows(s,'video.create'))
export const crewUrl=(s:any)=>'/projects/'+s.projectId+'/lines/'+s.businessLine+'/accounts/'+s.accountId+'/crew-options'

export function markdown(row:Script){
  return ['标题：'+row.title.trim(),row.ip&&'出镜人：'+row.ip, '口播：'+row.body.trim(),
    row.coverTitle&&'封面文案：'+row.coverTitle,row.caption&&'发布文案：'+row.caption,
    row.shots?.length && ['分镜：',...row.shots.map(s=>[s.duration,s.visual,s.speech].filter(Boolean).join(' ｜ '))].join('\n'),
    (row as Card).loop?.action && '备注：发布后核对'+(row as Card).loop?.action,
    (row as any).referenceKey && '参考案例：'+(row as any).referenceKey].filter(Boolean).join('\n')
}
export async function createProduction(api:any,scope:any,row:any,crew:any,kind:string,key:string){
  if (!scope || !crew.assignedShooterId || !crew.assignedEditorId || crew.assignedShooterId===crew.assignedEditorId)
    throw Error('请选择不同的拍摄人和剪辑人。')
  const {projectId,businessLine,accountId}=scope
  const draft=kind==='导入稿件'
  return command(api,'/videos',{projectId,businessLine,accountId,businessDate:today(),topicTitle:row.title.trim(),
    ...crew,manuscriptRequired:draft,...draft && {contentMarkdown:markdown(row)},
    ...kind==='已有原片' && {existingFootage:true}},'POST',key)
}
export async function editCrew(api:any,c:Card,fields:any,version=wb(c).version){
  const v=wb(c)
  if(fields.assignedShooterId===v.assignedShooterId && fields.assignedEditorId===v.assignedEditorId &&
    (fields.assignedReviewerId||null)===(v.assignedReviewerId||null))return {version}
  if(!allows(v,'crew.write'))throw Error('当前分工不可调整。')
  return command(api,pathFor(c)+'/crew',{version,...fields},'PATCH')
}
export function scheduleData(c:Card,changes:any) {
  const v=wb(c)
  const data={version:v.version,scheduledDate:v.scheduledDate??null,editWindowStartMin:v.editWindowStartMin??null,
    editWindowEndMin:v.editWindowEndMin??null,due:v.due??null,shootAt:v.shootAt??null}
  if (changes.slot!==undefined)data.shootAt=changes.slot||null
  if (changes.due!==undefined)data.due=changes.due||null
  if (changes.editSlot!==undefined){
    const s=changes.editSlot
    data.scheduledDate=s?s.slice(0,10):null
    data.editWindowStartMin=s?Number(s.slice(11,13))*60+Number(s.slice(14,16)):null
    const duration=changes.duration??(v.editWindowEndMin!=null?v.editWindowEndMin-v.editWindowStartMin:60)
    data.editWindowEndMin=s?data.editWindowStartMin+duration:null
    if(s&&data.editWindowEndMin>1440)throw Error('开剪时段不能跨天，请调整时长。')
  }
  return data
}
export const schedule=(api:any,c:Card,changes:any,version=wb(c).version)=>
  command(api,pathFor(c)+'/schedule',{...scheduleData(c,changes),version},'PATCH')

export async function saveBatch(p:any,cards:Card[],data:{shareText?:string,shootAt?:string,place?:string}){
  if(!cards.length || cards.length>50){p.toast('一次选择 1 至 50 条作品。');return false}
  return runProduction(p,async api=>{
    const failures:string[]=[]
    if(data.shareText!==undefined){
      const items=cards.map(c=>({videoId:c.id,shareText:data.shareText,rawVersion:wb(c).handoff?.rawVersion??0,
        ...cards.length>1&&{sceneAnchor:cards[0].id,...wb(c).handoff && {replaceConfirmed:true}}}))
      if(cards.some(c=>wb(c).handoff)&&!confirm('重新交付将让旧链接和原接收记录失效，确认替换？'))throw Error('已保留原交接。')
      const response=await command(api,'/handoffs/batch',{items})
      for(const card of cards)if(!response.results?.find((r:any)=>r.videoId===card.id&&r.ok))failures.push(card.title)
    }else {
      for(const card of cards){
        try{await schedule(api,card,{slot:data.shootAt})}
        catch(e:any){if([401,403].includes(e.status))throw e;failures.push(card.title)}
      }
    }
    if(failures.length)throw Object.assign(Error('已完成 '+(cards.length-failures.length)+' 条，未完成：'+failures.join('、')),{partial:true})
    return '已完成 '+cards.length+' 条'+(data.shareText!==undefined?'原片交接':'拍摄排期')
  })
}

// Legacy callbacks may propose a change. Only named server operations are committed.
export async function saveProduction(p:App,fn:(d:DB)=>void,msg?:string){
  return runProduction(p,async api=>{
    const next=structuredClone(p.db)
    fn(next)
    const delta=next.cards.filter(c=>JSON.stringify(c)!==JSON.stringify(p.db.cards.find(x=>x.id===c.id)))
    if(delta.length!==1)throw Error('请通过对应作品的操作入口提交。')
    const after=delta[0],before=p.db.cards.find(c=>c.id===after.id)
    if(!before){
      const {productionCrew,productionScope}=after as any
      if(!productionCrew?.destinationId||!productionScope)throw Error('请选择本次拍摄、剪辑和出镜账号。')
      const {assignedShooterId,assignedEditorId,assignedReviewerId,destinationId}=productionCrew
      const created=await createProduction(api,productionScope,after,
        {assignedShooterId,assignedEditorId,assignedReviewerId:assignedReviewerId||null,destinationId},'导入稿件',crypto.randomUUID())
      after.id=after.serialNo=created.videoId
      after.rowVersion=created.version
      return
    }
    if(!before||!wb(before))throw Error('作品已变化，请重新打开。')
    if(after.editSlot!==before.editSlot || after.due!==before.due || after.slot!==before.slot)
      return schedule(api,before,{slot:after.slot,editSlot:after.editSlot,due:after.due})
    throw Error('此操作未获支持，未更改作品。')
  },msg)
}
