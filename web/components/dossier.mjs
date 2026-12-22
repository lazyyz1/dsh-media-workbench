import {approval} from './archive.mjs'
import {creative} from './creative.mjs'
import {videoLink} from '../core/route.mjs'
import {el,section,row,line,muted,badge,form,field,command,can,fold,crew,manuscript,
  status,button,chinaTime,person,stages} from '../ui.mjs'
import {classify} from '../core/workflow-stage.mjs'
import {money,metrics} from '../core/metrics.mjs'
import {measures} from '../ads/insights.mjs'

export function syncLabel(value) {
  const map = {idle:'未同步',pending:'排队中',queued:'排队中',running:'处理中',processing:'处理中',
    synced:'已同步',VERIFIED:'已同步',succeeded:'已同步',partial:'部分成功',CREATE_UNKNOWN:'结果未知 · 待核对',
    MANUAL_REVIEW:'人工处理',failed:'同步失败',FAILED:'同步失败',cancelled:'已取消',approval_required:'待批准复盘',
    retry:'等候重试',dead_letter:'同步失败，需核查'}
  return map[value] ?? (/^(INTENT_CREATED|TITLE_RESERVED|CREATE_DISPATCHED|REMOTE_CONFIRMED|BOUND|LAYOUT_INITIALIZING|CONTENT_SYNCING)$/.test(value) ?
    '处理中' : value)
}
function sync(ctx,v) {
  const s = v.sync
  const blocked = ['CREATE_UNKNOWN','MANUAL_REVIEW'].includes(s.status)
  const enabled=ctx.me.dossierSyncEnabled===true && v.canViewFunds && can(v,'funds.write')
  const pending=syncLabel(s.status)==='处理中'
  const ready=can(v,'dossier.sync') && enabled && !blocked && !pending
  const c=s.coverage
  const incomplete=c && (c.included<c.reports || c.includedSales<c.sales || c.includedOrganic<c.organic)
  const shown=syncLabel(s.status)==='已同步' && incomplete ? '只同步了部分数据' : syncLabel(s.status)
  const other=c && v.performance.filter(x=>x.windowKind==='daily' && x.attributionLevel==='exact_video' && !(c.snapshotIds??[c.snapshotId]).includes(x.snapshotId))
  const hint=blocked ? '上次写入结果需要核对，请先检查原档。' :
    !enabled ? '此账号暂未开通飞书同步。这里仍可查看工作台记录。' :
    s.status==='approval_required' ? '请负责人先批准本版复盘。同步不会代替费用审批。' :
    incomplete ? '重新同步只处理已批准的数据。要纳入新计划或新反馈，需要另行审批。' :
    '同一片号更新同一份档案，写入并回读后才显示已同步。'
  const final=v.latestCut?.status==='approved' && v.latestCut.rawBindingStatus==='current'
  const refresh=button('更新进度',()=>ctx.reload())
  const area=section('飞书同步',row(badge(!enabled && !blocked ? '未启用' : shown,blocked ? 'bad' :
    enabled && shown==='已同步' ? 'good' : 'warn'),
    ready && final && button('发起同步',()=>ctx.run(async()=>{
      const job=await ctx.write('/videos/'+v.videoId+'/dossier/sync',{version:v.version})
      return job.status==='approval_required'?'请先批准本版复盘，尚未写入飞书。':'同步进度 · '+syncLabel(job.status)
    })),enabled && refresh),muted(hint),
    ready && (final?approval(ctx,v):muted('精剪通过终审后可以选择要归档的数据。')),
    c && line('本次范围 · 只列你有权查看的数据',
      row(el('span',{},'日报 '+c.included+' / '+c.reports+' 份'),el('span',{},'销售反馈 '+c.includedSales+' / '+c.sales+' 条'),c.organic>0 && el('span',{},'自然流 '+c.includedOrganic+' / '+c.organic+' 份')),
      other.length>0 && fold('本档未覆盖的日报 · '+other.length,other.map(x=>line(x.businessDate+' · '+x.accountId+' · 计划 '+x.planId)))),
    s.binding && line('正式档 · 修订 '+s.binding.revision+' · 上次完整版本 '+(s.binding.completeVersion ?? '—')),
    s.conflicts.map(c=>line('内容有冲突 · '+c.anchorId+' · '+c.reason)),
    s.jobs.length>0 && fold('查看同步记录',s.jobs.map(job=>row('作品 v'+job.videoVersion,el('span',{},syncLabel(job.status)),muted(chinaTime(job.createdAt))))))
  area.className='sync-status'
  return area
}

// Changing only the selected tab does not change an existing #video= link.
// Keep normal anchors for cross-page navigation and modified clicks.
function openHere(event,select){
  if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || event.button!==0) return
  event.preventDefault()
  select()
}
export function dossier(ctx,v,{inAds=false}={}){
  const recent=v.manuscripts[0],cut=v.latestCut
  const linked=ctx.videos.filter(x=>x.parentVideoId===v.videoId || x.videoId===v.parentVideoId)
  const facts=section('一视频一档',row(el('strong',{},v.topicTitle),badge(classify(v).text,classify(v).key)),
    muted(v.videoId+' · '+v.label+' · '+v.businessDate),
    line('原稿',row(recent?'第 '+recent.revisionNo+' 版':'未附稿件',recent &&
      muted(({submitted:'已提交',approved:'已通过',returned:'待修改'})[recent.reviewStatus]??'待核对'))),
    line('原片交接',row(person(v.assignedShooterId,v), '→',person(v.assignedEditorId,v),
      v.handoff?status(v.handoff.status):muted('等待交片'))),
    line('成片与审片',cut?v.cuts.map(c=>row(stages[c.stage]+' v'+c.cutNo,status(c.status),
      muted((c.notes?.length??0)+' 条批注 · '+(c.transcript?'已附文字稿':'无文字稿')))):muted('等待剪辑提交')),
    line('发布记录',v.publishTasks.length?v.publishTasks.map(t=>row(t.platform+' · '+t.accountId,status(t.status),
      t.publishedAt && muted(chinaTime(t.publishedAt)))):muted('暂无发布记录')),
    linked.length>0 && line('关联作品',linked.map(x=>row(x.videoId===v.parentVideoId?'原作':'二创',
      el('a',{href:videoLink(x.videoId,'/media'),onclick:event=>openHere(event,()=>ctx.select(x.videoId,'dossier'))},x.topicTitle)))))
  if(v.canViewFunds && v.performance){
    const rows=v.performance.filter(x=>x.windowKind==='daily' && x.attributionLevel==='exact_video')
    const m=metrics(rows.map(x=>({...x,financial:x})),v.sales??[],'0000','9999')
    facts.append(line('本片已确认的日报',measures(['播放',m.values.totalPlays.value],
      ['现金消耗',money(m.values.cashSpendFen.value)],['平台添加',m.values.platformAddUsers.value]),
      muted('合计 '+rows.length+' 条，跨日、跨计划未去重。缺失值保留为空。'),
      ctx.me.navigation.includes('funds') && row(el('a',{href:videoLink(v.videoId,'/media/ads'),
        onclick:inAds && (event=>openHere(event,()=>{
          ctx.state.adsTab='performance'
          ctx.select(v.videoId)
        }))},'打开单片复盘 →'))))
  }
  const next=(can(v,'remake.submit') || v.remakes.length>0) && remake(ctx,v)
  const writing=ctx.state.remixId===v.videoId && next && can(v,'remake.submit')
  if(writing){
    delete ctx.state.remixId
    next.querySelector('details').open=true
  }
  return el('div',{class:'dossier'},writing && next,facts,sync(ctx,v),creative(ctx,v),!writing && next,
    (can(v,'brief.preview') || v.briefs.length>0) && brief(ctx,v))
}

function remake(ctx,v) {
  const {version} = v
  const pane=section('试拍下一版',can(v,'remake.submit') && fold('用这条作品做新稿',form(ctx,'提交二创',[
    field('changedVariable','这次只改哪一点？','text',{placeholder:'例如，开头三秒',maxlength:48}),field('hypothesis','想验证什么？','textarea',{placeholder:'例如，第一句话先讲结果，观众会不会看得更久？',maxlength:1000})
  ],b=>ctx.write('/videos/'+v.videoId+'/remakes',{version,...b}))),
  v.remakes.map(r=>line(row(r.changedVariable,el('span',{},r.status==='submitted' ? '待审批' : r.status==='approved' ? '已批准' : '已建新稿'),
    r.childVideoId),r.hypothesis,
    r.status==='submitted' && can(v,'remake.approve') && command(ctx,'批准二创','/remakes/'+r.remakeId+'/approve',{version}),
    r.status==='approved' && can(v,'remake.spawn') && fold('准备新稿',form(ctx,'新建作品并送审',[...crew(ctx,[v]),manuscript()],async b=>{
      if (!b.assignedReviewerId) delete b.assignedReviewerId
      const child=await ctx.write('/remakes/'+r.remakeId+'/spawn',{version,...b})
      const href=videoLink(child.videoId,'/media')
      if (ctx.current() && href) location.assign(href)
    })))))
  const targets=v.remakes.filter(r=>r.status==='approved' && can(v,'remake.spawn'))
  pane.querySelectorAll('[name=contentMarkdown]').forEach((n,i)=>{n.form.dataset.remake=targets[i].remakeId})
  return pane
}

function brief(ctx,v) {
  const options = {question:'问题开场',contrast:'前后对比',demonstration:'具体步骤',example:'匿名例子',summary:'归纳要点',next_step:'下一步'}
  return section('给写稿工具的参考',muted('原作 '+v.videoId+' · 只导出批准的结构，不带原话和金额。'),
    can(v,'brief.preview') && form(ctx,'生成脱敏预览',
      Object.entries(options).map(([key,text])=>el('label',{class:'check'},el('input',{type:'checkbox',name:key}),text)),
      b=>{
        const skeleton=Object.keys(b)
        if (!skeleton.length) throw Error('请至少选择一项参考结构，再生成脱敏预览。')
        return ctx.write('/videos/'+v.videoId+'/external-briefs/preview',{version:v.version,skeleton})
      }),
    v.briefs.map(b=>line(row('稿件 v'+b.sourceManuscriptRev,b.status==='approved' ? el('span',{},'老板已批准') : status(b.status)),
      muted('校验码 '+b.contentSha256.slice(0,8)),b.preview && line(b.preview.skeleton.map(item=>options[item]??item).join(' → '),row(b.preview.reminders.map(muted))),
      b.stale && badge('原稿已修改，请重新生成参考并审批。','bad'),
      !b.stale && b.preview && b.status==='previewed' && can(v,'brief.approve') &&
        command(ctx,'批准该预览','/external-briefs/'+b.exportId+'/approve',{contentSha256:b.contentSha256}),
      !b.stale && b.status==='approved' && can(v,'brief.export') && button('导出获批参考',()=>ctx.run(async()=>{
        const {payload} = await ctx.write('/external-briefs/'+b.exportId+'/export',{contentSha256:b.contentSha256})
        if (!ctx.current()) return
        if (!payload) throw Error('未取得导出内容，请刷新核对。')
        const url = URL.createObjectURL(new Blob([JSON.stringify(payload,null,2)],{type:'application/json'}))
        el('a',{href:url,download:v.videoId+'-brief.json'}).click()
        setTimeout(()=>URL.revokeObjectURL(url),1000)
      })))))
}

