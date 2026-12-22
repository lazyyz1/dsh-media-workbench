import {parseTranscriptText} from '../shared/transcript.mjs'
import {createUploader} from '../uploader.mjs'
import {el,section,row,button,muted,field,choice,form,can,reviewerField} from '../ui.mjs'

export function transcriptPreview(format,content) {
  const parsed = parseTranscriptText(format,content)
  return parsed.segments.length+' 段 · '+(parsed.durationMs==null ? '无时间轴' : parsed.durationMs+' 毫秒')+
    ' · '+parsed.contentText.slice(0,80)
}
export const transcriptLabel = t=>t?.asrSkipped ? '已绑定剪辑上传稿 · 已跳过云端 ASR（¥0 转写费）' :
  t ? '已绑定转录稿' : '暂无文字稿'
export function transcript(ctx,cut,path) {
  const t = cut.transcript
  const box = section('随片字幕',row(t ? t.format.toUpperCase()+' · '+t.segmentCount+' 段' : '还没有上传字幕。'))
  if (!can(cut,'transcript.upload')) return box
  const preview = el('output',{'aria-live':'polite'})
  const file = field('file','从文件读取','file',{required:false,accept:'.srt,.vtt,.txt'})
  const formNode = form(ctx,'保存这版字幕',[file,
    choice('format','格式',[['txt','TXT'],['srt','SRT'],['vtt','VTT']]),
    field('content','或直接粘贴','textarea'),preview,muted('支持 .srt / .vtt / .txt（UTF-8，正文上限 1 MiB / 请求上限 2 MiB）。')
  ],async ({format,content})=>{
    try { transcriptPreview(format,content) } catch { throw Error('请检查文字稿及时间轴。') }
    const data = await ctx.write(path+'/transcript',{format,content,version:cut.version})
    return data.asrSkipped ? '已采用上传的字幕，无需另行转写。' : '已保存这版字幕。'
  })
  const {content,format} = formNode.elements
  function show() {
    try { preview.textContent = transcriptPreview(format.value,content.value) }
    catch { preview.textContent = '无法解析，请核对格式和时间轴。' }
  }
  let sequence=0
  content.oninput = format.onchange = ()=>{ sequence++; show() }
  formNode.elements.file.onchange = async event=>{
    const index=++sequence
    const input = event.target.files[0]
    if (!input) return
    content.value = ''
    try {
      if (input.size>1048576) throw Error()
      const ext = input.name.includes('.') ? input.name.split('.').at(-1).toLowerCase() : ''
      if (!['txt','srt','vtt'].includes(ext)) throw Error()
      format.value = ext
      const bytes = await input.arrayBuffer()
      if (!ctx.current() || index!==sequence) return
      content.value = new TextDecoder('utf-8',{fatal:true}).decode(bytes)
      show()
    } catch { if (ctx.current() && index===sequence) preview.textContent = '请使用不超过 1 MiB 的 UTF-8 格式 .srt / .vtt / .txt 文件。' }
  }
  box.append(formNode)
  return box
}

export function upload(ctx,v,cut,path) {
  const bar = el('progress',{max:1,value:0})
  const info = el('output',{},'请选择从剪映导出的视频。断点续传时，请重新选择同一文件。')
  const cancel = button('取消上传',async()=>{
    try { await uploader.cancel(); ctx.tell('已停止上传，请刷新核对上传记录。') } catch (error) {ctx.report(error)}
  },'cancel')
  cancel.hidden = true
  const uploader = createUploader(ctx.api,{progress:s=>{
    if (!ctx.current()) return
    cancel.hidden = s.status!=='uploading'
    if (s.total) bar.value = s.loaded/s.total
    info.textContent = s.total ? '已上传 '+Math.round(bar.value*100)+'%' :
      s.status==='completing' ? '正在合并视频…' : '视频校验 · '+
        ({succeeded:'已完成',failed:'失败',running:'处理中'}[s.jobStatus] ?? '排队中')
  }})
  ctx.cleanup(uploader.close)
  const size=s=>(s.expectedSizeBytes/1048576).toFixed(2)+' MB'
  const options = cut.sessions.map((s,i)=>[s.sessionId,(s.status==='completed' ? '检查视频' : '续传')+
    ' · 第 '+(i+1)+' 份 · '+size(s)])
  const session = choice('session','上传记录',[['new','新建上传'],...options],options[0]?.[0] ?? 'new')
  const fields = form(ctx,'上传或查询',[session,field('source','导出的视频','file',{accept:'video/*',required:false}),
    bar,info],async ({source,session})=>{
    const resume = cut.sessions.find(s=>s.sessionId===session)
    if (!source.size && !['completed','completing'].includes(resume?.status)) throw Error('请选择要上传的视频。')
    try {
      await uploader.upload(source,{videoId:v.videoId,videoVersion:v.version,cutVersionId:cut.cutVersionId,
        cutVersion:cut.version},resume?.sessionId)
      return '视频已上传，请确认交片。'
    } catch (error) {
      if (error.name==='AbortError') return '已停止本次传输，已刷新上传记录。'
      throw error
    } finally { if (ctx.current()) cancel.hidden = true }
  })
  const ready = cut.sessions.filter(s=>s.status==='completed')
  const pending = cut.sessions.filter(s=>['initiated','uploading'].includes(s.status))
  return section('上传视频',fields,cancel,pending.map(s=>row(muted('未完成 · '+size(s)),
    button('放弃续传',()=>ctx.run(async()=>{
      const url = '/uploads/sessions/'+s.sessionId
      const current = await ctx.api(url)
      if (!confirm('确认停止续传并放弃已上传的部分？')) throw Error('已保留上传记录。')
      return ctx.write(url+'/abort',{sessionVersion:current.sessionVersion})
    })))),ready.length>0 && form(ctx,cut.stage==='fine_cut' ? '确认送审' : '确认交初剪',[
    choice('session','待送审视频',ready.map((s,i)=>[s.sessionId,'第 '+(i+1)+' 份 · '+size(s)])),
    cut.stage==='fine_cut' && reviewerField(ctx,cut)
  ],async ({session,...b})=>{
    const verified = await ctx.api('/uploads/sessions/'+session)
    if (verified.jobStatus!=='succeeded' || verified.cutVersionId!==cut.cutVersionId) throw Error('当前视频尚未通过校验，请稍后再试。')
    const result=await ctx.write(path+'/cuts',{...b,stage:cut.stage,cutVersionId:cut.cutVersionId,version:cut.version,
      sourceAssetId:verified.sourceAssetId,proxyAssetId:verified.proxyAssetId})
    if (ctx.current()) ctx.state.studioTab='review'
    return result
  }))
}
