// A run is one platform plan for this video and account. A second day,
// more money or a simultaneous plan is never evidence of a replacement.
export const reasons={slow:'跑不动',waste:'空耗高',no_adds:'花钱没添加',expensive:'添加太贵',scale:'效果好，想加量',test:'试新方案'}
export const changes={audience:'人群',bid:'出价',window:'时段',goal:'投放目标',budget:'预算',mix:'素材组合',other:'其他'}
export const goals={cost:'每人添加成本',waste:'空耗占比',pace:'日均消耗',adds:'日均添加'}
export const verdicts={observe:'再观察',original:'优先原方案',next:'保留新方案'}
export const tips={
  slow:['bid','pace','先查是否过审、是否到投放时段。已开跑但消耗慢，再考虑换出价或放宽人群。'],
  waste:['audience','waste','先查空耗集中在哪些人群或时段。下一次可只换其中一项，保留其余设置。'],
  no_adds:['audience','adds','先检查添加入口和承接是否正常。入口有问题，换计划也解决不了。'],
  expensive:['audience','cost','先看是点击少，还是点了没加。对照相同投放时长下的添加成本。'],
  scale:['budget','adds','先核对有效咨询，再判断是否加量。同时留意每人添加成本。'],
  test:['other','cost','写明原来的设置和新设置。一次少改几项，更容易看懂结果。']
}
export const planKey=r=>JSON.stringify([r.videoId,r.platform,r.accountId,r.planId])
function sum(rows,get){
  let total=0
  for(const r of rows){
    const n=get(r)
    if(!Number.isSafeInteger(n)||n<0||!Number.isSafeInteger(total+n))return null
    total+=n
  }
  return total
}
function rate(num,denom,scale=1){
  if(num==null||!denom||!Number.isSafeInteger(num*scale))return null
  return Math.round(num*scale/denom)
}
export function groupPlans(rows){
  const grouped=new Map()
  for(const r of rows){
    if(!r.planId||!r.videoId||r.windowKind!=='daily'||r.attributionLevel!=='exact_video'||
       r.stagingStatus!=='confirmed'||r.direction!=='debit')continue
    const key=planKey(r)
    if(!grouped.has(key))grouped.set(key,[])
    grouped.get(key).push(r)
  }
  return [...grouped].map(([key,list])=>{
    list.sort((a,b)=>a.windowStart-b.windowStart||a.snapshotId.localeCompare(b.snapshotId))
    const first=list[0],last=list.at(-1)
    const days=new Set(list.map(x=>x.businessDate)).size
    const ambiguous=days!==list.length || list.some((x,i)=>i>0&&list[i-1].windowEnd>x.windowStart)
    const total=fn=>ambiguous?null:sum(list,fn)
    const spend=total(r=>sum([r.cashSpendFen,r.wechatBeansFen],v=>v))
    const idle=total(r=>r.emptySpendFen)
    const added=total(r=>r.platformAddUsers)
    return {key,planId:first.planId,id:first.snapshotId,platform:first.platform,accountId:first.accountId,
      videoId:first.videoId,start:first.businessDate,end:last.businessDate,days,ambiguous,list,
      spend,idle,added,clicks:total(r=>r.clickUsers),cost:rate(spend,added),waste:rate(idle,spend,1000),
      pace:rate(spend,days),adds:rate(added,days,10)}
  }).sort((a,b)=>a.start.localeCompare(b.start)||a.planId.localeCompare(b.planId))
}
export function reasonFor(p){
  if(p.spend>0&&p.added===0)return 'no_adds'
  if(p.spend===0)return 'slow'
  return 'test'
}
export function canPair(source,target,records){
  if(!source||!target||source.ambiguous||target.ambiguous||source.key===target.key||
     source.platform!==target.platform||source.accountId!==target.accountId||
     source.videoId!==target.videoId||target.start<source.start||
     (target.startedAt&&source.startedAt&&target.startedAt<source.startedAt))return false
  const parent=new Map(records.filter(r=>!r.withdrawn&&r.targetId).map(r=>[r.targetId,r.sourceId]))
  if(parent.has(target.id))return false
  const seen=new Set([target.id])
  for(let key=source.id;key;key=parent.get(key)){
    if(seen.has(key))return false
    seen.add(key)
  }
  return true
}
export function compare(source,target,goal){
  const before=source[goal],after=target[goal]
  const delta=before==null||after==null?null:after-before
  return {before,after,delta}
}
