import {el,button,muted,row,section,action,can,fold} from '../ui.mjs'
import {roleNames} from '../core/people.mjs'
import {createPlayer} from '../player.mjs'
import {thumbnail} from './thumbnail.mjs'
import {scope} from '../core/lifecycle.mjs'
const fmt=ms=>ms==null?'文字稿':String(Math.floor(ms/60000)).padStart(2,'0')+':'+((ms%60000)/1000).toFixed(1).padStart(4,'0')
function plays(ctx,v,data){
  const video=el('video',{controls:true,playsinline:true,preload:'metadata','aria-label':'按时间回看成片'})
  const status=muted('点任一时间，回看对应画面。')
  const player=createPlayer(video,ctx.api,{videoId:v.videoId,cutVersionId:data.cutVersionId},err=>{status.textContent=err.message})
  ctx.cleanup(player.close)
  let desired=null,busy=false
  const seek=()=>{
    if(!ctx.current() || desired==null || video.readyState<1)return
    video.pause()
    video.currentTime=Math.min(video.duration,desired/1000)
    status.textContent='已定位到 '+fmt(desired)
    desired=null
  }
  video.addEventListener('loadedmetadata',seek,{signal:ctx.signal})
  const go=async ms=>{
    desired=ms
    if(!busy && !video.src){
      busy=true
      status.textContent='正在加载本版视频…'
      try{await player.renew()}catch(e){if(ctx.current())status.textContent=e.message}
      finally{busy=false}
    }
    seek()
  }
  const frames=el('div',{class:'evidence-frames'},data.frames.map((s,index)=>button([
    thumbnail(ctx,v,el('span',{},'镜头 '+(index+1)),index),el('span',{},fmt(s*1000))
  ],()=>go(s*1000))))
  const list=el('div',{class:'cue-list'},data.cues.map(c=>el('div',{class:'cue'},c.startMs==null ? muted('原文') :
    button(fmt(c.startMs),()=>go(c.startMs)),el('span',{},c.text))))
  const craft=data.craft
  const units=[['片长',data.durationMs/1000,'秒'],['平均帧率',craft?.fps,'fps'],['综合响度',craft?.lufs,'LUFS'],
    ['真峰值',craft?.peakDb,'dBTP'],['转场检测',craft?.cuts,'次'],['静音',craft?.silenceSec,'秒']]
  return {go,view:el('div',{},row(action('creative-play','载入视频',()=>go(0)),status),video,frames,
    el('h3',{},'逐段回看 · '+data.cueCount+' 段'),
    data.cues.length?list:muted('还没有同版文字稿。'),data.cueCount>data.cues.length && muted('先展示前 500 段。'),
    el('h3',{},'拍剪体检'),row(units.map(([k,n,u])=>el('div',{class:'measure'},muted(k),el('strong',{},n==null?'待核':n+' '+u)))),
    muted('静音按低于 −45 dB 且持续至少 0.35 秒检测，画面变化次数仅供剪辑复查。'))}
}
export function draftStructure(data,angle){
  const cue=data.cues[0]?.text
  const recommendation=data.analysis?.suggestions.find(s=>s.role==='editor')??data.analysis?.suggestions[0]
  return ['标题：'+angle,'参考母片编号：'+data.videoId,'口播：','开场：围绕“'+angle+'”提出一个具体问题。',
    '需求：说清谁在什么情况下会遇到它。','方案：演示一个可直接操作的步骤。',
    '验证：展示一次前后对比，并核对证据。','结尾：请观众试做并反馈结果。',
    '拍摄建议：'+(data.analysis?.suggestions.find(s=>s.role==='shooter')?.action??'用近景拍清关键动作。'),
    '剪辑建议：'+(recommendation?.action??'让关键动作和口播同步。'),
    cue?'备注：回看原片 '+fmt(data.cues[0].startMs)+' 的开头，改写为新案例。':''].filter(Boolean).join('\n')
}
function ideas(ctx,v,data,go){
  const a=data.analysis
  const pane=el('div',{},el('h3',{},'复盘依据'),a ? muted('模型建议仅供参考，点击时间回到原片核对。') :
    muted('本版还没有完成分析。可先按字幕和批注回看，结果不会自动触发付费。'))
  if(a){
    pane.append(el('h3',{},a.verdict??'待核对'),el('div',{},a.hypotheses.map(h=>el('div',{class:'cue'},
      h.timeMs==null?muted('文字稿'):button(fmt(h.timeMs),()=>go(h.timeMs)),el('span',{},h.text)))))
    pane.append(el('h3',{},'下一条怎么改'))
    for(const s of a.suggestions)pane.append(el('div',{class:'idea'},el('strong',{},roleNames[s.role]??'制作团队'),
      s.timeMs==null?muted('文字稿'):button(fmt(s.timeMs),()=>go(s.timeMs)),el('p',{},s.action)))
  }
  const notes=v.cuts.flatMap(c=>c.notes.map(n=>({text:n.body,cut:c.cutNo,ms:n.timecodeMs})))
  if(notes.length)pane.append(fold('查看 '+notes.length+' 条历史意见',notes.map(n=>row(muted('第 '+n.cut+' 版 · '+fmt(n.ms)),el('span',{},n.text)))))
  if(!can(v,'remake.submit'))return pane
  const topic=el('input',{placeholder:'例如，孩子不愿开口时，先问什么？',maxlength:150})
  const text=el('textarea',{rows:10,'aria-label':'下一稿提纲'})
  const status=muted('这是根据本片建议整理的本机写稿提纲，提交前请改成真实案例。')
  const prompt=el('div',{class:'prompt'},el('h3',{},'用这条经验准备新稿'),el('label',{},'下一条想讲什么？',topic),
    action('make-outline','生成提纲',()=>{
      if(!topic.value.trim()){status.textContent='请先写一个选题。';topic.focus();return}
      text.value=draftStructure(data,topic.value.trim())
      status.textContent='可以在下方改写。保留参考片号，方便新旧作品互查。'
    }),el('label',{},'草稿',text),status)
  const approved=v.remakes.filter(r=>r.status==='approved' && can(v,'remake.spawn'))
  function fill(which){
    const form=pane.closest('.dossier').querySelector('[data-remake="'+which+'"]')
    if(!form||!text.value.trim()||!topic.value.trim()){status.textContent='请先生成提纲并填写选题。';return}
    form.closest('details').open=true
    form.elements.topicTitle.value=topic.value.trim()
    form.elements.contentMarkdown.value=text.value
    form.scrollIntoView({block:'center'})
    form.elements.assignedShooterId.focus()
  }
  for(const r of approved)prompt.append(button('填入已批准的新稿 · '+r.changedVariable,()=>fill(r.remakeId),'primary'))
  if(!approved.length)prompt.append(button('申请二创',()=>{
    const form=pane.closest('.dossier').querySelector('[name=changedVariable]')?.form
    if(!form)return
    form.closest('details').open=true
    form.elements.changedVariable.focus()
    if(topic.value.trim() && !form.elements.hypothesis.value)form.elements.hypothesis.value='尝试选题“'+topic.value.trim()+'”，对比前后表现。'
    if(text.value.trim())status.textContent='审批后可再次生成提纲。请先复制并保留你修改过的文字。'
  }))
  pane.append(prompt)
  return pane
}
export function creative(ctx,v){
  const cut=v.latestCut
  if(!cut || cut.status!=='approved' || cut.rawBindingStatus!=='current' || !can(cut,'playback.issue'))return null
  let local
  const body=el('div',{class:'creative-body'})
  function close(){
    local?.dispose();local=null
    body.replaceChildren()
    start.textContent='看关键片段与创作建议'
    start.setAttribute('aria-expanded','false')
  }
  const start=action('creative','看关键片段与创作建议',async()=>{
    if(local){close();return}
    local=scope(ctx)
    const active=local
    start.setAttribute('aria-expanded','true')
    start.textContent='收起片段'
    body.textContent='正在核对本版成片…'
    try{
      const data=await active.api('/videos/'+v.videoId+'/cuts/'+cut.cutVersionId+'/creative')
      if(!active.current())return
      if(data.videoId!==v.videoId||data.cutVersionId!==cut.cutVersionId||data.cutVersion!==cut.version)throw Error('作品已更新，请刷新。')
      const {go,view}=plays(active,v,data)
      body.replaceChildren(el('div',{class:'creative-split'},view,ideas(active,v,data,go)))
      start.scrollIntoView({block:'start'})
    }catch(e){if(active.current()){close();ctx.report(e)}}
  })
  ctx.cleanup(close)
  document.addEventListener('visibilitychange',()=>{if(document.hidden)close()},{signal:ctx.signal})
  ctx.pageSignal.addEventListener('denied',close,{signal:ctx.signal})
  const area=section('逐段复盘与下一稿',start,body)
  area.className='creative'
  return area
}
