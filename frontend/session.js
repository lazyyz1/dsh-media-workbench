import {createClient} from './lib/api-client.mjs'
export const api=createClient()
let state
export const current=()=>state
export const post=(path,body)=>api(path,{method:'POST',body})
export const dayCN=()=>new Date(Date.now()+28800000).toISOString().slice(0,10)
const cutPath=(v,id)=>'/videos/'+v+'/cuts/'+id
export async function frame(video,cut,index){
  const result=await api(cutPath(video,cut)+(index==null?'/preview':'/frames/'+index))
  if(result.videoId===video&&result.cutVersionId===cut&&result.mime==='image/jpeg'&&
    /^\/9j\/[A-Za-z0-9+\/=]+$/.test(result.base64)&&result.base64.length<=699052)return 'data:image/jpeg;base64,'+result.base64
}
function prepare(c){
  for(const v of c.clips)v.videoId=c.id
  return c
}
const lookup=s=>'/projects/'+s.projectId+'/lines/'+s.businessLine+'/accounts/'+s.accountId+'/haitun-observations'
async function reports(snapshot){
  if(!snapshot.me.canViewFunds)return {snapshots:[],sources:[]}
  const res=await api('/imports/ad-candidates')
  const sources=await Promise.all(snapshot.scopes.filter(s=>s.platform==='wechat_channels').map(async scope=>{
    const {projectId,businessLine,accountId}=scope
    const key={projectId,businessLine,accountId}
    try{return {key,...await api(lookup(key))}}catch(e){if(e.status===401)throw e;return {key,enabled:false,observations:[],error:e.message}}
  }))
  return {...res,sources}
}
let seq=0
export async function refresh(){
  const ticket=++seq
  let next
  try{
    next=await api('/workbench/original')
  }catch(e){
    if(e.status===403){
      const me=await api('/me').catch(()=>null)
      if(me?.onboardingPending){
        const pending={onboardingPending:true,me,db:{cards:[],members:[],accounts:[]}}
        if(ticket!==seq)return state
        state=pending
        return pending
      }
    }
    throw e
  }
  next.reports=await reports(next)
  next.db.cards.forEach(prepare)
  if(ticket!==seq)return state
  state=next
  return next
}
export async function enrich(next,paint){
  let i=0
  const work=next.db.cards.filter(c=>c.workbench.latestCut?.hasPreview)
  async function run(){
    while(next===state&&i<work.length){
      const c=work[i++],cut=c.workbench.latestCut
      try{
        const img=await frame(c.id,cut.cutVersionId)
        if(img&&next===state){
          const card=next.db.cards.find(x=>x.id===c.id)
          if(card.workbench.latestCut?.cutVersionId===cut.cutVersionId){card.thumb=img;paint({...next})}
        }
      }catch{/* A denied preview must not trigger a playback request. */}
    }
  }
  await Promise.all([run(),run(),run()])
}
export async function detail(id){
  const s=state
  if(!s.db.cards.some(c=>c.id===id))throw Error('没有找到有权查看的作品。')
  const result=await api('/workbench/original/'+id)
  if(state!==s)return state
  if(result.viewer.id!==s.viewer.id||['personId','tenantId','employmentEpoch','grantVersion','authzVersion'].some(k=>s.me[k]!==result.me[k]))throw Error('身份已变化，请刷新。')
  const c=prepare(result.db.cards[0])
  if(c.id!==id)throw Error('作品已变化，请刷新。')
  const prev=s.db.cards.find(x=>x.id===id)
  if(c.workbench.latestCut?.cutVersionId===prev.workbench.latestCut?.cutVersionId)c.thumb=prev.thumb
  c.loaded=true
  s.db={...s.db,cards:s.db.cards.map(x=>x.id===id?c:x)}
  return s
}
