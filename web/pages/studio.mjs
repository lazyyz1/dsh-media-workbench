import {el,row,line,muted,action,form,choice,can,tabs,badge,chooser,stages,crewLine,person,fold} from '../ui.mjs'
import {icon} from '../components/icon.mjs'
import {classify} from '../core/workflow-stage.mjs'
import {manuscripts} from '../components/manuscript.mjs'
import {noteCount,queue,reviewSteps} from '../studio/queue.mjs'
import {stage} from '../studio/stage.mjs'
import {upload,transcript} from '../studio/upload.mjs'
import {bundle} from '../studio/submission.mjs'
import {review,delegation,receipts} from '../studio/review.mjs'
export {transcriptLabel,transcriptPreview} from '../studio/upload.mjs'

function reserve(ctx,v,path,shared=false) {
  const node=form(ctx,'创建新版本',[
    !shared && choice('stage','剪辑阶段',Object.entries(stages)),
    muted(shared ? '先定版次，之后再分别上传视频和字幕。' : '新版本将替代旧版并取消待发任务。')
  ],async b=>{
    if (!confirm('确认使用原片 v'+v.handoff.rawVersion+' 创建新版本？旧版将被替代，待发任务将取消。'))
      throw Error('已保留当前版本。')
    const data=await ctx.write(path+'/cut-reservations',{...b,rawVersion:v.handoff.rawVersion})
    if (ctx.current()) ctx.state.cutId=data.cutVersionId
  })
  node.dataset.action='reserve-version'
  if(shared)node.id='manual-reservation'
  return node
}

function delivery(ctx,v,cut,path,{center,canReserve,uploading,stale}) {
  if (stale&&!canReserve) return line('原片已更新，请先回到作品确认交接。')
  const panel=el('div',{class:'delivery-info'})
  if(center) {
    panel.append(el('h2',{},'交片安排'),
      el('dl',{},el('dt',{},'审片人'),el('dd',{},person(v.assignedReviewerId,v)),
        el('dt',{},'交片时间'),el('dd',{},v.due?.replace('T',' ')??'待安排'),
        el('dt',{},'拍摄'),el('dd',{},person(v.assignedShooterId,v))),
      manuscripts(ctx))
  } else if(canReserve&&(!uploading||!cut.sessions.length)) panel.append(bundle(ctx,v,uploading ? cut : null))
  if(uploading){
    const manual=upload(ctx,v,cut,path)
    panel.append(cut.sessions.length?manual:fold('单独上传视频',manual))
  }
  if(canReserve)panel.append(uploading ? fold('改交其他版本',reserve(ctx,v,path)) :
    fold('先建版本，稍后交片',reserve(ctx,v,path,true)))
  return panel
}

export function initialTab(v,cut) {
  if (can(cut,'review.note') || can(cut,'review.return')) return 'review'
  if (can(cut,'upload.initiate') || can(v,'cut.upload') && !cut) return 'upload'
  if (cut?.status==='approved' && v.publishTasks.some(t=>t.status==='pending' &&
    (can(t,'publish.claim') || can(t,'receipt.write')))) return 'receipts'
  return 'review'
}

export function studio(ctx) {
  const {video:v,state}=ctx
  if (!v) return line('暂无可审作品。')
  const path='/videos/'+v.videoId
  const cut=state.cutId ? v.cuts.find(c=>c.cutVersionId===state.cutId) : v.cuts[0]
  if (state.cutId && !cut) throw Error('该成片版本不可访问或已失效')
  const url=cut && path+'/cuts/'+cut.cutVersionId
  const {text,key}=classify(v)
  const active=cut===v.cuts[0] && key!=='warning' && key!=='archive'
  const stale=cut?.rawBindingStatus==='stale'
  const canReserve=can(v,'cut.upload') && cut===v.cuts[0] && (active || stale)
  const uploading=active && can(cut,'upload.initiate')
  const historical=cut!==v.cuts[0]
  const center=canReserve && (!cut || uploading && !cut.sessions.length)
  state.studioTab??=initialTab(v,cut)
  const desk=el('div',{class:'desk','data-video-id':v.videoId})
  for (const query of ['(max-width:920px)','(min-width:1200px)']) {
    matchMedia(query).addEventListener('change',()=>{
      delete state.queueOpen
      desk.classList.remove('expanded','collapsed')
    },{signal:ctx.signal})
  }
  const toggle=()=>{
    state.queueOpen=getComputedStyle(desk.querySelector('.queue')).display==='none'
    desk.classList.toggle('expanded',state.queueOpen)
    desk.classList.toggle('collapsed',!state.queueOpen)
  }
  if (state.queueOpen!=null) desk.classList.add(state.queueOpen ? 'expanded' : 'collapsed')
  const versions=el('div',{class:'versions'},v.cuts.toReversed().map(item=>{
    const b=action('version',stages[item.stage]+' v'+item.cutNo,()=>{
      if (ctx.current() && item!==cut) {state.cutId=item.cutVersionId;state.studioTab='review';ctx.reload()}
    })
    b.setAttribute('aria-pressed',String(item===cut))
    return b
  }))
  const player=center ? {screen:el('div',{class:'handover'},bundle(ctx,v,cut))} : stage(ctx,v,cut)
  if(center)desk.classList.add('delivering')
  const steps=reviewSteps(ctx)
  const reviewTitle=()=>cut ? '批注 ('+cut.notes.length+')' : '批注'
  function refresh() {
    desk.querySelector('[data-action=review]').replaceChildren(icon('review',15),reviewTitle())
    const counts=desk.querySelector('.entry[aria-pressed=true] .queue-totals')
    if (counts) counts.textContent=noteCount(cut)
  }
  let openTab
  const side=tabs(ctx,'studioTab',{
    ...!center && cut && {review:[reviewTitle(),local=>review(local,cut,url,player,refresh)]},
    ...(canReserve || uploading || stale&&ctx.me.domainRoles.includes('editor')) && {
      upload:[center?'交片':'交新版',local=>delivery(local,v,cut,path,{center,canReserve,uploading,stale})]
    },
    ...(!center || cut) && {transcript:[center?'字幕':'稿件与记录',local=>el('div',{},cut && transcript(local,cut,url),!center&&manuscripts(local))]},
    ...(can(cut,'delegation.write') || cut?.delegations.length) && {delegation:['代审',local=>delegation(local,cut,url)]},
    ...v.publishTasks.length>0 && !historical && {receipts:['发布回执',local=>receipts(local,v)]}
  },show=>{ openTab=show })
  const icons={review:'review',transcript:'draft',upload:'upload',receipts:'release',delegation:'team'}
  for(const node of side.querySelectorAll('.tabs button')) node.prepend(icon(icons[node.dataset.action],15))
  if (can(cut,'review.note') && !stale) {
    const comment=action('mobile-comment','写批注',()=>{
      openTab('review')
      if (!player.video) return ctx.tell('暂无可播放的视频，无法定位批注。',true)
      if (!player.video.readyState) return player.promptLoad()
      const target=side.querySelector('.note-write textarea')
      target?.focus({preventScroll:true})
      target?.scrollIntoView({block:'center'})
    },'primary')
    steps.children[1].after(comment)
    if (cut.stage==='rough_cut') {
      steps.hidden=false
      steps.classList.add('rough-steps')
      steps.replaceChildren(comment)
    }
  }
  const head=el('div',{class:'stage-head'},
    row(action('toggle-queue','☰ 队列',toggle),el('a',{href:'/media'},'← 返回看板'),
      el('h1',{title:v.topicTitle+' · '+v.videoId},v.topicTitle),
      badge(historical ? '历史版' : center ? '待交片' : key==='review' ? '精剪待审' : text,historical ? '' : key)),
    !center&&row(...crewLine(v,cut).children),
    row(versions,canReserve && !uploading && cut && action('new-version',cut.status==='changes_requested' ? '改剪交新版' : '＋ 新建版本',()=>{
      openTab('upload')
      side.querySelector('[name=stage]')?.focus()
    })),stale && cut!==v.cuts[0] && badge('原片已更新，待核对','bad'))
  desk.append(queue(ctx,toggle),el('div',{class:'stage'},
    el('details',{class:'mobile-choice'},el('summary',{},'切换作品'),chooser(ctx)),
    head,player.screen,steps),side)
  ctx.mounted=()=>desk.querySelector('.entry[aria-pressed=true]')?.scrollIntoView({block:'nearest'})
  return desk
}
