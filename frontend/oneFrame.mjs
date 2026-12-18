export async function readOneTab(devices=navigator.mediaDevices,doc=document){
  let stream,video,timeout
  try{
    if(!devices?.getDisplayMedia) throw Error('浏览器不支持选取标签页，请使用截图复盘。')
    stream=await devices.getDisplayMedia({video:{displaySurface:'browser'},audio:false,monitorTypeSurfaces:'exclude',selfBrowserSurface:'exclude',surfaceSwitching:'exclude'})
    const track=stream.getVideoTracks()[0]
    if(track?.getSettings()?.displaySurface!=='browser') throw Error('仅识别单个标签页。已停止共享，请重新选择。')
    video=doc.createElement('video');video.muted=true;video.srcObject=stream
    await Promise.race([video.play(),new Promise((_,reject)=>timeout=setTimeout(()=>reject(Error('页面暂不可读，请改用截图。')),6000))])
    const canvas=doc.createElement('canvas')
    canvas.width=video.videoWidth;canvas.height=video.videoHeight
    if(!canvas.width||!canvas.height)throw Error('没有读到画面，请改用截图。')
    canvas.getContext('2d').drawImage(video,0,0)
    track.stop()
    const blob=await new Promise(res=>canvas.toBlob(res,'image/png'))
    if(!blob)throw Error('没有读到画面，请改用截图。')

    return blob
  }finally{
    clearTimeout(timeout)
    stream?.getTracks().forEach(t=>{if(t.readyState!=='ended')t.stop()})
    if(video)video.srcObject=null
  }
}