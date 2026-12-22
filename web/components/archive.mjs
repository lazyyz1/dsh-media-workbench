import {el,action,form,muted,field,fold,row,button} from '../ui.mjs'
import {money} from '../core/metrics.mjs'

const names={policy_risk_review:'文案风险检查',video_story_analysis:'成片分析',doubao_asr:'音频转写'}
export function cents(raw){
  if(!/^\d{1,10}(?:\.\d{1,2})?$/.test(raw))throw Error('请用元填写金额，最多保留两位小数。')
  const [a,b='']=raw.split('.')
  return Number(a+b.padEnd(2,'0'))
}
function amount(key,label,minimum){
  return field(key,label,'number',{min:minimum,step:'0.01',placeholder:'元'})
}
function budgetPanel(ctx,v,data){
  const {month,budget,canBudget}=data
  const left=budget?budget.budgetFen-budget.reservedFen-budget.settledFen:null
  if(!canBudget)return muted('月预算由项目负责人管理。')
  const editor=form(ctx,'保存月预算',[amount('budget','本月总额（元）',0),
    muted('调整整个项目的上限，已用金额和已预留金额不会清零。')],async b=>{
    const budgetFen=cents(b.budget)
    if(!confirm('确认将本项目 '+month+' 的总预算设为 '+money(budgetFen)+'？'))return ctx.result('未改动预算',false,true)
    await ctx.write('/projects/'+v.projectId+'/ai-budget',{budgetMonth:month,accountId:v.accountId,businessLine:v.businessLine,
      budgetFen,version:budget?.version??0})
    ctx.state.openApproval=v.videoId
    return '项目月预算已保存。请继续核对本片范围。'
  })
  const panel=fold(budget?'调整月预算':'设置项目月预算',editor)
  panel.open=!budget
  return el('div',{},budget && row(el('strong',{},month+' 可用 '+money(left)),muted('已用 '+money(budget.settledFen)+' · 预留 '+money(budget.reservedFen))),panel)
}
function selectRows(key,label,rows,checked,readOnly){
  const items=rows.map(([id,text,extra])=>{
    const input=el('input',{type:'checkbox',value:id,checked:checked.includes(id),disabled:readOnly})
    return {input,node:el('label',{class:'archive-line'},input,el('span',{},text,muted(extra)))}
  })
  const title=el('strong')
  const values=()=>items.filter(x=>x.input.checked).map(x=>x.input.value)
  const count=()=>{title.textContent=label+'　'+values().length+' / '+items.length}
  for(const x of items)x.input.onchange=count
  const all=button('全选',()=>{for(const x of items)x.input.checked=true;count()})
  const none=button('清空',()=>{for(const x of items)x.input.checked=false;count()})
  count()
  return {key,values,view:el('div',{'data-scope':key},el('div',{class:'archive-toolbar'},title,!readOnly && items.length>0 && row(all,none)),
    items.length?el('div',{class:'archive-selection'},items.map(x=>x.node)):muted('暂无已核对记录'))}
}

function controls(ctx,v,data){
  const {selection,approved,reusable,month}=data
  const lines=v.performance.filter(x=>data.reports.includes(x.snapshotId) && (!x.direction || x.direction==='debit'))
  const groups=[
    selectRows('snapshotIds','投流日报',lines.map(x=>[x.snapshotId,x.businessDate+' · '+x.platform+' · '+x.planId,
      x.accountId+' · 播放 '+(x.totalPlays??'—')+' · 现金 '+money(x.cashSpendFen)]),selection.snapshotIds,approved),
    selectRows('organicReportIds','自然流日报',data.natural.map(x=>[x.reportId,x.businessDate+' · '+x.platform,
      x.accountId+' · 自然播放 '+x.organicPlays]),selection.organicReportIds,approved),
    selectRows('salesSummaryIds','销售反馈',data.sales.map(x=>[x.summaryId,x.businessDate+' · '+x.trackingCode,
      x.accountId+' · 去重新增 '+(x.netNewLeads??'—')]),selection.salesSummaryIds,approved)]
  const tasks=['policy_risk_review','video_story_analysis']
  if(!v.latestCut.transcript)tasks.push('doubao_asr')
  const columns=el('div',{},groups.map(g=>g.view))
  if(approved)return el('div',{},muted(data.stale?'规则已经更新。请撤回未执行的审批，重新核对。':'已批准这组数据。请发起同步，完成后可以再补数据。'),columns,
    data.cancelId && button('撤回未执行的审批',()=>ctx.run(async()=>{
      if(!confirm('撤回本次审批？已经结算的分析和历史档案不会删除。'))return ctx.result('已保留审批',false,true)
      await ctx.write('/videos/'+v.videoId+'/archive-cancel',{version:v.version,workerJobId:data.cancelId})
      return '已撤回本次审批。'
    })))
  if(data.needsReview)return muted('这条作品还有尚未核清的分析费用，已暂停新的审批。请先核对上一笔账单。')
  const panel=el('div',{},!data.active && el('p',{class:'scope-alert'},'禁用词规则尚未生效，请先在规则中心刷新。'),
    reusable?muted('本次复用已结算的同版分析，不再调用模型。'):budgetPanel(ctx,v,data))
  const submit=form(ctx,reusable?'批准补充数据':'确认本次审批',[
    columns,muted('只写入勾选的数据。计划跨日和跨账号不去重，自然流单列，多份销售汇总不直接相加。'),
    !reusable && el('h3',{},'费用确认 · 元'),
    !reusable && tasks.map(k=>el('div',{class:'archive-money'},el('strong',{},names[k]),
      amount(k+'Estimate','预计费用',0.01),amount(k+'Limit','最高允许',0.01)))
  ],async b=>{
    const scope=Object.fromEntries(groups.map(g=>[g.key,g.values()]))
    if(groups.some(g=>g.values().length>100))throw Error('每一类最多选 100 条。')
    const charges=reusable?[]:tasks.map(task=>({task,estimatedFen:cents(b[task+'Estimate']),approvedLimitFen:cents(b[task+'Limit'])}))
    if(charges.some(c=>c.estimatedFen>c.approvedLimitFen))throw Error('最高允许金额不能低于预计费用。')
    const cap=charges.reduce((n,i)=>n+i.approvedLimitFen,0)
    const text=groups.map(g=>g.view.querySelector('strong').textContent).join('，')
    if(!confirm('确认批准《'+v.topicTitle+'》精剪 v'+v.latestCut.cutNo+'？\n'+text+'\n'+
      (reusable?'复用已结算分析，无新增模型费。':'发起同步时，模型费用上限合计 '+money(cap)+'。')))
      return ctx.result('未批准，数据未变更。',false,true)
    await ctx.write('/videos/'+v.videoId+'/cuts/'+v.latestCut.cutVersionId+'/archive-approvals',{
      videoVersion:v.version,cutVersion:v.latestCut.version,budgetMonth:month,tasks:charges,...scope})
    ctx.state.openApproval=v.videoId
    return '已记录本版审批。请点击“发起同步”执行。'
  })
  if(!data.active || (!reusable&&!data.budget))submit.querySelector('button[type=submit]').disabled=true
  panel.append(submit)
  return panel
}
export function approval(ctx,v){
  const body=el('div',{class:'archive-entry'})
  const box=fold('选择归档数据与审批',body)
  let seq=0
  box.ontoggle=async()=>{
    const turn=++seq
    if(!box.open){body.replaceChildren();return}
    body.textContent='正在核对可用数据…'
    try{
      const d=await ctx.api('/videos/'+v.videoId+'/archive-options')
      if(!ctx.current()||seq!==turn)return
      if(d.videoId!==v.videoId||d.version!==v.version)throw Error('作品已更新，请刷新。')
      body.replaceChildren(controls(ctx,v,d))
    }catch(e){if(ctx.current()&&seq===turn)body.textContent=e.message}
  }
  if(ctx.state.openApproval===v.videoId){delete ctx.state.openApproval;box.open=true}
  ctx.cleanup(()=>{seq++;body.replaceChildren()})
  return box
}
