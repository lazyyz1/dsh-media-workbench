import {el,action,muted} from '../ui.mjs'

export function position(ms,duration) {
  if (!Number.isFinite(duration) || duration<=0 || !Number.isSafeInteger(ms) || ms<0 || ms>duration*1000) return null
  return ms/(duration*1000)
}
export function seek(video,ms) {
  if (position(ms,video.duration)!=null) video.currentTime=ms/1000
}
export function groups(notes,duration,width) {
  const result=[]
  for (const note of [...notes].sort((a,b)=>a.timecodeMs-b.timecodeMs)) {
    const fraction=position(note.timecodeMs,duration)
    if (fraction==null) continue
    const last=result.at(-1)
    if (last && (fraction-last.fraction)*width<30) last.notes.push(note)
    else result.push({fraction,notes:[note]})
  }
  return result
}
const pad=n=>String(n).padStart(2,'0')
export function timecode(ms) {
  if (!Number.isFinite(ms)) return '--:--.-'
  return pad(Math.floor(ms/60000))+':'+pad(Math.floor(ms/1000)%60)+'.'+Math.floor(ms%1000/100)
}
export const severity={must_fix:'必改',suggestion:'建议',note:'备注'}
const label=n=>n.timecodeMs+' ms · '+severity[n.severity]+' · '+({open:'待处理',resolved:'已解决',waived:'已豁免'})[n.status]
const svg=name=>document.createElementNS('http://www.w3.org/2000/svg',name)
export function timeline(ctx,video,notes,display=()=>{}) {
  const visit=note=>{
    video.pause()
    seek(video,note.timecodeMs)
    display(note)
  }
  const track=svg('svg'),choices=el('div',{class:'marker-choices'}),info=muted('')
  track.setAttribute('height','36')
  track.setAttribute('width','100%')
  const box=el('div',{class:'timeline','aria-label':'批注时间轴'},track,choices,info)
  function draw() {
    if (!ctx.current()) return
    const width=track.clientWidth-28
    const duration=video.duration
    track.replaceChildren()
    choices.replaceChildren()
    info.textContent=''
    if (!Number.isFinite(duration) || duration<=0 || width<=0) {
      info.textContent='载入后可定位批注'
      return
    }
    const invalid=notes.filter(n=>position(n.timecodeMs,duration)==null)
    if (invalid.length) info.textContent=invalid.length+' 条时间码异常，无法跳转'
    for (const group of groups(notes,duration,width)) {
      const items=group.notes,first=items[0]
      // SVG coordinates keep geometry independent of inline CSS and the CSP.
      const host=svg('foreignObject')
      for (const [k,n] of Object.entries({x:group.fraction*width,y:4,width:28,height:28})) host.setAttribute(k,n)
      const tone=items.some(n=>n.status==='open' && n.severity==='must_fix') ? 'bad' :
        items.every(n=>n.status==='resolved') ? 'good' : items.some(n=>n.status==='open' && n.severity==='suggestion') ? 'edit' : ''
      const marker=action('marker',items.length>1 ? items.length : first.status==='resolved' ? '✓' :
        first.status==='waived' ? '–' : first.severity==='must_fix' ? '!' : '•',()=>{
        visit(first)
        const expanded=marker.getAttribute('aria-expanded')==='true'
        choices.replaceChildren()
        for (const node of track.querySelectorAll('[aria-expanded]')) node.setAttribute('aria-expanded','false')
        if (!expanded && items.length>1) {
          marker.setAttribute('aria-expanded','true')
          for (const item of items) choices.append(action('seek-group',label(item)+' · '+item.body,()=>visit(item)))
        }
      },'marker '+tone)
      marker.title=label(first)+(items.length>1 ? ' · 共 '+items.length+' 条，展开选择' : '')
      marker.setAttribute('aria-label',marker.title)
      if (items.length>1) marker.setAttribute('aria-expanded','false')
      host.append(marker)
      track.append(host)
    }
  }
  const resize=new ResizeObserver(draw)
  resize.observe(track)
  for (const name of ['loadedmetadata','durationchange','emptied']) video.addEventListener(name,draw,{signal:ctx.signal})
  ctx.cleanup(()=>{resize.disconnect();box.replaceChildren()})
  return {box,refresh(currentNotes) {
    notes=currentNotes
    draw()
  }}
}
