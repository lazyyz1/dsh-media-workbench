// Only an explicit, per-cut projection can opt in. Keep decoded frames in the
// visible surface only; never fetch a playback grant for a list thumbnail.
const pools=new WeakMap()
function pool(ctx) {
  let active=0,disposed=false
  const queue=[],visible=new Set(),jobs=new Map()
  const wipe=node=>{
    const canvas=node.querySelector('canvas')
    if(canvas){canvas.width=0;canvas.remove()}
    node.classList.remove('has-image')
    jobs.get(node)?.abort()
    jobs.delete(node)
  }
  async function paint(node,controller){
    const {id,cut,index}=node.frameInfo
    const {signal}=controller
    const data=await ctx.api('/videos/'+id+'/cuts/'+cut+(index==null?'/preview':'/frames/'+index),{signal})
    if(signal.aborted || data.videoId!==id || data.cutVersionId!==cut || data.mime!=='image/jpeg' ||
      typeof data.base64!=='string' || data.base64.length>699052)return
    const bytes=Uint8Array.from(atob(data.base64),ch=>ch.charCodeAt(0))
    if(bytes.length>524288 || bytes[0]!==255 || bytes[1]!==216)return
    const frame=await createImageBitmap(new Blob([bytes],{type:'image/jpeg'}),{resizeWidth:320})
    try{
      if(signal.aborted || document.hidden || !ctx.current() || !node.isConnected || frame.height>1600)return
      const image=document.createElement('canvas')
      image.width=frame.width;image.height=frame.height
      image.setAttribute('aria-hidden','true')
      image.getContext('2d').drawImage(frame,0,0)
      node.append(image);node.classList.add('has-image')
    } finally {frame.close()}
  }
  function drain(){
    while(!disposed && !document.hidden && queue.length && active<3){
      const node=queue.shift()
      if(!node.isConnected || jobs.has(node) || !visible.has(node))continue
      const controller=new AbortController()
      jobs.set(node,controller)
      active++
      paint(node,controller).catch(()=>{}).finally(()=>{active--;drain()})
    }
  }
  const observer=new IntersectionObserver(items=>{
    for(const {target,isIntersecting} of items){
      if(isIntersecting){visible.add(target);queue.push(target)}
      else {visible.delete(target);wipe(target);if(!target.isConnected)observer.unobserve(target)}
    }
    drain()
  })
  const clear=()=>{queue.length=0;for(const node of visible)wipe(node)}
  ctx.cleanup(()=>{disposed=true;observer.disconnect();clear();visible.clear()})
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden)clear()
    else {queue.push(...visible);drain()}
  },{signal:ctx.signal})
  ctx.pageSignal.addEventListener('denied',()=>{disposed=true;clear()},{once:true,signal:ctx.signal})
  return observer
}
export function thumbnail(ctx,v,node,index) {
  const cut=v?.latestCut
  if(!cut?.hasPreview || typeof IntersectionObserver==='undefined')return node
  node.classList.add('frame-slot')
  node.frameInfo={id:v.videoId,cut:cut.cutVersionId,index}
  if(!pools.has(ctx.signal))pools.set(ctx.signal,pool(ctx))
  pools.get(ctx.signal).observe(node)
  return node
}
