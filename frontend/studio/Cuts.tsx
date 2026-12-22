import {useEffect,useRef,useState} from 'react'
import {IconUpload} from '@tabler/icons-react'
import {type DetailProps,latest,name} from './model'
import {adapter,allows,command,pathFor,runProduction,wb} from './commands'
import {submitBundle,bundleFiles,checkIdentity} from '../lib/studio/submission.mjs'
import {createUploader} from '../lib/uploader.mjs'
export {Viewing} from './Review'

export function Delivery(p:DetailProps) {
  const {c,me,db}=p,v=wb(c),cut=v.latestCut
  const reserved=allows(cut,'upload.initiate')?cut:null
  const [kind,setKind]=useState(reserved?.stage||(latest(c)?'fine_cut':'rough_cut'))
  const [files,attach]=useState<File[]>([]),[error,warn]=useState(''),[busy,wait]=useState(false)
  const [progress,info]=useState(''),[reviewers,setReviewers]=useState<any[]>([]),[judge,pick]=useState('')
  const [cancelable,canStop]=useState(false)
  const input=useRef<HTMLInputElement>(null),active=useRef<any>()
  const sessions=reserved?.sessions??[]
  const pending=sessions.find((r:any)=>['initiated','uploading'].includes(r.status))
  const completed=sessions.find((r:any)=>r.status==='completed')
  const rough=kind==='rough_cut'
  const url=pathFor(c)
  async function reserve(){
    if(!confirm('确认只创建版本，稍后再交片？原版本转为历史记录，待发布任务将取消。'))return
    await runProduction(p,api=>command(api,url+'/cut-reservations',{rawVersion:v.handoff.rawVersion,stage:kind}),'已创建版本，请继续选择文件。',warn)
  }
  useEffect(()=>{
    const controller=new AbortController(),ctx=adapter(p,controller)
    const uploader=createUploader(async(path:any,options:any)=>{
      await checkIdentity(ctx,options?.signal)
      return ctx.api(path,options)
    },{progress:(s:any)=>{
      if(!ctx.current())return
      canStop(s.status==='uploading')
      info(s.total?'已上传 '+Math.round(s.loaded/s.total*100)+'%':'正在校验视频并生成审片版…')
    }})
    active.current={ctx,uploader}
    if(completed&&!rough)ctx.api(url+'/cuts/'+cut.cutVersionId+'/reviewer-options').then((r:any)=>{
      if(ctx.current()&&r.videoId===v.videoId&&r.cutVersionId===cut.cutVersionId){
        setReviewers(r.reviewers)
        if(r.reviewers.some((m:any)=>m.personId===v.assignedReviewerId))pick(v.assignedReviewerId)
      }
    }).catch((e:any)=>{if(ctx.current())warn(e.message)})
    return ()=>{controller.abort();uploader.close()}
  },[c.id,v.version,cut?.cutVersionId,completed?.sessionId])
  async function deliver(){
    if(busy||!active.current)return
    const {ctx,uploader}=active.current
    let bundle
    if(!completed){
      try {bundle=await bundleFiles(files)}catch(e:any){return warn(e.message)}
      if(pending&&bundle.transcript)return warn('续传时只选上次的视频文件。字幕会沿用已提交的版本。')
    }
    if(!ctx.current())return
    if(completed&&!rough&&!judge)return warn('请选择审片人')
    if(!confirm((rough?'交初剪供参考？':'确认提交精剪并送审？')+(latest(c)&&!reserved?'旧版将转为历史记录。':'')))return
    wait(true);warn('');p.onBusy?.(true)
    try{
      await runProduction(p,async()=>{
        try{
          if(completed){
            const receipt=await ctx.api('/uploads/sessions/'+completed.sessionId)
            if(receipt.jobStatus!=='succeeded'||receipt.cutVersionId!==cut.cutVersionId||receipt.videoId!==v.videoId)
              throw Error('视频仍在处理中，请稍后重新核对。')
            await checkIdentity(ctx)
            await ctx.write(url+'/cuts',{stage:kind,cutVersionId:cut.cutVersionId,version:cut.version,
              sourceAssetId:receipt.sourceAssetId,proxyAssetId:receipt.proxyAssetId,...!rough&&{designatedReviewerId:judge}})
            return rough?'初剪已交':'精剪已送审'
          }
          return await submitBundle(ctx,v,reserved,kind,bundle,(file:any,stamp:any)=>uploader.upload(file,stamp,pending?.sessionId),info)
        }catch(e:any){throw Object.assign(Error(e.name==='AbortError'?'传输已停止，请核对上传记录。':e.message),{partial:true})}
      },undefined,warn)
    }finally{wait(false);p.onBusy?.(false);canStop(false)}
  }
  if(!allows(v,'cut.upload'))return null
  return <div className="stack">
    {latest(c)?.kind==='初剪'&&<div className="crew-note-line"><strong>原片已接收</strong>　{name(db,c.rawProvidedBy||c.worker)} 交片　·　{name(db,me.id)} 剪辑</div>}
    {!reserved&&<div className="switch" role="group" aria-label="剪辑阶段">{[['rough_cut','初剪'],['fine_cut','精剪']].map(([id,text])=>
      <button key={id} name="stage" value={id} disabled={busy} className={kind===id?'chosen':''} onClick={()=>setKind(id)}>{text}</button>)}</div>}
    <div className="mutebox">{rough?'核对内容顺序、口播和收音。提交后不用等审片，可继续精剪。':
      '确认字幕、画面和声音无误后送审。'+(v.assignedReviewerId?'审片人 · '+name(db,v.assignedReviewerId):'视频上传后再选审片人。')}</div>
    {!completed&&<>
      <input hidden name="bundle" type="file" multiple ref={input} accept="video/*,.srt,.vtt,.txt" aria-label="视频与字幕"
        onChange={e=>{attach(Array.from(e.currentTarget.files||[]));warn('');e.currentTarget.value=''}}/>
      <button className="drop small" disabled={busy} onDragOver={e=>e.preventDefault()}
        onDrop={e=>{e.preventDefault();e.stopPropagation();attach(Array.from(e.dataTransfer.files));warn('')}}
        onClick={()=>input.current?.click()}><IconUpload size={19}/>
        {files.length?files.map(f=>f.name).join(' · '):pending?'重新选择上次上传的视频':'拖入审片视频 / 选择文件'}
        <small>{pending?'将继续上次未完成的上传。':'可同时上传同版字幕文件（自动免云端转写费）。'}</small>
      </button>
      {!!files.length&&!busy&&<button className="link3" onClick={()=>attach([])}>重新选择</button>}
    </>}
    {completed&&!rough&&<label>审片人<select value={judge} onChange={e=>pick(e.target.value)}>
      <option value="">请选择审片人</option>{reviewers.map(m=><option key={m.personId} value={m.personId}>{m.displayName||m.personId}</option>)}
    </select></label>}
    {busy&&<small role="status">{progress||'正在准备…'}</small>}
    {error&&<div role="alert">{error}</div>}
    <div className="actionbar">
      {cancelable&&<button className="btn" onClick={()=>active.current.uploader.cancel().catch((e:any)=>warn(e.message))}>取消上传</button>}
      {pending&&!busy&&<button className="btn" onClick={()=>{if(confirm('放弃已上传的部分？'))runProduction(p,async api=>{
        const path='/uploads/sessions/'+pending.sessionId
        await command(api,path+'/abort',{sessionVersion:(await api(path)).sessionVersion})
      },'已放弃续传',warn)}}>放弃续传</button>}
      <button data-action="submit-cut" className="btn primary" disabled={busy} onClick={deliver}>{busy?'正在提交…':rough?'交初剪，继续精剪':completed?'确认送审':latest(c)?.kind==='精剪'?'重新提交精剪':'提交精剪'}</button>
    </div>
    {!reserved&&<details><summary>先建版本，稍后交片</summary><button data-action="reserve-version" className="btn" onClick={reserve}>创建新版本</button></details>}
  </div>
}
