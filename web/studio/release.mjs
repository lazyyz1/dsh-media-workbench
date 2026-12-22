import {action,can,el,muted} from '../ui.mjs'
import {checkIdentity} from './submission.mjs'

const display=({platform,accountId})=>(({douyin:'抖音',wechat_channels:'视频号'})[platform]??platform)+' · '+accountId
const matches=(a,b)=>a.accountId===b.accountId && a.platform===b.platform

// Only an exact read-back for this approval can settle an uncertain write.
// A retry keeps its original key, never calls /approve again, and skips existing tasks.
export async function dispatchAccounts(ctx,batch) {
  const {videoId,cutVersionId,approvalId,items}=batch
  for (const target of items) {
    if (!ctx.current()) return
    if (target.done) continue
    await checkIdentity(ctx)
    const v=await ctx.api('/workbench/videos/'+videoId+'/detail')
    const cut=v.latestCut
    if (v.videoId!==videoId || cut?.cutVersionId!==cutVersionId || cut?.approvalId!==approvalId ||
        cut.status!=='approved' || cut.rawBindingStatus!=='current' || !can(v,'publish.create'))
      throw Error('当前版次或发布权限已变化，请刷新核对。')
    if (v.publishTasks.some(t=>matches(t,target) && t.approvalId===approvalId && ['pending','published'].includes(t.status))) {
      target.done=true
      continue
    }
    if (!v.publishAccounts.some(a=>matches(a,target))) {
      target.message='当前账号不可安排'
      continue
    }
    const {accountId,platform,key}=target
    try {
      const reply=await ctx.api('/videos/'+videoId+'/publish-tasks',{method:'POST',body:{accountId,platform,approvalId},key})
      target.done=reply.approvalId===approvalId && matches(reply,target) && !!reply.taskId
      if(!target.done)target.message='回执待核对'
    } catch (e) {
      if ([401,403].includes(e.status) || !ctx.current()) throw e
      target.message=e.status===409 ? '需核对已有任务' : '未确认创建'
    }
  }
  const complete=items.filter(t=>t.done).length
  return ctx.result('终审已通过，发布任务已创建 '+complete+' / '+items.length+
    (complete<items.length ? '。可在审片栏核对并重试。' : '。'),complete<items.length)
}

export function releaseOptions(ctx,cut,path,choices) {
  const v=ctx.video
  const videoId=v.videoId,cutVersionId=cut.cutVersionId
  const batch=ctx.state.studioRelease
  if (v.latestCut?.cutVersionId!==cutVersionId || cut.rawBindingStatus!=='current') return {}
  const approved=cut.status==='approved'
  const canPublish=can(v,'publish.create')
  const accounts=canPublish ? (approved ? v.publishAccounts : v.reviewAccounts)??[] : []
  const holder=el('div',{class:'release-choices'})
  const summary=el('summary')
  const picked=()=>accounts.filter(a=>choices.has(a.accountId))
  const update=()=>{
    const n=picked().length
    summary.textContent=(approved ? '补充发布任务' : '通过后安排发布')+(n ? ' · 已选 '+n+' 个账号' : ' · 可选')
  }
  function makeBatch(approvalId,selected) {
    const value={videoId,cutVersionId,approvalId,items:selected.map(({accountId,platform})=>({
      accountId,platform,key:crypto.randomUUID(),done:false
    }))}
    ctx.state.studioRelease=value
    return run(value)
  }
  async function run(batch) {
    try { return await dispatchAccounts(ctx,batch) }
    catch (e) {
      if(ctx.current())return ctx.result('终审已通过。发布任务尚待核对，请检查账号及授权。',true)
    }
  }
  const current=batch?.videoId===videoId && batch?.cutVersionId===cutVersionId &&
    approved && batch.approvalId===cut.approvalId && canPublish
  if (current) {
    const pending=[]
    for (const item of batch.items) {
      const task=v.publishTasks.find(t=>matches(t,item) && t.approvalId===cut.approvalId)
      const ok=task && ['pending','published'].includes(task.status)
      const available=accounts.some(a=>matches(a,item))
      if (!ok && !available) continue
      item.done=!!ok
      if (!ok) pending.push(item)
      holder.append(el('div',{class:'account-result'},display(item),
        el('span',{class:ok ? 'good' : 'warn'},ok ? '已建任务' : item.message??'待核对')))
    }
    if (pending.length) holder.append(action('retry-publishing','核对并重试未完成账号',()=>ctx.run(()=>run(batch))))
  }
  if (accounts.length && (approved || can(cut,'review.note'))) {
    const options=el('details',{},summary,accounts.map(account=>{
      const input=el('input',{type:'checkbox',name:'publishAccount',value:account.accountId,checked:choices.has(account.accountId),
        onchange:()=>{if(input.checked)choices.add(account.accountId);else choices.delete(account.accountId);update()}})
      return el('label',{class:'check'},input,display(account))
    }),muted('仅为所选账号创建待发布任务，不会自动发到平台。'))
    if (approved) options.append(action('add-release','创建发布任务',()=>{
      const selected=picked()
      if (!selected.length) return ctx.tell('请先选择发布账号。',true)
      if (confirm('为以下账号创建发布任务？\n'+selected.map(display).join('\n')))
        ctx.run(()=>makeBatch(cut.approvalId,selected))
    }))
    holder.append(options)
    update()
  }
  if (!can(cut,'review.approve')) return {holder}
  const approve=action('approve-cut','确认终审',()=>{
    const selected=picked()
    const details=selected.length ? '\n同时创建发布任务，不会直接发布。\n'+selected.map(display).join('\n') :
      '\n本次不创建发布任务，可稍后安排。'
    if (!confirm('确认通过并锁定精剪 v'+cut.cutNo+'？'+details)) return
    ctx.run(async()=>{
      await checkIdentity(ctx)
      const receipt=await ctx.api(path+'/approve',{method:'POST',body:{version:cut.version}})
      if (!selected.length || !ctx.current()) return receipt
      if (!receipt.approvalId || receipt.decision!=='approved')return ctx.result('终审结果需核对，未创建发布任务。',true)
      return makeBatch(receipt.approvalId,selected)
    })
  },'primary')
  return {holder,approve}
}
