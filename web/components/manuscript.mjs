import {command,fold,field,el,button,badge,line,row,person,muted,form,manuscript,can,section} from '../ui.mjs'

function revision(ctx,v,path,m) {
  const pre = el('pre',{class:'manuscript',hidden:true})
  const decision=el('div',{hidden:true})
  if(m.reviewStatus==='submitted' && m.revisionNo===v.latestManuscript?.revisionNo && can(v,'manuscript.review')){
    const url=path+'/manuscripts/'+m.revisionNo+'/review'
    decision.append(command(ctx,'通过并派拍',url,{version:v.version,decision:'approved'}),
      fold('退回修改',form(ctx,'退回改稿',[field('reason','修改意见','textarea',{maxlength:300})],
        b=>ctx.write(url,{version:v.version,decision:'returned',reason:b.reason}))))
  }
  let active
  ctx.cleanup(()=>{ active?.abort(); pre.textContent='' })
  const toggle = button('查看正文',async()=>{
    if (active) {
      active.abort()
      active=null
      pre.textContent=''
      pre.hidden=true
      decision.hidden=true
      toggle.textContent='查看正文'
      return
    }
    active=new AbortController()
    const {signal} = active
    toggle.textContent='收起正文'
    try {
      const data=await ctx.api(path+'/manuscripts/'+m.revisionNo,{signal})
      if (!ctx.current() || signal.aborted) return
      if (data.videoId!==v.videoId || data.revisionNo!==m.revisionNo || data.version!==v.version)
        throw Error('稿件版本已变化，请刷新。')
      pre.textContent=data.contentMarkdown
      pre.hidden=false
      decision.hidden=false
    } catch (error) {
      if (signal.aborted || !ctx.current()) return
      active=null
      toggle.textContent='查看正文'
      ctx.report(error)
    }
  })
  return line(row(el('span',{},'第 '+m.revisionNo+' 版'),person(m.authorPersonId,m),
    badge(({submitted:'已提交',approved:'已通过',returned:'待改稿',draft:'待改稿'})[m.reviewStatus]??'已替代'),toggle),
    m.returnReason && el('p',{class:'reason'},'修改意见 · '+m.returnReason),pre,decision)
}

export function manuscripts(ctx,editable=false) {
  const v=ctx.video,path='/videos/'+v.videoId
  return section('稿件 · '+v.manuscripts.length+' 版',
    can(v,'manuscript.review') && muted('展开正文，核对后再通过或退回。'),
    v.manuscripts.length ? v.manuscripts.map(m=>revision(ctx,v,path,m)) : muted('暂无稿件'),
    editable && can(v,'manuscript.write') && fold('修改稿件',form(ctx,'提交新版本',[manuscript()],
      b=>ctx.write(path+'/manuscripts',{version:v.version,...b}))))
}
