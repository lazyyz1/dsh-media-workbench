import {
  type Card, type Comment, type DB, type Member, activeCard, date,
  inStock, label, liveNotes, master, mine, receiptsFor, roughPending,
} from './model'
import {difference,official} from './core/metrics'
import {manages,capable} from './permissions'
import {inProgressPublish} from './core/publishing'
import {currentTask} from './productionSchedule'

// Wall-clock fields from the local workbench and ISO fields from the server use the same clock.
export function moment(value?: string): number | undefined {
  if (!value || !/^\d{4}-\d\d-\d\d[T ]\d\d:\d\d/.test(value)) return
  const time = Date.parse(value.replace(' ', 'T'))
  if (Number.isFinite(time)) return Math.floor(time / 60000) * 60000
}
const pad=(v:number)=>String(v).padStart(2,'0')
export function dayOf(time:number){
  const t=new Date(time)
  return t.getFullYear()+'-'+pad(t.getMonth()+1)+'-'+pad(t.getDate())
}
export function clockAt(time?:number){
  if(time==null)return ''
  const t=new Date(time)
  return pad(t.getHours())+':'+pad(t.getMinutes())
}
export function displayTime(t?:number){
  return t==null?'无记录':dayOf(t).slice(5).replace('-','/')+' '+clockAt(t)
}
export function spanText(ms?:number) {
  if(ms==null || !Number.isFinite(ms) || ms<0)return '—'
  const minutes=Math.floor(ms/60000), hours=Math.floor(minutes/60)
  if(!minutes)return '不足 1 分钟'
  if(!hours)return minutes+' 分钟'
  if(hours<24)return hours+' 小时'+(minutes%60?' '+minutes%60+' 分':'')
  return Math.floor(hours/24)+' 天'+(hours%24?' '+hours%24+' 小时':'')
}
export function median(values:(number|undefined)[]){
  const a=values.filter((n):n is number=>n!=null&&Number.isFinite(n)&&n>=0).sort((a,b)=>a-b)
  return a.length?(a[Math.floor((a.length-1)/2)]+a[Math.floor(a.length/2)])/2:undefined
}
export const initialRelease=(c:Card)=>{
  const times=receiptsFor(c).map(r=>moment(r.at)).filter((v):v is number=>v!=null)
  return times.length?Math.min(...times):undefined
}
export const isSample=(c:Card)=>/^film-\d+$|^case-\d+$|^scheduled-shoot$|^incoming-sample$/.test(c.id)||!!c.loop?.example||!!c.exampleOnly
export function reserve(cards:Card[],days=14,at=Date.now()){
  const firstDay=new Date(at)
  firstDay.setHours(0,0,0,0)
  firstDay.setDate(firstDay.getDate()-days+1)
  const byIp=new Map<string,Card[]>()
  for(const c of cards.filter(c=>activeCard(c)&&c.approved)){
    const ip=c.ip.trim()||'未填出镜人'
    if(!byIp.has(ip))byIp.set(ip,[])
    byIp.get(ip)!.push(c)
  }
  return [...byIp].map(([ip,list])=>{
    // A partially published video and an item awaiting platform review are not fresh stock.
    const stock=list.filter(c=>inStock(c)&&!inProgressPublish(c)&&!c.receipts.length)
    const production=list.filter(c=>c.approved&&!master(c))
    const releases=list.filter(c=>{
      const t=initialRelease(c)
      return t!=null&&t>=+firstDay&&t<=at
    })
    const remaining=releases.length?stock.length*days/releases.length:undefined
    return {ip,stock,production,releases,remaining,low:stock.length===0||(remaining!=null&&remaining<3)}
  }).sort((a,b)=>Number(b.low)-Number(a.low)||(a.remaining??Infinity)-(b.remaining??Infinity)||a.ip.localeCompare(b.ip,'zh-CN'))
}

export const phaseLabels=['交稿到交原片','原片等接收','接收到初剪','初剪到最后精剪','最后精剪等审片','定稿到首发']
export const phaseEnds=['交稿','交原片','接收原片','交初剪','交最后精剪','定稿','首次发布']
export function durationReport(c:Card){
  const first=c.scriptVersions.find(s=>s.revision===1)
  const clips=c.clips.filter(v=>!v.withdrawnAt)
  const fine=clips.filter(v=>v.kind==='精剪').at(-1)
  const raw=moment(c.rawProvidedAt)
  const start=moment(first?.at)
  const end=initialRelease(c)
  const rough=moment(clips.find(v=>v.kind==='初剪')?.when)
  const rawOK=raw!=null && (raw<= (rough??end??Infinity)) && (start==null||raw>=start)
  const accepted=moment(c.acceptedAt)
  const approved=moment(master(c)?.reviewedAt)
  const points=[start,rawOK?raw:undefined,rawOK&&accepted!=null&&accepted>=raw&&accepted<=(rough??end??Infinity)?accepted:undefined,
    rough,moment(fine?.when),approved,end]
  const elapsed=(l?:number,r?:number)=> l==null||r==null||r<l?undefined:r-l
  const parts=phaseLabels.map((_,i)=>elapsed(points[i],points[i+1]))
  const invalid=points.some((v,i)=>v!=null&&points.slice(0,i).some(n=>n!=null&&n>v))
  return {c,points,parts:invalid?parts.map(()=>undefined):parts,total:invalid?undefined:elapsed(start,end),invalid,
    returns:clips.filter(v=>v.decision==='需修改').length}
}

export const categories=['画面','字幕','节奏','声音','内容','其他']
const rules:[string,RegExp][]=[
 ['字幕',/字幕|错别字|错字|字号|断句|字太|文字|字距|漏字|标点|拼写/],
 ['声音',/音量|噪音|杂音|配乐|人声|音乐|收音|底噪|声音|听不清|回声|音轨|音效|BGM/i],
 ['节奏',/节奏|太慢|太快|语速|停顿|停半秒|加快|拖沓|时长|留白|快切|缩短|慢一[点些]/],
 ['画面',/画面|曝光|镜头|构图|机位|特写|抖动|晃动|光线|裁剪|色调|挡住|过曝|背景|亮度|清晰度/],
 ['内容',/口播|文案|开头|结尾|观点|案例|话术|逻辑|卖点|标题|说法|引导|重复|信息/]
]
export function inferTag(text:string){return rules.find(([,rx])=>rx.test(text||''))?.[0]||'其他'}
export function notesFor(cards:Card[]){
  return cards.filter(activeCard).flatMap(c=>c.clips.filter(v=>!v.withdrawnAt).flatMap(v=>{
    const notes=liveNotes(v)
    const reason=v.reason?.trim()
    const entries:(Partial<Comment>&{text:string})[]=notes.slice()
    if(reason&&!notes.some(n=>n.text.trim()===reason))entries.push({text:reason,scope:'all',id:'reason'})
    return entries.map(n=>({
      c,v,n,tag:categories.includes(n.category||'')?n.category!:inferTag(n.text),
      automatic:!categories.includes(n.category||''),time:moment(n.created||n.time||v.reviewedAt),
      returned:v.decision==='需修改',open:!n.done&&v.decision==='需修改'&&v.id===c.clips.at(-1)?.id
    }))
  })).sort((a,b)=>(b.time??0)-(a.time??0))
}

export function dailyFacts(db:DB,who:Member,day=date()){
  const events:{id:string;kind:string;c:Card;t:number;note:string}[]=[]
  const push=(c:Card,by:string|undefined,at:string|undefined,kind:string,note:string,id:string)=>{
    const t=moment(at)
    if(by!==who.id||t==null||dayOf(t)!==day)return
    events.push({id:c.id+'/'+id,kind,c,t,note})
  }
  for(const c of db.cards){
    for(const rev of c.scriptVersions)push(c,rev.by,rev.at,'稿件','第 '+rev.revision+' 稿','script-'+rev.revision)
    const rawEvents=c.history.filter(h=>h.actorId&&/已交原片，等待剪辑接收|登记原片，进入剪辑|更正原片链接/.test(h.what))
    if(rawEvents.length)rawEvents.forEach((h,i)=>push(c,h.actorId,h.when,'交原片',h.what.includes('更正')?'更正链接':'原片交接','raw-'+i))
    else if(!/^case-\d+$/.test(c.id)) push(c,c.rawProvidedBy,c.rawProvidedAt,'交原片','原片交接','raw')
    const takes=c.history.filter(h=>h.actorId&&h.what==='原片已接收，开始剪辑')
    if(takes.length)takes.forEach((h,i)=>push(c,h.actorId,h.when,'接收','接收原片','take-'+i))
    else if(!/^case-\d+$/.test(c.id)&&c.acceptedBy&&c.acceptedAt)push(c,c.acceptedBy,c.acceptedAt,'接收','接收原片','take')
    c.history.forEach((h,i)=>{
      if(/稿通过并派给|确认派拍|通过并派给|退回修改|不采用/.test(h.what))push(c,h.actorId,h.when,'审稿',h.what.slice(0,52),'approval-'+i)
      else if(/^(安排拍摄 |同场连拍 \d|调整剪辑排期)/.test(h.what))push(c,h.actorId,h.when,'排期',h.what.slice(0,52),'plan-'+i)
      else if(/^(请拍摄补链接|.*选择(投流跟进|自然流复盘)$)/.test(h.what))push(c,h.actorId,h.when,'跟进',h.what.slice(0,52),'support-'+i)
    })
    for(const v of c.clips){
      if(v.withdrawnAt)continue
      push(c,v.by,v.when,v.kind,v.kind+' V'+v.rev,'clip-'+v.id)
      if(v.decision)push(c,v.reviewedBy,v.reviewedAt,'审片',v.kind+' V'+v.rev+' · '+v.decision,'decision-'+v.id)
      for(const n of liveNotes(v))push(c,n.authorId,n.created||n.time,'批注',v.kind+' V'+v.rev+' · '+(n.category||inferTag(n.text)),'note-'+n.id)
    }
    for(const r of receiptsFor(c))push(c,r.by,r.confirmedAt||r.at,'回填',r.platform+' · '+r.name,'posted-'+(r.id||r.key))
  }
  events.sort((a,b)=>b.t-a.t)
  const kinds=[...new Set(events.map(r=>r.kind))].map(kind=>({kind,n:events.filter(e=>e.kind===kind).length}))
  const tasks=db.cards.filter(c=>mine(db,c,who)&&!(roughPending(c)&&who.id===c.judge)).map(c=>({c,text:!c.approved?label(c):currentTask(c)}))
  const distinct=new Set(events.map(r=>r.c.id)).size
  const lines=[day+' · '+who.name+'工作日报','涉及 '+distinct+' 条作品 · '+events.length+' 项记录',
    ...kinds.map(({kind,n})=>kind+' '+n+' 次'),
    ...events.map(({c,t,note})=>clockAt(t)+'　'+c.title+' · '+note),
    ...(!events.length?['当天没有可核对的工作记录。']:[]),
    ...(day===date()?['当前待办 '+tasks.length+' 项',...tasks.map(({c,text})=>text+' · '+c.title)]:[])]
  return {events,kinds,tasks,distinct,text:lines.join('\n')}
}

// A reference is matched only through an immutable card, release or archive identifier.
export type Origin={key:string;title:string;kind:'母片二创'|'复盘引用'|'历史案例'|'原作品';card?:Card;source?:number;archived?:boolean;lesson?:string}
export type RefRow={cardId:string;from?:number;refs?:{key?:string;source?:number;title?:string}[];example?:boolean}
export function creativeLinks(cards:Card[],hints:RefRow[],sources:Map<number,Origin>){
  const pool=new Map(cards.filter(activeCard).map(c=>[c.id,c]))
  const refs=new Map(hints.map(h=>[h.cardId,h]))
  const result:{from:Origin;to:Card}[]=[]
  for(const c of pool.values()){
    const parent=c.parentId&&pool.get(c.parentId)
    const unique=new Map<string,Origin>()
    if(parent&&parent.id!==c.id)unique.set(parent.id,{key:parent.id,card:parent,title:parent.title,kind:'母片二创'})
    const trace=refs.get(c.id)
    if(trace&&!trace.example){
      for(const ref of [...trace.refs||[],{source:trace.from}]){
        if(!ref.source)continue
        const source=sources.get(ref.source)
        if(!source||source.card?.id===c.id||unique.has(source.key))continue
        unique.set(source.key,{...source,kind:source.archived?'历史案例':'复盘引用',lesson:ref.key})
      }
    }
    for(const from of unique.values())result.push({from,to:c})
  }
  return result
}


// Return only the two counters used by the graph. Never allocate a mixed plan to one video.
export function receiptAd(db:DB,viewer:Member,cardId:string,receiptId:string){
  const actor=db.members.find(x=>x.id===viewer.id)
  if(!actor||!manages(actor)||!capable(actor,'资金查看'))return
  const c=db.cards.find(x=>x.id===cardId&&activeCard(x))
  if(!c||!receiptsFor(c).some(r=>r.id===receiptId))return
  const media=db.media
  const refs=media.creatives.filter(x=>x.cardId===cardId&&x.receiptId===receiptId&&x.clipId===master(c)?.id)
  const candidates=media.plans.filter(plan=>official(plan)&&refs.some(x=>x.planId===plan.id))
  const plans=candidates.filter(p=>!p.isMultiCreative&&media.creatives.filter(x=>x.planId===p.id).length===1)
  if(!plans.length)return
  try {
    const rows=media.snapshots.filter(s=>official(s)&&plans.some(p=>s.accountId===p.accountId&&s.planId===p.id))
    const report=difference(rows)
    if(!report.covered || report.issues.length || plans.some(p=>!report.deltas.some(x=>x.planId===p.id)))return
    return {spend:report.totals.spendFen,adds:report.totals.adds,excluded:candidates.length-plans.length}
  }catch{return}
}

export function compareDayOne(db:DB,from:Card,to:Card){
  const points=(c:Card)=>receiptsFor(c).flatMap(r=>{
    const record=db.media.organic.filter(x=>!!r.id&&x.receiptId===r.id&&x.window==='24h')
    return record.length===1?[{r,data:record[0]}]:[]
  })
  const a=points(from),b=points(to)
  const pairs=a.flatMap(left=>b.filter(right=>left.r.account===right.r.account&&left.r.platform===right.r.platform&&left.data.source===right.data.source).map(right=>({left,right})))
  if(pairs.length!==1 || isSample(from)!==isSample(to))return
  const {left,right}=pairs[0]
  const play=left.data.plays>0?100*(right.data.plays-left.data.plays)/left.data.plays:undefined
  const finish=left.data.finishRate!=null&&right.data.finishRate!=null?right.data.finishRate-left.data.finishRate:undefined
  return {play,finish,platform:right.r.platform}
}
