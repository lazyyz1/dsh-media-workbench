import {el,row,muted,action,select,can} from '../ui.mjs'
import {createPlayer,rates} from '../player.mjs'
import {timeline,timecode,seek,position} from './timeline.mjs'
import {videoLink} from '../core/route.mjs'
import {regions} from './regions.mjs'
import {thumbnail} from '../components/thumbnail.mjs'

export function stage(ctx,v,cut) {
  const screen=el('div',{class:'screen'})
  if (!can(cut,'playback.issue')) {
    const editing=can(cut,'upload.initiate') || !cut && can(v,'cut.upload')
    const title=editing ? '等待上传' : cut ? '暂时不能播放' : '等待成片'
    const message=editing ? '上传成片并完成校验后，可在这里预览。' :
      cut ? '请确认视频已处理完成，且你有权查看这一版。' : '剪辑送审后，可在这里看片和批注。'
    screen.append(el('div',{class:'waiting'},el('strong',{},title),muted(message),
      !cut && !editing && el('a',{href:videoLink(v.videoId,'/media')},'查看交接进度 →')))
    return {screen}
  }
  const video=el('video',{playsinline:true,preload:'metadata','aria-label':'720p 审片视频'})
  const unavailable=()=>{
    player.close()
    screen.replaceChildren(el('div',{class:'waiting'},el('strong',{},'播放已停止'),
      muted('请刷新数据，重新核对当前版本和播放权限。')))
  }
  const failed=error=>{
    if (!ctx.current()) return
    unavailable()
    ctx.report(error)
  }
  const player=createPlayer(video,ctx.api,{videoId:v.videoId,cutVersionId:cut.cutVersionId},failed)
  ctx.cleanup(player.close)
  ctx.signal.addEventListener('denied',unavailable,{once:true,signal:ctx.signal})
  const hint=el('span',{class:'load-hint',role:'status'})
  const poster=el('div',{class:'film-cover'})
  if (cut.cutVersionId===v.latestCut?.cutVersionId)thumbnail(ctx,v,poster)
  let requested=false,desired
  async function open(mark) {
    desired=mark
    if(requested)return
    requested=true
    load.disabled=true
    hint.textContent=''
    load.textContent='正在打开…'
    try { await player.renew() } catch (error) { failed(error) }
  }
  const load=action('load-playback','播放视频',()=>open(),'load-cut')
  load.title='播放审片视频'
  const clock=el('span',{class:'timecode'})
  const step=seconds=>action(seconds<0 ? 'back' : 'forward',seconds<0 ? '退 5 秒' : '进 5 秒',()=>{
    if (position(0,video.duration)!=null) video.currentTime=Math.max(0,Math.min(video.duration,video.currentTime+seconds))
  })
  const back=step(-5),forward=step(5)
  const speed=select('speed',rates.map(n=>[n,n+'×']),1,e=>{ video.playbackRate=parseFloat(e.target.value) })
  speed.setAttribute('aria-label','播放速度')
  const controls=row(back,forward,clock,speed)
  const film=el('div',{class:'preview-film'},video,poster,load,hint)
  const marks=regions(ctx,video)
  const track=timeline(ctx,video,cut.notes,note=>marks.display(note.mark,note.timecodeMs))
  video.addEventListener('loadedmetadata',()=>{
    if(!ctx.current())return
    poster.remove()
    if (!desired) {
      video.play().catch(()=>{if (ctx.current() && video.paused)hint.textContent='点击视频继续播放。'})
    } else if (desired.local.current() && position(desired.ms,video.duration)!=null) {
      video.pause()
      seek(video,desired.ms)
      marks.display(desired.mark,desired.ms)
    } else if(desired.local.current())ctx.tell('这条批注超出了视频时长。',true)
    desired=null
  },{once:true,signal:ctx.signal})
  function update() {
    const ready=position(0,video.duration)!=null
    if (ready) {
      load.hidden=true
      video.controls=true
    }
    controls.hidden=track.box.hidden=!ready
    clock.textContent=timecode(video.currentTime*1000)+' / '+timecode(video.duration*1000)
    back.disabled=forward.disabled=speed.disabled=!ready
  }
  for (const event of ['timeupdate','loadedmetadata','durationchange','emptied'])
    video.addEventListener(event,update,{signal:ctx.signal})
  update()
  screen.append(film,track.box,controls)
  function promptLoad() {
    if (!load.isConnected) return
    hint.textContent=load.disabled ? '视频正在载入，请稍后再写批注。' : '请先载入视频，再点「写批注」。'
    load.focus({preventScroll:true})
    load.scrollIntoView({block:'center'})
  }
  function jump(local,ms,mark) {
    const node=action('seek-note','▶ '+timecode(ms)+(mark ? ' · 标注' : ''),()=>{
      if (!video.readyState) {
        if(!requested)open({local,ms,mark})
        return
      }
      video.pause()
      seek(video,ms)
      marks.display(mark,ms)
      if (mark) film.scrollIntoView({block:'nearest'})
    },'seek')
    const sync=()=>{
      node.disabled=requested && position(ms,video.duration)==null
      node.title=node.disabled ? '时间超出范围' : '跳到 '+timecode(ms)
    }
    node.dataset.timecodeMs=String(ms)
    for (const name of ['loadedmetadata','durationchange','emptied']) video.addEventListener(name,sync,{signal:local.signal})
    sync()
    return node
  }
  return {screen,jump,video,promptLoad,marks,refresh:track.refresh,close:player.close,timecode:player.timecode}
}
