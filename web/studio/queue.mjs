import {el,muted,row,action,badge,person,can} from '../ui.mjs'
import {classify} from '../core/workflow-stage.mjs'
import {thumbnail} from '../components/thumbnail.mjs'
import {icon} from '../components/icon.mjs'

export const noteCount=cut=>cut?.openMustFixCount ? cut.openMustFixCount+' 条必改' :
  cut?.openNoteCount ? cut.openNoteCount+' 条意见' : ''

export function reviewQueue(videos) {
  return videos.filter(v=>classify(v).key==='review' && can(v,'review.note'))
}

// Keep the same ordering after a decision. When this cut leaves the pending list,
// the next/previous controls still point to the adjacent remaining reviews.
export function neighbors(rows,videoId) {
  const current=rows.findIndex(v=>v.videoId===videoId)
  const pending=reviewQueue(rows)
  const index=pending.findIndex(v=>v.videoId===videoId)
  const previous=rows.slice(0,current).reverse().find(v=>pending.includes(v))
  const next=rows.slice(current+1).find(v=>pending.includes(v))
  return {index,count:pending.length,previous,next}
}
export function reviewSteps(ctx) {
  const {index,count,previous,next}=neighbors(ctx.videos,ctx.video.videoId)
  const group=el('div',{class:'review-steps','aria-label':'连续审片'})
  const position=index<0 ? '待我审 '+count+' 条' : '待我审 '+(index+1)+' / '+count
  function move(target,label,id) {
    const button=action(id,label,()=>{if (target) ctx.select(target.videoId)})
    button.disabled=!target
    if (target) button.title=target.topicTitle
    return button
  }
  group.append(move(previous,'上一条','previous'),muted(position),move(next,'下一条','next'))
  group.hidden=!count
  return group
}

export function queue(ctx,close) {
  const {videos,video,state}=ctx
  const entries=el('div',{class:'entries'})
  const filters=el('div',{class:'queue-filters'})
  const pending=reviewQueue(videos)
  const deliveries=videos.filter(v=>can(v,'cut.upload') && classify(v).key==='edit')
  const others=videos.filter(v=>!pending.includes(v)&&!deliveries.includes(v))
  const groups={review:['待我审',pending],upload:['待交片',deliveries],
    approved:['已终审',videos.filter(v=>classify(v).key==='release')],all:['全部',[...pending,...deliveries,...others]]}
  function filter(key) {
    state.queue=key
    for (const b of filters.children) b.setAttribute('aria-pressed',String(b.dataset.action==='queue-'+key))
    const rows=groups[key][1]
    entries.replaceChildren(...rows.map(v=>{
      const {text,key}=classify(v),c=v.latestCut
      const item=action('choose-video','',()=>{ if (v.videoId!==video.videoId) ctx.select(v.videoId) },'entry')
      item.dataset.videoId=v.videoId
      item.title=v.topicTitle+' · '+v.videoId
      item.dataset.tone=key
      item.setAttribute('aria-pressed',String(v.videoId===video.videoId))
      const mark=el('span',{class:'cut-mark'},c ? c.stage==='fine_cut' ? '精剪' : '初剪' : '待剪',
        c && el('small',{},'V'+c.cutNo))
      const phase=c?.stage==='fine_cut' && key==='review' ? '精剪待审' :
        c?.stage==='rough_cut' && c.sourceBound ? '初剪可看' : deliveries.includes(v) && !c ? '待交片' : text
      item.append(thumbnail(ctx,v,mark),el('div',{},row(badge(phase,key),c && muted('V'+c.cutNo)),
        el('strong',{title:v.topicTitle},v.topicTitle),
        row(person(v.assignedEditorId,v,'剪辑 · '),el('span',{class:'queue-totals muted'},noteCount(c)))))
      return item
    }))
    if (!rows.length) entries.append(el('p',{class:'queue-empty'},'这里暂时没有作品'))
  }
  for (const [id,[text,rows]] of Object.entries(groups)) {
    if (!rows.length && id!=='all') continue
    filters.append(action('queue-'+id,text+' '+rows.length,()=>filter(id)))
  }
  const selected=rows=>rows.some(v=>v.videoId===video.videoId)
  filter(groups[state.queue]?.[1].length && selected(groups[state.queue][1]) ? state.queue :
    selected(pending) ? 'review' : selected(deliveries) ? 'upload' : 'all')
  const collapse=action('collapse','收起',close)
  collapse.setAttribute('aria-label','收起审片队列')
  return el('aside',{class:'queue'},row(el('h2',{},icon('review',19),
    ctx.me.domainRoles.includes('editor')&&!pending.length ? '我的剪辑' : '审片队列'),collapse),filters,entries)
}
