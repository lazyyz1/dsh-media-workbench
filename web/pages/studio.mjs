import {parseTranscriptText} from '../shared/transcript.mjs'
import {createUploader} from '../uploader.mjs'
import {createPlayer,rates} from '../player.mjs'
import {el,section,row,line,button,muted,badge,fold,field,choice,select,chooser,form,command,can,taskRow,
  reviewerField,status,stages,chinaTime,epoch} from '../ui.mjs'

export function transcriptPreview(format,content) {
  const parsed = parseTranscriptText(format,content)
  return parsed.segments.length+' 段 · '+(parsed.durationMs==null ? '无时间轴' : parsed.durationMs+' 毫秒')+
    ' · '+parsed.contentText.slice(0,80)
}
export const transcriptLabel = t=>t?.asrSkipped ? '已绑定剪辑上传稿 · 已跳过云端 ASR（¥0 转写费）' :
  t ? '已绑定转录稿' : '暂无文字稿'
function transcript(ctx,cut,path) {
  const t = cut.transcript
  const box = section('转录文字稿',row(transcriptLabel(t)),t && muted(t.format.toUpperCase()+' · '+t.segmentCount+' 段'))
  if (!can(cut,'transcript.upload')) return box
  const preview = el('output',{'aria-live':'polite'})
  const file = field('file','从文件读取','file',{required:false,accept:'.srt,.vtt,.txt'})
  const formNode = form(ctx,'绑定此版文字稿',[file,
    choice('format','格式',[['txt','TXT'],['srt','SRT'],['vtt','VTT']]),
    field('content','或直接粘贴','textarea'),preview,muted('支持 .srt / .vtt / .txt（UTF-8，正文上限 1 MiB / 请求上限 2 MiB）。')
  ],async ({format,content})=>{
    try { transcriptPreview(format,content) } catch { throw Error('请检查文字稿及时间轴。') }
    const data = await ctx.write(path+'/transcript',{format,content,version:cut.version})
    return transcriptLabel(data)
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

function upload(ctx,v,cut,path) {
  const bar = el('progress',{max:1,value:0})
  const info = el('output',{},'仅上传本版源片。续传需重选同一文件。')
  const cancel = button('取消上传',async()=>{
    try { await uploader.cancel(); ctx.tell('已停止上传，请刷新核对会话。') } catch (error) {ctx.report(error)}
  },'cancel')
  cancel.hidden = true
  const uploader = createUploader(ctx.api,{progress:s=>{
    if (!ctx.current()) return
    cancel.hidden = s.status!=='uploading'
    if (s.total) bar.value = s.loaded/s.total
    info.textContent = s.total ? '已上传 '+Math.round(bar.value*100)+'%' :
      s.status==='completing' ? '服务端正在合并…' : 'Worker 校验 · '+(s.jobStatus ?? '排队中')
  }})
  ctx.cleanup(uploader.close)
  const options = cut.sessions.map(s=>[s.sessionId,(s.status==='completed' ? '查询校验结果' : '续传')+
    ' · '+s.expectedSizeBytes+' 字节 · '+s.sessionId.slice(0,8)])
  const session = choice('session','上传会话',[['new','新建上传'],...options],options[0]?.[0] ?? 'new')
  const fields = form(ctx,'上传或查询',[session,field('source','源片文件','file',{accept:'video/*',required:false}),
    bar,info],async ({source,session})=>{
    const resume = cut.sessions.find(s=>s.sessionId===session)
    if (!source.size && !['completed','completing'].includes(resume?.status)) throw Error('请选择源片。')
    try {
      await uploader.upload(source,{videoId:v.videoId,videoVersion:v.version,cutVersionId:cut.cutVersionId,
        cutVersion:cut.version},resume?.sessionId)
      return '校验通过，请确认版本和审片人后绑定。'
    } catch (error) {
      if (error.name==='AbortError') return '已停止本次传输，已刷新会话。'
      throw error
    } finally { if (ctx.current()) cancel.hidden = true }
  })
  const ready = cut.sessions.filter(s=>s.status==='completed')
  const pending = cut.sessions.filter(s=>['initiated','uploading'].includes(s.status))
  return section('分片上传',fields,cancel,pending.map(s=>row(muted('未合并 · '+s.sessionId.slice(0,8)),
    button('中止会话',()=>ctx.run(async()=>{
      const url = '/uploads/sessions/'+s.sessionId
      const current = await ctx.api(url)
      if (!confirm('确认中止此会话并放弃已上传分片？')) throw Error('已保留上传会话。')
      return ctx.write(url+'/abort',{sessionVersion:current.sessionVersion})
    })))),ready.length>0 && form(ctx,cut.stage==='fine_cut' ? '绑定并送审' : '绑定初剪',[
    choice('session','合并完成的会话',ready.map(s=>[s.sessionId,s.sessionId.slice(0,8)+' · '+s.expectedSizeBytes+' 字节'])),
    cut.stage==='fine_cut' && reviewerField(ctx,cut)
  ],async ({session,...b})=>{
    const verified = await ctx.api('/uploads/sessions/'+session)
    if (verified.jobStatus!=='succeeded' || verified.cutVersionId!==cut.cutVersionId) throw Error('本版尚未通过 Worker 校验。')
    return ctx.write(path+'/cuts',{...b,stage:cut.stage,cutVersionId:cut.cutVersionId,version:cut.version,
      sourceAssetId:verified.sourceAssetId,proxyAssetId:verified.proxyAssetId})
  }))
}

const severity = {must_fix:'必改',suggestion:'建议',note:'备注'}
function review(ctx,cut,path) {
  const panel = section('审片 · '+stages[cut.stage]+' v'+cut.cutNo,row(status(cut.status),
    cut.approval && muted((cut.approval.decision==='approved' ? '终审锁定' : '终审已撤销')+' · '+cut.approval.reviewerId)))
  let player
  if (can(cut,'playback.issue')) {
    const video = el('video',{controls:true,playsinline:true,preload:'metadata'})
    player = createPlayer(video,ctx.api,{videoId:ctx.video.videoId,cutVersionId:cut.cutVersionId},ctx.report)
    ctx.cleanup(player.close)
    panel.append(video,row(button('载入 720p',()=>player.renew().catch(ctx.report),'primary'),
      select('speed',rates.map(n=>[n,n+'×']),1,e=>{ video.playbackRate=Number(e.target.value) })))
  }
  if (can(cut,'review.note')) {
    const note = form(ctx,'提交批注',[field('timecodeMs','时间码（毫秒）','number',{min:0,value:0}),
      player && button('使用当前时间码',()=>{ note.elements.timecodeMs.value=player.timecode() }),
      choice('severity','类别',Object.entries(severity)),field('body','审片意见','textarea')
    ],b=>ctx.write(path+'/review-notes',{...b,timecodeMs:Number(b.timecodeMs)}))
    panel.append(note)
  }
  for (const item of cut.notes) {
    const url = path+'/review-notes/'+item.noteId
    panel.append(line(row(badge(severity[item.severity],item.severity==='must_fix' ? 'bad' : ''),
      muted(item.timecodeMs+' ms'),status(item.status)),item.body,
      item.waiverReason && muted('豁免依据 · '+item.waiverReason),
      can(cut,'review.note') && item.status==='open' && row(
        command(ctx,'确认解决',url,{status:'resolved'},'PATCH'),
        fold('豁免',form(ctx,'记录豁免',[field('waiverReason','豁免原因')],b=>ctx.write(url,{...b,status:'waived'},'PATCH'))))))
  }
  const delegate = can(cut,'delegation.write')
  for (const d of cut.delegations) panel.append(row('代审 '+d.actingReviewerId,'至 '+chinaTime(d.expiresAt),
    delegate && command(ctx,'撤销委派',path+'/delegations/'+d.delegationId,{},'DELETE')))
  if (delegate) panel.append(fold('委派临时代审',form(ctx,'委派此版',[
    reviewerField(ctx,cut,true),field('expiresAt','有效至（7 天内）','datetime-local')
  ],b=>ctx.write(path+'/delegations',{...b,expiresAt:epoch(b.expiresAt)}))))
  if (can(cut,'review.approve')) panel.append(command(ctx,'确认终审',path+'/approve',{version:cut.version},'POST',
    '确认完成 v'+cut.cutNo+' 精剪审片并锁定双资产？'))
  if (can(cut,'approval.revoke')) panel.append(command(ctx,'撤销终审并冻结',path+'/revoke-approval',
    {version:cut.version},'POST','撤权将冻结新发布与投流，确认撤销？'))
  return panel
}

function receipts(ctx,v) {
  return section('账号发布回执',v.publishTasks.length===0 && muted('暂无发布任务'),
    v.publishTasks.map(task=>line(taskRow(ctx,task),
      task.revisions.map(r=>line('修订 '+r.revisionNo+' · 发布 '+r.actualPublisherId+' · 记录 '+r.recordedByPersonId,
        row(r.platformPostId,r.platformUrl),muted(r.reason))),
      can(task,'receipt.write') && fold(task.revisionCount ? '追加更正' : '登记发布',form(ctx,'保存新修订',[
        muted('实际发布人 '+task.assignedPublisherId+' · 记录人 '+ctx.me.personId),
        task.publishedAt ? muted(chinaTime(task.publishedAt)) : field('publishedAt','实际发布时间','datetime-local'),
        field('platformPostId','平台作品 ID（与链接至少填一项）','text',{required:false}),
        field('platformUrl','平台链接','url',{required:false}),field('reason','登记或更正原因')
      ],b=>ctx.write('/publish-tasks/'+task.taskId+'/receipt',{version:task.version,actualPublisherId:task.assignedPublisherId,
        publishedAt:task.publishedAt ?? epoch(b.publishedAt),platformPostId:b.platformPostId || null,
        platformUrl:b.platformUrl || null,reason:b.reason}))))))
}

export function studio(ctx) {
  const v = ctx.video
  if (!v) return line('暂无可审作品。')
  const path = '/videos/'+v.videoId
  const cut = v.cuts.find(c=>c.cutVersionId===ctx.state.cutId) ?? v.cuts[0]
  const url = cut && path+'/cuts/'+cut.cutVersionId
  return el('div',{},row(chooser(ctx),cut && choiceVersion(ctx,v,cut)),
    el('div',{class:'columns'},el('div',{},cut ? review(ctx,cut,url) : line('暂无成片。'),receipts(ctx,v)),
      el('div',{},can(v,'cut.upload') && fold('预留新成片',form(ctx,'创建新版本',[
        choice('stage','剪辑阶段',Object.entries(stages)),muted('新版本将替代旧版并取消待发任务。')
      ],async b=>{
        if (!confirm('确认预留新版本？')) throw Error('未创建新版本。')
        const data = await ctx.write(path+'/cut-reservations',{...b,rawVersion:v.handoff.rawVersion})
        if (ctx.current()) ctx.state.cutId=data.cutVersionId
      })),can(cut,'upload.initiate') && upload(ctx,v,cut,path),cut && transcript(ctx,cut,url))))
}
function choiceVersion(ctx,v,cut) {
  return el('label',{},'成片版本',select('cut',v.cuts.map(c=>[c.cutVersionId,stages[c.stage]+' v'+c.cutNo]),
    cut.cutVersionId,event=>{ if (ctx.current()) { ctx.state.cutId=event.target.value; ctx.reload() } }))
}
