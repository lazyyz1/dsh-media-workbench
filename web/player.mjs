export const rates = [0.75,1,1.25,1.5,2]
export function createPlayer(video,api,{videoId,cutVersionId},report=()=>{}) {
  const path = '/videos/'+videoId+'/cuts/'+cutVersionId+'/playback'
  let grant,timer,loading,closed=false,errors=0,restore
  const warn = error=>{ if (!closed) report(error) }
  function renew() {
    if (closed || loading) return loading
    clearTimeout(timer)
    loading = (async()=>{
      const next = await api(path,{method:'POST',body:grant ? {handle:grant.handle} : {}})
      if (closed) return
      if (next.videoId!==videoId || next.cutVersionId!==cutVersionId ||
          grant && grant.proxyAssetId!==next.proxyAssetId || !/^[\w-]+$/.test(next.handle))
        throw Error('成片版本已变化，已停止续签。')
      const state = restore ?? {time:video.currentTime,paused:video.paused,rate:video.playbackRate}
      grant = next
      restore = state
      video.src = '/media/api/v1/playback/'+next.handle
      timer = setTimeout(()=>renew().catch(report),Math.max(1000,next.expiresAt-Date.now()-20000))
    })().catch(error=>{
      if (closed) return
      close()
      throw error
    }).finally(()=>{ loading = null })
    return loading
  }
  function ready() {
    if (closed || !restore) return
    const {time,rate,paused} = restore
    restore = undefined
    video.currentTime = time
    video.playbackRate = rate
    if (paused) video.pause()
    else {
      const active = grant
      video.play().catch(error=>{ if (active===grant) warn(error) })
    }
  }
  function onError() {
    if (closed) return
    if (++errors>2) { close(); return report(Error('回放失败，请刷新并重新选择版本。')) }
    renew().catch(report)
  }
  const playing = ()=>{ errors = 0 }
  video.addEventListener('loadedmetadata',ready)
  video.addEventListener('playing',playing)
  video.addEventListener('error',onError)
  function close() {
    if (closed) return
    closed = true
    clearTimeout(timer)
    video.removeEventListener('error',onError)
    video.removeEventListener('playing',playing)
    video.removeEventListener('loadedmetadata',ready)
    video.pause()
    video.removeAttribute('src')
    video.load()
  }
  return {renew,timecode:()=>Math.round(video.currentTime*1000),close}
}
