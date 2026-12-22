import {ratio} from '../metrics/calculator.mjs'
import {money} from './format.mjs'
import {reasons,changes,goals,verdicts,canPair} from '../plan-runs.mjs'

// Amounts remain integer fen. Keep platform adds separate from CRM leads.
// Calculations and suggestions use only the caller's approved material set.
const percent=(a,b)=>ratio(a,b,100,1)
const price=(a,b)=>ratio(a,b,1,0)
const value=(n,s='')=>n==null?'—':n+s
const short=p=>'尾号 '+p.planId.slice(-6)
export function planFacts(p){
 return {...p,cpc:price(p.spendFen,p.people),cpa:price(p.spendFen,p.adds),
   rate:percent(p.adds,p.people),waste:p.idleFen<0?null:percent(p.idleFen,p.spendFen)}
}
export function runRows(videoId,row,accountId){
 return row.plans.map(p=>{
   const days=p.start&&p.end?1+(Date.parse(p.end.slice(0,10))-Date.parse(p.start.slice(0,10)))/86400000:null
   const f=planFacts(p)
   return {id:p.planId,key:p.planId,planId:p.planId,videoId,platform:'wechat_channels',accountId,
    startedAt:p.start||p.created,start:(p.start||p.created).slice(0,10),end:(p.end||p.start||p.created).slice(0,10),
    days,period:(p.start||p.created).slice(5)+' 至 '+(p.end?.slice(5)||'未结束'),
    spend:p.spendFen,idle:p.idleFen<0?null:p.idleFen,added:p.adds,clicks:p.people,cost:f.cpa,
    waste:p.idleFen<0?null:ratio(p.idleFen,p.spendFen,1000,0),pace:price(p.spendFen,days),adds:ratio(p.adds,days,10,0),
    notice:p.idleFen<0?'平台空耗为负值，未按正常支出处理。':!p.people&&p.end?'本次没有点击，无法比较添加成本。':null}
 })
}
export function recordedReviews(plans,records){
 const notes=[]
 for(const r of records){
   if(r.withdrawn)continue
   const a=plans.find(p=>p.id===r.sourceId),b=plans.find(p=>p.id===r.targetId)
   if(!a||a.ambiguous||r.targetId&&(!b||!canPair(a,b,[])))continue
   const fmt=n=>r.goal==='waste'?value(n==null?null:n/10,'%'):r.goal==='adds'?value(n==null?null:n/10,' 人'):money(n)
   notes.push([short(a)+(b?' → '+short(b):' · 准备重投'),reasons[r.reason]+'，调整'+changes[r.change]+'。'+r.note,
    goals[r.goal]+(b?' '+fmt(a[r.goal])+' → '+fmt(b[r.goal]):''),r.verdict?'投手选择'+verdicts[r.verdict]:''].filter(Boolean).join(' · '))
 }
 return notes
}
export function materialReview(item,items){
 const {row}=item, plans=row.plans.map(planFacts)
 const waste=row.idleFen<0?null:percent(row.idleFen,row.spendFen)
 const bySpend=(a,b)=>b.spendFen-a.spendFen
 const good=plans.filter(p=>p.people>0&&p.adds>0&&p.spendFen>0&&p.adds<=p.people).sort(bySpend)
 const best=good[0]
 const pair=good.flatMap(p=>items.filter(i=>i.id!==item.id&&i.accountId===item.accountId).flatMap(i=>
   i.row.plans.filter(q=>q.planId===p.planId&&q.start===p.start&&p.start&&q.end===p.end&&q.people>0&&q.adds>0&&q.adds<=q.people&&q.spendFen>0)
    .map(q=>({p,peer:planFacts(q),title:i.shortTitle}))))[0]
 const planNotes=plans.map(p=>short(p)+' · '+money(p.spendFen)+' · 点击 '+p.people+' 人，添加 '+p.adds+' 人 · 点后添加 '+value(p.rate,'%')+' · 每人添加成本 '+money(p.cpa))
 const findings=[],limits=[]
 let headline='先查投放条件，再决定要不要换方案',why='当前没有足够的有效点击和添加来比较成本。',action='检查审核、排期、出价与添加入口，保留原计划作参照。',measure='先看有无有效点击，再看点后添加。'
 if(best){
   headline='先看点击之后有多少人愿意添加'
   why=short(best)+'每位点击花 '+money(best.cpc)+'，'+best.people+' 人点击、'+best.adds+' 人添加，每位添加花 '+money(best.cpa)+'。'
   action='保留当前人群和出价，只调整添加后能获得的具体内容。'
   measure='比较点后添加率、每人添加成本，并用销售有效咨询验证。'
 }
 if(waste!=null&&waste>=35&&best){
   headline='先减少空耗，暂缓追加预算'
   why='每 100 元里约有 '+waste+' 元空耗。每位点击花 '+money(best.cpc)+'，点击后 '+best.rate+'% 的人添加。先定位浪费发生在哪里。'
   action='先按时段或人群查看空耗分布。只去掉空耗集中的一组，保留视频、出价和其余设置，再单开一条计划。'
   measure='相同消耗下，空耗占比要低于 '+waste+'%，每人添加成本要低于 '+money(best.cpa)+'，同时检查有效咨询数。'
   limits.push('35% 是本次排查提示线。现有报表没有细分人群或时段，不能据此点名哪一组浪费。')
 }
 if(pair){
   const {p,peer,title}=pair
   const lead=p.rate>peer.rate,lower=p.cpa<peer.cpa
   findings.push('同计划对照｜'+short(p)+' 同时投了本片和《'+title+'》。本片 '+p.people+' 人点击、'+p.adds+' 人添加（'+p.rate+'%），另一条 '+peer.people+' 人点击、'+peer.adds+' 人添加（'+peer.rate+'%）。')
   if(p.rate!==peer.rate&&p.cpa!==peer.cpa){
     headline=lower?'保留这条作为对照，先验证能否稳定复现':'先改点击后的承接，再考虑加价'
     if(lead!==lower)headline=lower?'先保留低成本方案，再提高点后添加率':'优先看点击成本，再检查人群'
     why='同一计划里，本片每位点击 '+money(p.cpc)+'，另一条 '+money(peer.cpc)+'。点后添加率分别是 '+p.rate+'% 和 '+peer.rate+'%，每位添加成本分别为 '+money(p.cpa)+' 和 '+money(peer.cpa)+'。'
     action=lower?'沿用原片和当前人群、出价、时段，独立小范围复跑。先检验脱离混投后能否保持添加效率。':
       lead?'保持视频和引导不变，另建一条只调整人群的计划，观察点击能否变便宜。':
       '先检查添加入口和视频承诺是否一致。保留原计划作对照，另建一条只改变素材组合的计划，观察单片表现。'
     measure='本次基线为每位添加 '+money(p.cpa)+'、点后添加率 '+p.rate+'%。在相近消耗和有效时长下复查，并核对新增有效咨询。'
   }
   limits.push('两条素材在同一计划内的流量分配可能不同。样本量为 '+p.adds+' 和 '+peer.adds+' 人添加，不能把差异直接归因于文案或人群。')
 }
 if(good.length>=2){
   const ordered=[...good].sort((a,b)=>a.created.localeCompare(b.created)),a=ordered.at(-2),b=ordered.at(-1)
   findings.push('同片前后｜'+short(a)+' 到 '+short(b)+'，每位点击 '+money(a.cpc)+' → '+money(b.cpc)+'，点后添加率 '+a.rate+'% → '+b.rate+'%，每位添加 '+money(a.cpa)+' → '+money(b.cpa)+'。'+
    (b.cpc<a.cpc&&b.cpa>a.cpa?'点击更便宜，但添加更贵，优先排查点进来之后为什么没加。':'先排除投放时长和人群变化的影响。'))
   limits.push('按计划创建先后比较，不据此猜测投手当时修改了哪个参数。')
 }
 if(!best&&plans.some(p=>p.people>0&&p.adds===0)){
   headline='有点击却没有添加，先查入口'
   why='点击已发生，添加为零。单个添加成本没有分母，不能写成零元。'
   action='先用正常用户路径检查入口和承接人员是否可用，再测试不同的引导语。'
 }
 for(const p of plans){
   if(p.idleFen<0)limits.push(short(p)+' 的空耗显示为负 '+money(-p.idleFen)+'，不把这笔修正当作节省。')
   if(!p.people&&p.end)limits.push(short(p)+' 消耗 '+money(p.spendFen)+'，未产生点击，保留费用，不参与转化比较。')
 }
 if(best&&!pair)findings.push('转化拆解｜'+best.people+' 人点击、'+best.adds+' 人添加，每位添加花 '+money(best.cpa)+'。')
 const goal=best&&plans.length===1?'平台添加 '+best.adds+' 人 · 每人 '+money(best.cpa):'各计划分别看添加人数'
 return {headline,why,action,measure,findings,limits,planNotes,goal,
   facts:{range:'created',spendFen:row.spendFen,idleFen:row.idleFen>=0?row.idleFen:null,views:row.views,people:row.people,clicks:row.clicks,shares:row.shares,
     plans:plans.map(({people,adds,spendFen,cpc,cpa,rate,created,start,end},i)=>({slot:i+1,people,adds,spendFen,cpc,cpa,rate,created,start,end}))}}
}
