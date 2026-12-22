import {readManuscripts,duplicateKey} from '../shared/manuscript.mjs'
import {el,button,muted,select,form,choice,field,label,crew,ip,can,row} from '../ui.mjs'
import {icon} from '../components/icon.mjs'

export function splitDrafts(source){
  if(!source.trim())throw Error('请先粘贴稿件或选择文件。')
  if(source.length>200000)throw Error('文稿太长，请分批导入。')
  if(/https?:|提取码|访问码|密码|口令|1[3-9]\d{9}/i.test(source.normalize('NFKC')))throw Error('稿件里有链接或个人信息，请移除后再导入。')
  const entries=readManuscripts(source)
  if(!entries.length)throw Error('没找到正文。每篇用“标题”和“口播”分行标出。')
  if(entries.length>50)throw Error('一次最多预览 50 篇，请分开导入。')
  const seen=new Set()
  return entries.map(({title,rawMarkdown,script,shots,ref})=>{
    const name=title || script?.slice(0,35) || '未命名稿件'
    const key=duplicateKey(rawMarkdown)
    const duplicate=seen.has(key)
    seen.add(key)
    return {title:name,content:entries.length===1?source.trim():rawMarkdown,duplicate,ref,shots:shots.length}
  })
}
export function intake(ctx){
  const scopes=ctx.scopes.filter(s=>can(s,'video.create'))
  const scopeSelect=select('scope',scopes.map((s,i)=>[i,[s.projectId,s.businessLine,s.accountId].join(' / ')]))
  const [,date,...members]=crew(ctx,scopes,scopeSelect)
  const file=el('input',{type:'file',multiple:true,accept:'.md,.txt,.markdown','aria-label':'选择文稿'})
  const drop=el('label',{class:'drop'},icon('upload',25),'拖入文稿，或点这里选择文件',muted('支持多个 Markdown、TXT，可继续追加。每批最多 50 篇。'),file)
  const text=el('textarea',{'aria-label':'待拆分的稿件',placeholder:'也可以直接粘贴。每篇用“标题：”开头，下一行写“口播：”。'})
  const preview=el('div',{class:'intake-preview'}),hint=el('div',{role:'status'})
  let drafts=[],sequence=0,reading=0,pending=Promise.resolve()
  const clear=()=>{
    sequence++;reading=0
    for(const draft of drafts){draft.name.value='';draft.body.value='';delete draft.signature}
    drafts=[];preview.replaceChildren();hint.textContent='';options.hidden=true;reset.hidden=true
    text.value='';file.value=''
  }
  const reset=button('清空重选',()=>{if(confirm('清空当前列表和未提交的修改？已送审的作品仍会保留。'))clear()})
  reset.hidden=true
  const options=form(ctx,'送审选中的稿件',[
    preview,el('h3',{},'安排这批作品'),label('项目 / 业务线 / 账号',scopeSelect),
    choice('destinationId','归档目录',ip,ctx.state.destination),date,...members,
    field('shootAt','预计拍摄时间（可留空）','datetime-local',{required:false}),
    field('shootSession','拍摄场次（选填）','text',{required:false,maxlength:36,placeholder:'例如，周三上午公开课。同场作品可共用链接。'}),
    muted('先选好分工。稿件通过后，拍摄才会收到任务。')
  ],async ({scope,...data})=>{
    if(reading)throw Error('正在读取文稿，请稍候再送审。')
    if(text.value.trim())throw Error('还有粘贴内容未识别，请先点“识别并预览”或清空粘贴框。')
    data.shootSession=data.shootSession.trim()
    if(!data.shootSession)delete data.shootSession
    if(!data.assignedReviewerId)delete data.assignedReviewerId
    if(!data.shootAt)delete data.shootAt
    const {projectId,businessLine,accountId}=scopes[scope]
    const selected=drafts.filter(d=>d.check.checked && !d.done)
    if(!selected.length)throw Error('请至少选一篇还没提交的稿件。')
    const requests=selected.map(d=>{
      const topicTitle=d.name.value.trim(),contentMarkdown=d.body.value.trim()
      if(!topicTitle || !contentMarkdown || readManuscripts(contentMarkdown).length!==1)throw Error('请检查每篇的标题和正文，每张卡只放一篇稿。')
      const payload={...data,topicTitle,contentMarkdown,projectId,businessLine,accountId,manuscriptRequired:true}
      const signature=JSON.stringify(payload)
      if(new TextEncoder().encode(signature).length>16384)throw Error('《'+topicTitle+'》超过单篇提交大小，请先精简正文。')
      if(d.signature!==signature){d.requestId=crypto.randomUUID();d.signature=signature}
      return {d,payload}
    })
    let saved=0,last
    for(const {d,payload} of requests){
      if(!ctx.current())return
      try{
        const result=await ctx.write('/videos',payload,'POST',d.requestId)
        if(!ctx.current())return
        last=result.videoId
        d.done=true;d.check.checked=false;d.state.textContent='已送审 · '+last
        d.box.replaceChildren(el('strong',{},payload.topicTitle),d.state)
        saved++
      }catch(error){
        if([401,403].includes(error.status))throw error
        d.state.textContent=error.message
        return ctx.result('已送审 '+saved+' 篇。'+error.message+' 重新提交时会跳过已完成的稿件。',true,true)
      }
    }
    Object.assign(ctx.state,{view:'board',stage:'draft',search:'',project:'',destination:'',mine:false,activeOnly:false,includeReceive:false,
      id:saved===1?last:null,detailTab:'manuscripts'})
    return '已送审 '+saved+' 篇，审核通过后会出现在拍摄的工作清单里。'
  })
  options.hidden=true
  function append(source,origin){
      const entries=splitDrafts(source)
      if(drafts.length+entries.length>50)throw Error('累计超过 50 篇，请先送审当前内容再分批导入。')
      const keys=new Set(drafts.map(item=>duplicateKey(item.body.value)))
      for(const item of entries){
        const key=duplicateKey(item.content)
        item.duplicate ||= keys.has(key)
        keys.add(key)
        const check=el('input',{type:'checkbox',checked:!item.duplicate})
        const name=el('input',{value:item.title,maxlength:200,'aria-label':'作品标题'})
        const body=el('textarea',{'aria-label':'核对正文'},item.content)
        const existing=ctx.videos.some(v=>duplicateKey(v.topicTitle)===duplicateKey(item.title))
        const state=muted(item.duplicate?'本批内容重复，默认跳过':existing?'已有同名作品，请核对后提交':
          [item.shots>0&&item.shots+' 个分镜',item.ref&&'含参考信息'].filter(Boolean).join(' · '))
        const box=el('div',{class:'draft-box'},row(el('label',{class:'check'},check,'送审'),name),muted(origin),
          el('details',{},el('summary',{},'核对正文 · '+item.content.length+' 字'),body),state)
        preview.append(box)
        drafts.push({check,name,body,state,box})
      }
      reset.hidden=false
      options.hidden=false
      return entries.length
  }
  function report(count,errors=[]){
    hint.textContent=(count?'识别到 '+count+' 篇。':'')+(drafts.length?'当前共 '+drafts.length+' 篇。':'')+errors.join(' ')
  }
  function parse(){
    try{
      report(append(text.value,'粘贴稿件'))
      text.value=''
    }catch(e){hint.textContent=e.message}
  }
  function read(files){
    const batch=Array.from(files),ticket=sequence
    file.value=''
    if(!batch.length)return
    if(batch.length>50){hint.textContent='请分批选择，每次最多 50 个文件。';return}
    reading++
    reset.hidden=false
    hint.textContent='正在读取文稿…'
    pending=pending.then(async()=>{
      const errors=[]
      let count=0
      for(const [i,input] of batch.entries()){
        if(!ctx.current()||sequence!==ticket)return
        const origin='文件 '+(i+1)
        if(!/[.](md|txt|markdown)$/i.test(input.name)||input.size>800000){errors.push(origin+' 请使用不超过 800 KB 的 Markdown 或 TXT。');continue}
        let value
        try{value=new TextDecoder('utf-8',{fatal:true}).decode(await input.arrayBuffer())}
        catch{errors.push(origin+' 读不到内容，请另存为 UTF-8 后重试。');continue}
        if(!ctx.current()||sequence!==ticket)return
        try{count+=append(value,origin)}catch(error){errors.push(origin+' '+error.message)}
      }
      if(ctx.current()&&sequence===ticket){reading--;report(count,errors)}
    })
  }
  file.onchange=()=>read(file.files)
  drop.ondragover=e=>e.preventDefault()
  drop.ondrop=e=>{e.preventDefault();if(!file.disabled)read(e.dataTransfer.files)}
  ctx.cleanup(clear)
  return el('div',{class:'intake'},drop,text,row(button('识别并预览',parse,'primary'),reset),hint,options)
}
