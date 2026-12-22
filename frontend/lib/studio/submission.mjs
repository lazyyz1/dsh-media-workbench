import {el,action,can,choice,stages,person} from '../ui.mjs'
import {parseTranscriptText} from '../shared/transcript.mjs'
import {createUploader} from '../uploader.mjs'
import {icon} from '../components/icon.mjs'

const keys=['tenantId','personId','employmentEpoch','authzVersion','grantVersion']
export async function checkIdentity(ctx,signal) {
  const current=await ctx.api('/me',{signal})
  if (!ctx.current() || !keys.every(key=>current[key]!=null && current[key]===ctx.me[key])) {
    throw Object.assign(Error('登录身份或授权已改变，请刷新后重新确认。'),{status:403})
  }
}
export async function bundleFiles(list) {
  const files=Array.from(list)
  const subtitles=files.filter(f=>/\.(srt|vtt|txt)$/i.test(f.name))
  const media=files.filter(f=>!subtitles.includes(f))
  if (subtitles.length>1 || media.length!==1 || !media[0].size ||
      !(/^video\//.test(media[0].type) || /\.(mp4|mov|mkv|webm|m4v)$/i.test(media[0].name)))
    throw Error('请选择一个视频，最多再选一个同版字幕文件。')
  const file=subtitles[0]
  if (!file) return {source:media[0]}
  if (file.size>1048576) throw Error('字幕文件最多 1 MiB。')
  const format=file.name.split('.').at(-1).toLowerCase()
  try {
    const content=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer())
    const parsed=parseTranscriptText(format,content)
    return {source:media[0],transcript:{format,content},count:parsed.segments.length}
  } catch { throw Error('请检查字幕编码和时间轴，支持 UTF-8 的 SRT、VTT 或 TXT。') }
}

const conflict=()=>{throw Object.assign(Error('本片分工、版本或交接已变更，已停止提交。'),{status:409})}
async function inspect(ctx,v,stamp) {
  await checkIdentity(ctx)
  const data=await ctx.api('/workbench/videos/'+v.videoId+'/detail')
  const latest=data.cuts?.[0]
  if (!ctx.current() || data.videoId!==v.videoId || data.version!==stamp.videoVersion ||
      data.archiveStatus!=='active' || data.assignedEditorId!==ctx.me.personId ||
      data.assignedReviewerId!==v.assignedReviewerId || !can(data,'cut.upload') ||
      data.handoff?.status!=='accepted' || data.handoff.rawVersion!==v.handoff.rawVersion ||
      latest?.cutVersionId!==stamp.cutVersionId || latest?.version!==stamp.cutVersion) conflict()
  return latest
}

// Reserve first, then bind the validated transcript before opening the video upload.
// Sessions pin both version counters; changing either during an upload invalidates it.
export async function submitBundle(ctx,v,existing,stage,files,transfer,notice) {
  const path='/videos/'+v.videoId
  const stamp={videoId:v.videoId,videoVersion:v.version,cutVersionId:v.latestCut?.cutVersionId,cutVersion:v.latestCut?.version}
  const write=async(url,body)=>{
    await checkIdentity(ctx)
    return ctx.api(url,{method:'POST',body})
  }
  if (!existing) {
    notice('正在创建新版本…')
    await inspect(ctx,v,stamp)
    const created=await write(path+'/cut-reservations',{stage,rawVersion:v.handoff.rawVersion})
    if (created.videoId!==v.videoId || created.stage!==stage || !created.cutVersionId) conflict()
    Object.assign(stamp,{cutVersionId:created.cutVersionId,cutVersion:created.version,videoVersion:created.videoVersion})
    ctx.state.cutId=created.cutVersionId
  }
  const {cutVersionId}=stamp
  const target=path+'/cuts/'+cutVersionId
  const check=async()=>{
    const cut=await inspect(ctx,v,stamp)
    if (!cut || cut.stage!==stage || cut.rawBindingStatus!=='current' || !can(cut,'upload.initiate')) conflict()
    return cut
  }
  const cut=await check()
  if (files.transcript) {
    if (!can(cut,'transcript.upload')) conflict()
    notice('正在绑定同版文字稿…')
    const reply=await write(target+'/transcript',{version:stamp.cutVersion,...files.transcript})
    Object.assign(stamp,{cutVersion:reply.version,videoVersion:reply.videoVersion})
    const fresh=await check()
    if(!reply.transcriptId || fresh.transcript?.transcriptId!==reply.transcriptId) conflict()
  }
  const state=await transfer(files.source,stamp)
  notice('视频校验通过，正在复核版本…')
  await check()
  const verified=await ctx.api('/uploads/sessions/'+state.sessionId)
  if (verified.jobStatus!=='succeeded' || verified.sessionId!==state.sessionId ||
      verified.videoId!==v.videoId || verified.cutVersionId!==cutVersionId ||
      !verified.sourceAssetId || !verified.proxyAssetId || state.sourceAssetId!==verified.sourceAssetId ||
      state.proxyAssetId!==verified.proxyAssetId) conflict()
  const payload={cutVersionId,stage,version:stamp.cutVersion,sourceAssetId:verified.sourceAssetId,proxyAssetId:verified.proxyAssetId}
  if (stage==='fine_cut') {
    const choices=await ctx.api(target+'/reviewer-options')
    if (choices.videoId!==v.videoId || choices.cutVersionId!==cutVersionId) conflict()
    if (!v.assignedReviewerId || !choices.reviewers.some(r=>r.personId===v.assignedReviewerId)) {
      ctx.state.studioTab='upload'
      return '视频已上传。请选择审片人，再确认送审。'
    }
    payload.designatedReviewerId=v.assignedReviewerId
  }
  await check()
  const reply=await write(path+'/cuts',payload)
  if (reply.videoId!==v.videoId || reply.cutVersionId!==cutVersionId || reply.stage!==stage) conflict()
  ctx.state.studioTab='review'
  return (stage==='fine_cut' ? '精剪已送审' : '初剪已交付')+(files.transcript ? '，已附同版字幕。' : '。')
}

export function bundle(ctx,v,existing) {
  const pick=el('input',{type:'file',name:'bundle','aria-label':'选择视频和字幕',multiple:true,accept:'video/*,.srt,.vtt,.txt',required:true})
  const status=el('output',{'aria-live':'polite'})
  const choose=el('span',{class:'file-pick'},'选择文件')
  const prompt=el('strong',{},'把视频拖到这里')
  const drop=el('label',{class:'file-drop'},icon('upload',30),prompt,
    el('span',{},'可一起选择同版字幕（SRT、VTT 或 TXT）'),choose,pick)
  const progress=el('progress',{max:1,value:0,hidden:true})
  const stage=existing ? null : choice('stage','剪辑阶段',Object.entries(stages))
  // A single selection drives both immediate delivery and the reserve-only path.
  stage?.querySelector('select').setAttribute('form','manual-reservation')
  const currentStage=()=>existing?.stage ?? stage.querySelector('select').value
  const label=()=>currentStage()==='rough_cut' ? '交初剪' : v.assignedReviewerId ? '提交精剪' : '上传并选择审片人'
  const submit=el('button',{type:'submit',class:'primary'},label())
  const reviewer=person(v.assignedReviewerId,v,'送给 ')
  const stageHint=el('span',{class:'stage-tip'})
  function update() {
    reviewer.hidden=currentStage()!=='fine_cut' || !v.assignedReviewerId
    stageHint.textContent=currentStage()==='rough_cut' ? '仅供参考，可以继续剪辑。' :
      v.assignedReviewerId ? '审核' : '上传完成后选择审片人。'
    submit.textContent=label()
  }
  stage?.addEventListener('change',update)
  update()
  const stop=action('cancel-bundle','取消上传',async()=>{
    try {await uploader.cancel()} catch(e) {ctx.report(e)}
  },'cancel')
  stop.hidden=true
  const uploader=createUploader(async(url,opts)=>{
    await checkIdentity(ctx,opts.signal)
    return ctx.api(url,opts)
  },{progress:s=>{
    if (!ctx.current()) return
    stop.hidden=s.status!=='uploading'
    progress.hidden=false
    if (s.total) progress.value=s.loaded/s.total
    status.textContent=s.total ? '上传中 '+Math.round(progress.value*100)+'%' :
      s.status==='completing' ? '正在合并视频…' : '正在校验并生成审片版…'
  }})
  ctx.cleanup(uploader.close)
  let sequence=0
  pick.onchange=async()=>{
    const id=++sequence
    try {
      const data=await bundleFiles(pick.files)
      if(ctx.current() && id===sequence){
        prompt.textContent=data.source.name
        choose.textContent='重新选择'
        drop.classList.add('picked')
        status.textContent=data.transcript ? '已附 '+data.transcript.format.toUpperCase()+' 字幕 · '+data.count+' 段' : '只交视频，未附字幕。'
      }
    }catch(e){if(ctx.current() && id===sequence){
      drop.classList.remove('picked')
      prompt.textContent='把视频拖到这里'
      status.textContent=e.message
    }}
  }
  const form=el('form',{class:'submission',onsubmit:async event=>{
    event.preventDefault()
    const id=++sequence
    let data
    try { data=await bundleFiles(pick.files) } catch(e) {status.textContent=e.message;return}
    if(!ctx.current() || id!==sequence)return
    const kind=currentStage()
    const message=['确认'+label()+'？',v.topicTitle,stages[kind]+' · '+data.source.name,
      data.transcript && '使用所选同版文字稿'+(existing?.transcript ? '，替换当前文字稿。':'。'),
      kind==='fine_cut' && reviewer.textContent,
      !existing && v.latestCut && '将替换旧版并取消待发任务。'].filter(Boolean).join('\n')
    if(!confirm(message))return
    ctx.run(async()=>{
      try {
        return await submitBundle(ctx,v,existing,kind,data,uploader.upload,text=>{status.textContent=text})
      }catch(e) {
        if(!ctx.current())return
        const message=e.name==='AbortError' ? '已停止传输。' : e.message+' '
        return ctx.result(message+'请核对当前版本、文字稿和上传记录后继续。',true)
      }finally{stop.hidden=true}
    })
  }},drop,status,el('div',{class:'delivery-choice'},stage,el('span',{class:'delivery-target'},reviewer,stageHint)),
    progress,submit,stop)
  return form
}
