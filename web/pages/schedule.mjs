import {el,row,line,muted,section,button,choice,select,form,field,can,command,crew,manuscript,
  modes,taskRow,fold,ip,status,stages} from '../ui.mjs'

const mins = time=>time ? Number(time.slice(0,2))*60+Number(time.slice(3)) : null
const clock = n=>n==null ? '' : [Math.floor(n/60),n%60].map(x=>String(x).padStart(2,'0')).join(':')
const optional = value=>({value,required:false})

function create(ctx) {
  const scopes = ctx.scopes.filter(s=>can(s,'video.create'))
  return fold('＋ 领新片号',form(ctx,'领号建卡',[
    choice('scope','项目 / 业务线 / 账号',scopes.map((s,i)=>[i,[s.projectId,s.businessLine,s.accountId].join(' / ')])),
    choice('destinationId','IP 目录',ip,ctx.state.destination),...crew()
  ],async ({scope,...data})=>{
    const {projectId,businessLine,accountId} = scopes[scope]
    if (!data.assignedReviewerId) delete data.assignedReviewerId
    const result = await ctx.write('/videos',{...data,projectId,businessLine,accountId})
    ctx.state.id = result.videoId
    ctx.state.destination = data.destinationId
    return '已创建 '+result.videoId
  }))
}
const deliver = v=>can(v,'handoff.submit') || can(v,'handoff.repair')
const link = name=>field(name,'网盘分享内容','password',{autocomplete:'off',placeholder:'粘贴分享内容，仅提交一次'})
function batch(ctx,rows) {
  return fold('批量交接',muted('仅填写需交接的作品，每片单独核验。'),
    form(ctx,'逐片提交',rows.slice(0,50).map(v=>field(v.videoId,v.videoId+' · '+v.topicTitle,'password',
      {required:false,autocomplete:'off'})),async (values,target)=>{
      const items = rows.filter(v=>values[v.videoId]).map(v=>({videoId:v.videoId,
        shareText:values[v.videoId],rawVersion:v.handoff?.rawVersion ?? 0}))
      target.reset()
      if (!items.length) throw Error('请至少填写一片。')
      const {results} = await ctx.write('/handoffs/batch',{items})
      return results.map(r=>r.videoId+' '+(r.ok ? '已交接 v'+r.rawVersion : '未交接 · '+r.error)).join('\n')
    }))
}
function panel(ctx,v) {
  const path = '/videos/'+v.videoId
  const {handoff,version} = v
  const plan = [v.scheduledDate,clock(v.editWindowStartMin),clock(v.editWindowEndMin)].filter(Boolean)
  const details = section(v.topicTitle,row(muted(v.videoId),status(v.archiveStatus==='active' ? '在制' : v.archiveStatus)),
    line('拍摄 '+v.assignedShooterId+'　剪辑 '+v.assignedEditorId),
    row('开剪',plan.length ? plan.join(' ') : '未排期'),row('交期',v.due?.replace('T',' ') ?? '未设置'),
    row('交接',status(handoff?.status),handoff && muted('净链已登记 · v'+handoff.rawVersion)),
    v.latestCut && row(stages[v.latestCut.stage]+' v'+v.latestCut.cutNo,status(v.latestCut.status),
      muted(v.latestCut.transcript ? '已绑定文字稿' : '暂无文字稿')))
  if (can(v,'schedule.write')) details.append(fold('调整排期和交期',form(ctx,'保存排期',[
    field('scheduledDate','开剪日期','date',optional(v.scheduledDate)),
    field('start','开剪','time',optional(clock(v.editWindowStartMin))),
    field('end','结束','time',optional(clock(v.editWindowEndMin))),
    field('due','交期','datetime-local',optional(v.due))
  ],b=>ctx.write(path+'/schedule',{version,scheduledDate:b.scheduledDate || null,editWindowStartMin:mins(b.start),
    editWindowEndMin:mins(b.end),due:b.due || null},'PATCH'))))
  if (deliver(v)) details.append(form(ctx,handoff ? '补链并作废旧接收' : '交接原片',[link('shareText')],(b,target)=>{
    target.reset()
    return ctx.write(path+'/handoffs',{rawVersion:handoff?.rawVersion ?? 0,...b})
  }))
  if (can(v,'handoff.accept')) details.append(command(ctx,'接收第 '+handoff.rawVersion+' 版',
    path+'/handoffs/'+handoff.handoffId+'/accept',{rawVersion:handoff.rawVersion}))
  details.append(fold('稿件修订 · '+v.manuscripts.length,
    v.manuscripts.map(m=>row('第 '+m.revisionNo+' 版',m.authorPersonId,m.reviewStatus)),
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
    state.destination=e.target.value
    ctx.reload()
  })
  filter.setAttribute('aria-label','按 IP 筛选')
  const rows = videos.filter(deliver)
  return el('div',{class:'columns'},el('div',{},
    row(filter,muted(videos.length+' 部作品')),can(ctx,'video.create') && create(ctx),rows.length>1 && batch(ctx,rows),
    el('div',{class:'list'},videos.length ? videos.map(v=>{
      const item = button('',()=>ctx.select(v.videoId),'card')
      item.setAttribute('aria-pressed',String(v.videoId===video?.videoId))
      item.append(row(el('strong',{},v.topicTitle),status(v.latestCut?.status ?? v.handoff?.status)),
        row(muted(v.videoId),v.label,muted(v.due?.replace('T',' ') ?? '未定交期')))
      return item
    }) : line('此范围暂无作品。'))),video && panel(ctx,video))
}
