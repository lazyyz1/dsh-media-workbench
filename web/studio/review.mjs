import {el,section,row,line,button,muted,badge,fold,field,choice,form,command,can,taskRow,person,
  reviewerField,status,chinaTime,epoch,action,select} from '../ui.mjs'
import {scope} from '../core/lifecycle.mjs'
import {formatPerson} from '../core/people.mjs'
import {icon} from '../components/icon.mjs'
import {timecode,severity} from './timeline.mjs'
import {releaseOptions} from './release.mjs'

const prompts=[
  ['画面','请调整这个镜头的构图。'],['字幕','请核对这里的字幕和口播。'],
  ['节奏','请收紧这里的停顿。'],['声音','请降低这里的背景音。'],['内容','这句话建议说得更具体。']
]

function composer(ctx,cut,player,save,notice) {
  const video=player.video
  const rough=cut.stage==='rough_cut'
  const field=el('textarea',{name:'body','aria-label':'审片意见',maxlength:2000,rows:2,
    placeholder:rough ? '初剪建议不影响交精剪…' : '写下意见，Enter 发送…',required:true})
  const type=select('severity',Object.entries(severity).filter(([key])=>!rough || key!=='must_fix'),'suggestion')
  type.setAttribute('aria-label','批注类型')
  const clock=action('pin-time','',()=>pin(true),'pin-time')
  clock.title='改用当前播放时间'
  clock.setAttribute('aria-label','改用当前播放时间')
  const submit=el('button',{type:'submit',class:'primary'},icon('release',14),'发送')
  let pinned,mark
  const reset=action('remove-mark','取消画面标注',()=>{
    mark=null
    reset.hidden=true
    player.marks.clear()
    update()
  })
  reset.hidden=true
  player.marks?.edit(ctx,(shape,time)=>{
    mark=shape
    pinned=time
    reset.hidden=false
    showTime()
    field.focus()
  })
  const ready=()=>video?.readyState>=1 && Number.isFinite(video.duration)
  function showTime() {
    clock.textContent=pinned!=null ? timecode(pinned) : ready() ? timecode(player.timecode()) : '暂停后写意见'
    clock.setAttribute('aria-pressed',String(pinned!=null))
  }
  function pin(force=false) {
    if (!ready() || !force && pinned!=null) return
    if (force && mark) {
      mark=null
      reset.hidden=true
      player.marks.clear()
    }
    video.pause()
    pinned=player.timecode()
    showTime()
  }
  function update() {
    if (field.value.trim()) pin()
    else if(!mark)pinned=null
    showTime()
    submit.disabled=!field.value.trim()
  }
  for (const name of ['timeupdate','loadedmetadata','emptied']) video?.addEventListener(name,showTime,{signal:ctx.signal})
  field.onfocus=()=>pin()
  field.oninput=update
  const presets=el('div',{class:'presets',role:'group','aria-label':'快捷批注'},...prompts.map(([name,tip])=>{
    const pick=button(name,()=>{
      pin()
      const before=field.value.trim()
      field.value=before && !prompts.some(([,text])=>before===text) ? before+' '+tip : tip
      update()
      field.focus()
      field.setSelectionRange(field.value.length-tip.length,field.value.length)
    })
    pick.title=tip
    return pick
  }))
  const editor=el('form',{class:'note-editor',onsubmit:event=>{
    event.preventDefault()
    if (!ctx.current() || !field.value.trim()) return
    pin()
    if (pinned==null) return ctx.tell('请先载入视频，停在要批注的位置。',true)
    const data={timecodeMs:pinned,severity:type.value,body:field.value.trim(),...mark && {mark}}
    ctx.run(async()=>{
      const result=await save(data)
      if (ctx.current() && result?.stay) {
        mark=null
        reset.hidden=true
        field.value=''
        update()
      }
      return result
    }).finally(()=>{ if (ctx.current()) submit.disabled=!field.value.trim() })
  }},row(el('strong',{},'快捷批注'),notice,type),reset,row(clock,presets),el('div',{class:'note-write'},field,submit))
  field.onkeydown=event=>{
    if (event.key==='Enter' && !event.shiftKey && !event.isComposing && event.keyCode!==229) {
      event.preventDefault()
      if (!submit.disabled) editor.requestSubmit()
    }
  }
  update()
  return editor
}

function decision(ctx,cut,path,player,choices) {
  const actions=el('div',{class:'decision'})
  if (can(cut,'review.seen')) {
    actions.append(cut.seenByMe ? badge('初剪已看 · 剪辑可继续精剪','good') :
      action('rough-seen','标记初剪已看',()=>{
        if(!player.video?.readyState)return player.promptLoad?.()
        ctx.run(()=>ctx.write(path+'/rough-seen',{version:cut.version}))
      }))
  }
  if (can(cut,'review.return')) {
    const reason=field('reason','请告诉剪辑需要怎么改','textarea',{maxlength:300,
      placeholder:'例如，开头先放成果，再交代背景。'})
    const dismiss=button('取消',()=>dialog.close())
    const error=el('span',{class:'return-error',role:'alert'})
    const submit=form(ctx,'确认退回',[reason,muted('本版将保留批注并转为只读，剪辑需另交新版。'),error,dismiss],
      async ({reason})=>{
        try {
          if (!reason.trim()) throw Error('请填写退回原因。')
          return await ctx.write(path+'/request-changes',{version:cut.version,reason:reason.trim()})
        } catch (e) {
          if (ctx.current()) error.textContent=e.message
          throw e
        }
      })
    const dialog=el('dialog',{class:'return-dialog','aria-label':'退回改剪'},
      el('h2',{},'退回改剪 · 精剪 v'+cut.cutNo),el('p',{},ctx.video.topicTitle),submit)
    ctx.cleanup(()=>dialog.close())
    actions.append(action('return-cut','退回改剪',()=>{
      dialog.showModal()
      dialog.querySelector('textarea').focus()
    }),dialog)
  }
  const {holder,approve}=releaseOptions(ctx,cut,path,choices)
  if(approve) actions.append(approve)
  else if (cut.openMustFixCount>0 && can(cut,'review.note')) actions.append(badge(cut.openMustFixCount+' 条必改未处理','bad'))
  if (can(cut,'approval.revoke')) actions.append(command(ctx,'撤销终审并冻结',path+'/revoke-approval',
    {version:cut.version},'POST','撤权将冻结新发布与投流，确认撤销？'))
  return [holder,actions].filter(item=>item?.childElementCount)
}

function noteCard(ctx,item,player,save) {
  const actions=save && item.status==='open' && row(
    button('确认解决',()=>ctx.run(()=>save({status:'resolved'},item.noteId))),
    fold('豁免',form(ctx,'记录豁免',[field('waiverReason','豁免原因')],b=>save({...b,status:'waived'},item.noteId))))
  return el('article',{class:'note','data-note-id':item.noteId,title:'批注人 · '+formatPerson(item.authorPersonId,item.personLabels)},
    row(player.jump?.(ctx,item.timecodeMs,item.mark) ?? muted(timecode(item.timecodeMs)),
      badge(severity[item.severity],item.severity==='must_fix' ? 'bad' : item.severity==='suggestion' ? 'edit' : ''),
      item.status!=='open' && status(item.status),
      item.personLabels?.[item.authorPersonId] && person(item.authorPersonId,item)),
    el('p',{},item.body),
    item.resolvedByPersonId && person(item.resolvedByPersonId,item,'处理人 '),
    item.waiverReason && muted('豁免依据 · '+item.waiverReason),
    actions && (item.severity==='must_fix'?actions:fold('处理意见',actions)))
}

// Only the immutable cut and its current reviewer may keep the existing video element.
export function sameReview(v,cut,fresh) {
  const next=fresh?.cuts?.[0]
  return !!next && fresh.videoId===v.videoId && fresh.version===v.version && fresh.archiveStatus==='active' &&
    next.cutVersionId===cut.cutVersionId && next.version===cut.version &&
    next.status===cut.status && next.rawBindingStatus==='current' && next.designatedReviewerId===cut.designatedReviewerId &&
    next.actingForReview===cut.actingForReview && can(next,'review.note') &&
    can(next,'playback.issue')===can(cut,'playback.issue')
}

export function review(ctx,cut,path,player,refresh) {
  const panel=el('section',{class:'review-panel','aria-label':'批注与终审'})
  const list=el('div',{class:'note-list','aria-label':'本版批注'})
  const notice=el('span',{class:'note-status',role:'status'})
  const footer=el('div',{class:'review-footer'})
  const {video:v}=ctx
  const choices=new Set()
  let active,timer
  ctx.cleanup(()=>clearTimeout(timer))
  const save=async (body,id)=>{
    const receipt=await ctx.write(path+'/review-notes'+(id ? '/'+id : ''),body,id ? 'PATCH' : 'POST')
    if (!ctx.current()) return
    try {
      const fresh=await ctx.api('/workbench/videos/'+v.videoId+'/detail')
      if (!ctx.current()) return
      if (!sameReview(v,cut,fresh) || !fresh.cuts[0].notes.some(item=>item.noteId===receipt.noteId &&
        item.status===receipt.status)) throw Error()
      Object.assign(cut,fresh.cuts[0])
      v.latestCut=fresh.latestCut
      v.reviewAccounts=fresh.reviewAccounts
      refresh()
      player.refresh?.(cut.notes)
      paint(receipt.noteId)
      notice.textContent=id ? '状态已更新' : '批注已发送'
      clearTimeout(timer)
      timer=setTimeout(()=>{notice.textContent=''},2800)
      return ctx.result('',false,true)
    } catch {
      if (!ctx.current()) return
      player.close?.()
      return ctx.result('批注已提交，未能复核本版状态，已重新读取数据。',true)
    }
  }
  function paint(target) {
    active?.dispose()
    active=scope(ctx)
    const approved=cut.approval
    const label={approved:'终审通过',rejected:'已退回改剪',revoked:'已撤销终审'}
    const items=cut.notes.map(item=>noteCard(active,item,player,can(cut,'review.note') && save))
    list.replaceChildren()
    if (approved) list.append(row(badge(label[approved.decision]??'审片记录',
      approved.decision==='approved' ? 'good' : 'warn'),person(approved.reviewerId,approved),
      muted(chinaTime(approved.createdAt))))
    if (cut.returnReason) list.append(el('p',{class:'return-reason'},'退回意见 · '+cut.returnReason))
    if (!items.length) list.append(el('div',{class:'notes-empty'},muted(can(cut,'review.note') ?
      '暂停视频，即可在当前时间点留下意见' : '本版暂无批注')))
    list.append(...items)
    footer.replaceChildren(...decision(active,cut,path,player,choices))
    if (target) items.find(item=>item.dataset.noteId===target)?.scrollIntoView({block:'nearest'})
  }
  panel.append(list)
  if (can(cut,'review.note')) panel.append(composer(ctx,cut,player,save,notice))
  panel.append(footer)
  paint()
  return panel
}

export function delegation(ctx,cut,path) {
  const panel=section('临时代审',!cut.delegations.length && muted('本版暂无有效委派'))
  const delegate = can(cut,'delegation.write')
  for (const d of cut.delegations) panel.append(row(person(d.actingReviewerId,d,'代审 '),person(d.delegatorId,d,'委派人 '),'至 '+chinaTime(d.expiresAt),
    delegate && command(ctx,'撤销委派',path+'/delegations/'+d.delegationId,{},'DELETE')))
  if (delegate) panel.append(fold('委派临时代审',form(ctx,'委派此版',[
    reviewerField(ctx,cut,true),field('expiresAt','有效至（7 天内）','datetime-local')
  ],b=>ctx.write(path+'/delegations',{...b,expiresAt:epoch(b.expiresAt)}))))
  return panel
}
const byline=r=>el('div',{class:'byline'},person(r.actualPublisherId,r,'实际发布人 '),person(r.recordedByPersonId,r,'记录人 '))
export function receipts(ctx,v) {
  return section('账号发布回执',v.publishTasks.length===0 && muted('暂无发布任务'),
    v.publishTasks.map(task=>line(taskRow(ctx,task),
      task.actualPublisherId && byline(task),
      task.revisions.map(r=>el('div',{class:'revision'},'修订 '+r.revisionNo,byline(r),
        row(r.platformPostId,r.platformUrl),muted(r.reason))),
      can(task,'receipt.write') && fold(task.revisionCount ? '追加更正' : '登记发布',form(ctx,'保存新修订',[
        row(person(task.assignedPublisherId,task,'实际发布人 '),muted('记录人 '+(ctx.me.displayName??formatPerson(ctx.me.personId)))),
        task.publishedAt ? muted(chinaTime(task.publishedAt)) : field('publishedAt','实际发布时间','datetime-local'),
        field('platformPostId','平台作品 ID（与链接至少填一项）','text',{required:false}),
        field('platformUrl','平台链接','url',{required:false}),field('reason','登记或更正原因')
      ],b=>{
        const publishedAt=task.publishedAt ?? epoch(b.publishedAt)
        if(publishedAt>Date.now())throw Error('实际发布时间不能晚于现在。请按北京时间填写。')
        if(!b.platformPostId.trim()&&!b.platformUrl.trim())throw Error('请填写作品链接或作品编号，任选一个就行。')
        return ctx.write('/publish-tasks/'+task.taskId+'/receipt',{version:task.version,actualPublisherId:task.assignedPublisherId,
          publishedAt,platformPostId:b.platformPostId.trim() || null,platformUrl:b.platformUrl.trim() || null,reason:b.reason})
      })))))
}
