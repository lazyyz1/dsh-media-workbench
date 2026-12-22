import {errorTip} from '../api-client.mjs'
import {el,row,line,muted,section,button,choice,select,form,field,can,command,crew,manuscript,
  modes,taskRow,fold,ip,status,stages,badge,label} from '../ui.mjs'

const mins = time=>time ? Number(time.slice(0,2))*60+Number(time.slice(3)) : null
const clock = n=>n==null ? '' : [Math.floor(n/60),n%60].map(x=>String(x).padStart(2,'0')).join(':')
const optional = value=>({value,required:false})

function create(ctx) {
  const scopes = ctx.scopes.filter(s=>can(s,'video.create'))
  const scopeSelect = select('scope',scopes.map((s,i)=>[i,[s.projectId,s.businessLine,s.accountId].join(' / ')]))
  return fold('＋ 领新片号',form(ctx,'领号建卡',[
    label('项目 / 业务线 / 账号',scopeSelect),
    choice('destinationId','IP 目录',ip,ctx.state.destination),...crew(ctx,scopes,scopeSelect)
  ],async ({scope,...data})=>{
    const {projectId,businessLine,accountId} = scopes[scope]
    if (!data.assignedReviewerId) delete data.assignedReviewerId
    const result = await ctx.write('/videos',{...data,projectId,businessLine,accountId})
    if (!ctx.current()) return
    ctx.state.id = result.videoId
    ctx.state.destination = data.destinationId
    return '已创建 '+result.videoId
  }))
}
const deliver = v=>can(v,'handoff.submit') || can(v,'handoff.repair')
const link = (name,text='网盘分享内容',required=true)=>field(name,text,'password',{
  required,autocomplete:'off',spellcheck:'false',autocorrect:'off',autocapitalize:'none',
  placeholder:'粘贴一条 https:// 分享内容，提交后清空'
})
const rawVersion = v=>v.handoff?.rawVersion ?? 0
function validateText(text) {
  if (!text.trim() || text.length>8192) throw Error('分享内容须为 1 至 8192 个字符。')
}
function clearInputs(node) {
  for (const input of node.querySelectorAll('input[type=password]')) input.value=''
}

function batch(ctx,rows) {
  const state = ctx.state.batch ??= {page:0,results:[]}
  const box = fold('批量交接',muted('每页最多 50 部，只提交本页填写的作品。换页或提交后清空输入。'))
  box.open=state.results.length>0
  const content = el('div')
  box.append(content)
  box.addEventListener('toggle',()=>{ if (!box.open) clearInputs(box) })
  function render(page) {
    clearInputs(content)
    state.page = page
    const start = page*50,visible=rows.slice(start,start+50)
    const results = el('ol',{class:'batch-results'},state.results.map(r=>
      el('li',{class:r.ok ? 'good' : 'bad'},r.videoId+' · '+r.text)))
    const fields = visible.map(v=>{
      const result = state.results.find(r=>r.videoId===v.videoId)
      return link(v.videoId,v.videoId+' · '+v.topicTitle+' · v'+rawVersion(v)+
        (result ? result.ok ? ' · 已交接' : ' · 请核对' : ''),false)
    })
    const send = form(ctx,'逐片提交',fields,async (values,target)=>{
      const filled = visible.filter(v=>values[v.videoId]?.trim()).map(v=>({videoId:v.videoId,
        shareText:values[v.videoId],rawVersion:rawVersion(v)}))
      clearInputs(target)
      if (!filled.length) throw Error('请至少填写一片。')
      const rejected = new Map()
      const items = filled.filter(({videoId,rawVersion,shareText})=>{
        if (shareText.length>8192 || new TextEncoder().encode(JSON.stringify({rawVersion,shareText})).length>16384) {
          rejected.set(videoId,{videoId,ok:false,error:'BODY_TOO_LARGE'})
          return false
        }
        return true
      })
      let results
      try {
        const data = items.length ? await ctx.write('/handoffs/batch',{items},'POST',state.retryKey ??= crypto.randomUUID()) :
          {results:[]}
        if (!ctx.current()) return
        results=data.results
        if (!Array.isArray(results) || results.length!==items.length ||
            results.some((r,i)=>r.videoId!==items[i].videoId || typeof r.ok!=='boolean' ||
              r.ok && r.rawVersion!==items[i].rawVersion+1))
          throw Object.assign(Error('提交状态未知，请刷新核对版本。'),{status:0})
      } catch (error) {
        if (!ctx.current()) return
        if (![0,503].includes(error.status)) state.retryKey=null
        state.results = filled.map(({videoId})=>({videoId,ok:false,
          text:errorTip(rejected.get(videoId)?.error ?? error.code,error.status)}))
        if (![0,401,403,409,503].includes(error.status)) render(page)
        throw error
      }
      state.retryKey=null
      const outcomes = new Map(results.map(r=>[r.videoId,r]))
      results = filled.map(({videoId})=>rejected.get(videoId) ?? outcomes.get(videoId))
      state.results = results.map(r=>({videoId:r.videoId,ok:r.ok,
        text:r.ok ? '已交接 v'+r.rawVersion : '未交接 · '+errorTip(r.error)}))
      const failed = results.filter(r=>!r.ok).length
      // No write was accepted in a validation-only failure. Preserve the rest of the page.
      const stay = results.every(r=>!r.ok && ['HTTPS_REQUIRED','INVALID_SHARE','INVALID_BODY','BODY_TOO_LARGE'].includes(r.error))
      if (stay) render(page)
      return ctx.result('已交接 '+(results.length-failed)+' 部，未交接 '+failed+' 部。',failed>0,stay)
    })
    send.autocomplete='off'
    content.replaceChildren(row(page>0 && button('上一页',()=>render(page-1)),
      muted('第 '+(page+1)+' / '+Math.ceil(rows.length/50)+' 页'),
      start+50<rows.length && button('下一页',()=>render(page+1))),results,send)
  }
  render(Math.min(state.page,Math.ceil(rows.length/50)-1))
  return box
}

function access(ctx,v,path) {
  const panel = el('div',{class:'delivery'})
  let timer,attempt
  function hide() {
    clearTimeout(timer)
    attempt?.abort()
    panel.replaceChildren()
    reveal.hidden=false
  }
  const reveal = button('领取网盘链接与提取码',async()=>{
    if (!ctx.current() || reveal.hidden || document.hidden) return
    reveal.hidden=true
    attempt = new AbortController()
    const {signal} = attempt
    panel.replaceChildren(muted('正在复验交接权限…'),button('隐藏',hide))
    try {
      const data = await ctx.api(path+'/handoffs/'+v.handoff.handoffId+'/access',
        {method:'POST',body:{rawVersion:v.handoff.rawVersion},signal})
      if (!ctx.current() || signal.aborted || document.hidden) return
      const {shareUrl,passcode} = data
      if (!/^https:\/\/(?:pan\.baidu\.com\/(?:s\/[\w-]+|wap\/init\?surl=[\w-]+)|www\.(?:alipan|aliyundrive)\.com\/s\/[\w-]+)$/.test(shareUrl))
        throw Error('链接无法核验，请联系原拍摄人补交。')
      panel.replaceChildren(muted('外部网盘 · 60 秒后隐藏，点击链接才会打开。'),
        el('a',{href:shareUrl,target:'_blank',rel:'noopener noreferrer',referrerpolicy:'no-referrer'},shareUrl),
        passcode && el('span',{},'提取码 '+passcode),button('隐藏',hide))
      timer=setTimeout(hide,60000)
    } catch (error) {
      if (signal.aborted || !ctx.current()) return
      hide()
      if ([401,403,409].includes(error.status)) await ctx.reload(error.message,true)
      else ctx.report(error)
    }
  },'primary')
  ctx.cleanup(hide)
  document.addEventListener('visibilitychange',()=>{ if (document.hidden) hide() },{signal:ctx.signal})
  return el('div',{},reveal,panel)
}

function revision(ctx,v,path,m) {
  const pre = el('pre',{class:'manuscript',hidden:true})
  let active
  const toggle = button('查看正文',async()=>{
    if (active) {
      active.abort()
      active=null
      pre.textContent=''
      pre.hidden=true
      toggle.textContent='查看正文'
      return
    }
    active=new AbortController()
    const {signal} = active
    toggle.textContent='收起正文'
    try {
      const data=await ctx.api(path+'/manuscripts/'+m.revisionNo,{signal})
      if (!ctx.current() || signal.aborted) return
      if (data.videoId!==v.videoId || data.revisionNo!==m.revisionNo || data.version!==v.version)
        throw Error('稿件版本已变化，请刷新。')
      pre.textContent=data.contentMarkdown
      pre.hidden=false
    } catch (error) {
      if (signal.aborted || !ctx.current()) return
      active=null
      toggle.textContent='查看正文'
      ctx.report(error)
    }
  })
  return line(row(el('span',{},'第 '+m.revisionNo+' 版'),muted(m.authorPersonId),
    badge(m.reviewStatus==='submitted' ? '已提交' : '已替代'),toggle),pre)
}
function panel(ctx,v) {
  const path = '/videos/'+v.videoId
  const {handoff,version} = v
  const plan = [v.scheduledDate,clock(v.editWindowStartMin),clock(v.editWindowEndMin)].filter(Boolean)
  const details = section(v.topicTitle,row(muted(v.videoId),status(v.archiveStatus==='active' ? '在制' : v.archiveStatus)),
    line('拍摄 '+v.assignedShooterId+'　剪辑 '+v.assignedEditorId),
    row(muted('开剪'),el('span',{},plan.length ? plan.join(' ') : '未排期')),
    row(muted('交期'),el('span',{},v.due?.replace('T',' ') ?? '未设置')),
    row(muted('交接'),status(handoff?.status),handoff && muted('净链已登记 · v'+handoff.rawVersion)),
    v.latestCut && row(stages[v.latestCut.stage]+' v'+v.latestCut.cutNo,status(v.latestCut.status),
      muted(v.latestCut.transcript ? '已绑定文字稿' : '暂无文字稿')))
  if (can(v,'schedule.write')) details.append(fold('调整排期和交期',form(ctx,'保存排期',[
    field('scheduledDate','开剪日期','date',optional(v.scheduledDate)),
    field('start','开剪','time',optional(clock(v.editWindowStartMin))),
    field('end','结束','time',optional(clock(v.editWindowEndMin))),
    field('due','交期','datetime-local',optional(v.due))
  ],b=>ctx.write(path+'/schedule',{version,scheduledDate:b.scheduledDate || null,editWindowStartMin:mins(b.start),
    editWindowEndMin:mins(b.end),due:b.due || null},'PATCH'))))
  if (deliver(v)) {
    const single = form(ctx,handoff ? '补链并作废旧接收' : '交接原片',[link('shareText')],async (b,target)=>{
      clearInputs(target)
      validateText(b.shareText)
      if (/http:\/\//i.test(b.shareText)) throw Error(errorTip('HTTPS_REQUIRED'))
      const retry = ctx.state.retry
      const key = retry?.path===path && retry.version===rawVersion(v) ? retry.key : crypto.randomUUID()
      try { return await ctx.write(path+'/handoffs',{rawVersion:rawVersion(v),...b},'POST',key) }
      catch (error) {
        if (ctx.current()) ctx.state.retry = [0,503].includes(error.status) ? {path,key,version:rawVersion(v)} : null
        throw error
      }
    })
    single.autocomplete='off'
    details.append(single)
  }
  if (handoff?.status==='accepted' && v.assignedEditorId===ctx.me.personId && can(v,'handoff.access'))
    details.append(access(ctx,v,path))
  if (can(v,'handoff.accept')) details.append(command(ctx,'接收第 '+handoff.rawVersion+' 版',
    path+'/handoffs/'+handoff.handoffId+'/accept',{rawVersion:handoff.rawVersion}))
  details.append(fold('稿件修订 · '+v.manuscripts.length,
    v.manuscripts.map(m=>revision(ctx,v,path,m)),
    can(v,'manuscript.write') && form(ctx,'提交新版本',[manuscript()],b=>ctx.write(path+'/manuscripts',{version,...b}))))
  details.append(el('h3',{},'账号发布 · '+modes[v.publishPolicyMode]))
  if (can(v,'policy.write')) details.append(fold('调整新任务策略',form(ctx,'更新策略',[
    choice('publishPolicyMode','领发策略',Object.entries(modes),v.publishPolicyMode)
  ],b=>ctx.write(path+'/publish-policy',{version,...b},'PATCH'))))
  for (const task of v.publishTasks) details.append(taskRow(ctx,task))
  if (!v.publishTasks.length) details.append(muted('暂无发布任务'))
  if (v.publishAccounts.length && can(v,'publish.create')) details.append(form(ctx,'新增发布任务',[
    choice('account','平台 / 账号',v.publishAccounts.map((a,i)=>[i,a.platform+' / '+a.accountId]))
  ],b=>{
    const {platform,accountId} = v.publishAccounts[b.account]
    return ctx.write(path+'/publish-tasks',{platform,accountId,approvalId:v.latestCut.approval.approvalId})
  }))
  return details
}

export function schedule(ctx) {
  const {videos,video,state} = ctx
  const filter = select('destination',[['','全部 IP'],...ip],state.destination,e=>{
    if (!ctx.current()) return
    state.batch=null
    state.destination=e.target.value
    ctx.reload()
  })
  filter.setAttribute('aria-label','按 IP 筛选')
  const rows = videos.filter(deliver)
  const layout = el('div',{class:'columns'},el('div',{},
    row(filter,muted(videos.length+' 部作品')),can(ctx,'video.create') && create(ctx),rows.length>1 && batch(ctx,rows),
    el('div',{class:'list'},videos.length ? videos.map(v=>{
      const item = button('',()=>ctx.select(v.videoId),'card')
      item.setAttribute('aria-pressed',String(v.videoId===video?.videoId))
      item.append(row(el('strong',{},v.topicTitle),status(v.latestCut?.status ?? v.handoff?.status)),
        row(muted(v.videoId),v.label,muted(v.due?.replace('T',' ') ?? '未定交期')))
      return item
    }) : line('此范围暂无作品。'))),video && panel(ctx,video))
  ctx.cleanup(()=>clearInputs(layout))
  document.addEventListener('visibilitychange',()=>{ if (document.hidden) clearInputs(layout) },{signal:ctx.signal})
  return layout
}
