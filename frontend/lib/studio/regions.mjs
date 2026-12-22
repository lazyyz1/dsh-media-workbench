import {action,el} from '../ui.mjs'

// Use the decoded image area. Black bars must not become part of a mark when the screen rotates.
export function frameBox(width,height,videoWidth,videoHeight) {
  if (![width,height,videoWidth,videoHeight].every(value=>Number.isFinite(value)&&value>0)) return
  const scale=Math.min(width/videoWidth,height/videoHeight)
  const w=videoWidth*scale,h=videoHeight*scale
  return {left:(width-w)/2,top:(height-h)/2,w,h}
}
const unit=10000
const clip=n=>Math.min(unit,Math.max(0,Math.round(n)))
export function framePoint(frame,x,y,drag=false) {
  if (!frame || !Number.isFinite(x) || !Number.isFinite(y)) return
  x=(x-frame.left)*unit/frame.w
  y=(y-frame.top)*unit/frame.h
  if (!drag && (x<0 || y<0 || x>unit || y>unit)) return
  return {x:clip(x),y:clip(y)}
}
export function region(from,to) {
  const w=Math.abs(from.x-to.x),h=Math.abs(from.y-to.y)
  if (w<60 || h<60) return {...from,w:0,h:0}
  return {x:Math.min(from.x,to.x),y:Math.min(from.y,to.y),w,h}
}
function svg(tag,attrs={}) {
  const node=document.createElementNS('http://www.w3.org/2000/svg',tag)
  for (const [k,v] of Object.entries(attrs)) node.setAttribute(k,v)
  return node
}

export function regions(ctx,video) {
  const frame=video.parentElement
  const layer=svg('svg',{class:'mark-layer','aria-hidden':true,width:'100%',height:'100%'})
  frame.append(layer)
  let shape,at,editing=false,first,done,pointer
  const box=()=>frameBox(video.clientWidth,video.clientHeight,video.videoWidth,video.videoHeight)
  function draw() {
    layer.replaceChildren()
    const rect=box()
    if (!rect || !shape) return
    const x=rect.left+rect.w*shape.x/unit,y=rect.top+rect.h*shape.y/unit
    const mark=shape.w ? svg('rect',{x,y,width:shape.w*rect.w/unit,height:shape.h*rect.h/unit,rx:3}) :
      svg('circle',{cx:x,cy:y,r:10})
    layer.append(mark)
  }
  function display(mark,time) {
    shape=mark
    at=time
    draw()
  }
  function stop() {
    if (!editing) return
    editing=false
    if (pointer!=null && layer.hasPointerCapture(pointer))layer.releasePointerCapture(pointer)
    layer.classList.remove('selecting')
    video.controls=true
    first=pointer=null
    done=null
  }
  function clear() {
    stop()
    display(null)
  }
  const observer=new ResizeObserver(draw)
  observer.observe(frame)
  ctx.cleanup(()=>{clear();observer.disconnect()})
  ctx.signal.addEventListener('denied',clear,{once:true,signal:ctx.signal})
  for (const event of ['play','emptied']) video.addEventListener(event,clear,{signal:ctx.signal})
  video.addEventListener('seeking',()=>{
    if (editing || Math.abs(video.currentTime*1000-at)>70) clear()
  },{signal:ctx.signal})
  function coordinate(event,drag=false) {
    const rect=video.getBoundingClientRect()
    return framePoint(box(),event.clientX-rect.left,event.clientY-rect.top,drag)
  }
  layer.addEventListener('pointerdown',event=>{
    if (!editing || pointer!=null || event.button!==0) return
    first=coordinate(event)
    if (!first) return
    layer.setPointerCapture(event.pointerId)
    pointer=event.pointerId
    display(region(first,first),Math.round(video.currentTime*1000))
  })
  layer.addEventListener('pointermove',event=>{
    if (!first || pointer!==event.pointerId) return
    const last=coordinate(event,true)
    if (last)display(region(first,last),at)
  })
  layer.addEventListener('pointercancel',clear)
  layer.addEventListener('pointerup',event=>{
    if (!first || pointer!==event.pointerId || !editing) return
    const last=coordinate(event,true)
    if (!last) return clear()
    const mark=region(first,last)
    const apply=done
    stop()
    display(mark,at)
    apply(mark,at)
  })
  function edit(local,receive) {
    const tools=el('div',{class:'mark-tools'})
    const cancel=action('cancel-mark','取消',()=>finish())
    const start=action('mark','标注画面',()=>{
      if (!local.current() || !video.readyState || !box()) return
      video.pause()
      clear()
      editing=true
      video.controls=false
      layer.classList.add('selecting')
      tools.classList.add('busy')
      hint.hidden=false
      done=(mark,time)=>{
        finish(false)
        receive(mark,time)
      }
    })
    const hint=el('span',{class:'mark-guide'},'点一下或拖动框选',cancel)
    function finish(reset=true) {
      if(reset)clear()
      hint.hidden=true
      tools.classList.remove('busy')
    }
    function update() { tools.hidden=video.readyState<1 }
    document.addEventListener('keydown',event=>{
      if(event.key==='Escape' && editing)finish()
    },{signal:local.signal})
    for(const event of ['loadedmetadata','emptied','play','pointercancel']) video.addEventListener(event,()=>{
      finish();update()
    },{signal:local.signal})
    layer.addEventListener('pointercancel',()=>finish(),{signal:local.signal})
    local.cleanup(()=>{clear();tools.remove()})
    tools.append(start,hint)
    hint.hidden=true
    frame.append(tools)
    update()
  }
  return {display,edit,clear}
}
