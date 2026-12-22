import {el,muted,button} from '../ui.mjs'

// Hints only. Validation and the grant remain server-side.
export const aliLink = value=>/https:\/\/www\.(?:alipan|aliyundrive)\.com\/s\//i.test(value)
export const aliHint='阿里云盘可能不分享 SRT 字幕。请核对分享清单，剪辑交片时将同版字幕和视频一起上传。'

export function access(ctx,v,path) {
  const panel = el('div',{class:'delivery'})
  let timer,checkTimer,attempt
  function hide() {
    clearTimeout(timer)
    clearTimeout(checkTimer)
    attempt?.abort()
    panel.replaceChildren()
    reveal.hidden=false
  }
  // A read-only check is live only while credentials are visible. Never
  // retry the dedicated POST, even if the session or the network fails.
  function monitor(signal) {
    checkTimer=setTimeout(async()=>{
      try {
        const current=await ctx.api('/workbench'+path+'/detail',{signal:AbortSignal.any([signal,AbortSignal.timeout(4000)])})
        if (signal.aborted) return
        if (current.videoId!==v.videoId || current.handoff?.handoffId!==v.handoff.handoffId ||
          current.handoff.rawVersion!==v.handoff.rawVersion || current.handoff.status!=='accepted' ||
          current.assignedEditorId!==ctx.me.personId || !current.allowedActions.includes('handoff.access')) {
          hide()
          ctx.tell('交接或权限已变更，请刷新后核对。',true)
          return
        }
        monitor(signal)
      } catch {
        if (!signal.aborted) {
          hide()
          ctx.tell('无法确认当前交接权限，已隐藏。',true)
        }
      }
    },5000)
  }
  const reveal = button('领取网盘链接与提取码',async()=>{
    if (!ctx.current() || reveal.hidden || document.hidden) return
    reveal.hidden=true
    attempt = new AbortController()
    const {signal} = attempt
    panel.replaceChildren(muted('正在复验交接权限…'),button('隐藏',hide))
    try {
      const data = await ctx.api(path+'/handoffs/'+v.handoff.handoffId+'/access',
        {method:'POST',body:{rawVersion:v.handoff.rawVersion},signal})
      if (!ctx.current() || signal.aborted || document.hidden) return
      const {shareUrl,passcode} = data
      if(/^TEST-[A-Z0-9_-]+$/.test(v.videoId) && shareUrl==='https://example.invalid/'+v.videoId){
        hide()
        ctx.tell('这是本机交接样本，没有真实网盘文件。需要练习交接时，请由原拍摄人另行补交测试链接。')
        return
      }
      if (!/^https:\/\/(?:pan\.baidu\.com\/(?:s\/[\w-]+|wap\/init\?surl=[\w-]+)|www\.(?:alipan|aliyundrive)\.com\/s\/[\w-]+)$/.test(shareUrl))
        throw Error('链接无法核验，请联系原拍摄人补交。')
      panel.replaceChildren(muted('外部网盘 · 60 秒后隐藏，点击链接才会打开。'),
        el('a',{href:shareUrl,target:'_blank',rel:'noopener noreferrer',referrerpolicy:'no-referrer'},shareUrl),
        passcode && el('span',{},'提取码 '+passcode),button('隐藏',hide))
      if(aliLink(shareUrl))panel.append(muted(aliHint))
      timer=setTimeout(hide,60000)
      monitor(signal)
    } catch (error) {
      if (signal.aborted || !ctx.current()) return
      hide()
      if ([401,403,409].includes(error.status)) await ctx.reload(error.message,true)
      else ctx.report(error)
    }
  },'primary')
  reveal.dataset.action='reveal'
  ctx.cleanup(hide)
  ctx.pageSignal.addEventListener('denied',hide,{signal:ctx.signal})
  document.addEventListener('click',event=>{
    if (event.target.closest('a[href^="/media"]')) hide()
  },{capture:true,signal:ctx.signal})
  document.addEventListener('visibilitychange',()=>{ if (document.hidden) hide() },{signal:ctx.signal})
  return el('div',{},reveal,panel)
}
