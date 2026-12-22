import {sha256} from '../contracts/office-identity-v1.mjs'
import {runRows,materialReview,recordedReviews,planFacts} from '../metrics/material-review.mjs'
import {money} from '../metrics/format.mjs'

const compact=s=>s.normalize('NFKC').replace(/\s/gu,'')
// A previously reviewed membership is a complete set, not a fuzzy title search.
// The same plan can have multiple allocations. A changed set requires a new review.
export const identityOf=(range,info,planIds)=>sha256(JSON.stringify([range,compact(info),[...planIds].sort()]))
export function prepareMaterials(report,approved,history=new Map()){
 const {rows,day,through}=report,range=[day,through]
 const plans=new Map()
 for(const row of rows)for(const p of row.plans)plans.set(p.planId,1+(plans.get(p.planId)||0))
 const items=[]
 for(const grant of approved){
   const hit=rows.filter(row=>identityOf(range,row.info,row.plans.map(p=>p.planId))===grant.identity)
   if(hit.length!==1||!hit[0].planCount)continue
   const row=hit[0]
   if(items.some(i=>i.row===row||i.id===grant.id))throw Error('MATERIAL_CONFLICT')
   const rr=runRows(grant.id,row,grant.accountId)
   const mixed=row.plans.some(p=>plans.get(p.planId)>1)
   const records=history.get(grant.id)||[]
   items.push({...grant,row,mixed,plans:rr,records})
 }
 for(const item of items){
   const review=materialReview(item,items)
   const runNotes=recordedReviews(item.plans,item.records)
   const summary=item.row.plans.map(planFacts).map(p=>({
     label:'尾号 '+p.planId.slice(-6)+' · '+(p.start||p.created).slice(5),
     rate:p.rate,cpa:p.cpa,people:p.people,adds:p.adds,spendFen:p.spendFen}))
   item.review={...review,runNotes,runs:summary,mixed:item.mixed,views:item.row.views,
     clickCostFen:item.row.people?Math.round(item.row.spendFen/item.row.people):null}
   item.revision=sha256(JSON.stringify([item.id,report.fingerprint,item.records]))
 }
 return items
}
export function dossierMaterial(base,item,report){
 const {row,review,mixed}=item
 const one=row.plans.length===1?row.plans[0]:null
 const adds=row.plans.reduce((a,p)=>a+p.addTimes,0)
 if(!Number.isSafeInteger(adds))throw Error('MATERIAL_SUM')
 const scope=report.day+' 至 '+report.through+' 创建的计划'
 const notes=row.plans.map((p,i)=>'计划 '+p.planId+' · '+review.planNotes[i].split(' · ').slice(1).join(' · '))
 return {...base,mode:'paid',planId:row.plans.map(p=>p.planId).join('、'),strategy:scope,
   rating:review.headline,syncStatus:'工作台自动复盘 · 海豚素材口径',
   verdict:review.goal+' · '+money(row.spendFen)+' · 浏览 '+row.views+' 次',
   reason:review.why,materialReview:review,
   metrics:{spendFen:row.spendFen,idleSpendFen:row.idleFen<0?null:row.idleFen,
    clickPeople:row.people,clickCount:row.clicks,addPeople:one?.adds??null,addCount:adds,shares:row.shares},
   provenance:{...base.provenance,planNotes:notes,relaunchNotes:review.runNotes,
     selected:scope+'。'+(mixed?'含混投，取平台给出的单素材消耗。':'')+'不与按同步日统计的日报相加。'},
   actions:[{action_id:'confirm-post',role:'media_buyer',action:review.action}],
   evidenceIds:['海豚素材明细','逐计划详情','本机原片抽帧和声画测量','工作台规则分析 · 未调用付费模型']}
}
