import {errorTip} from '../api-client.mjs'
import {el,field,fold,muted,row,form,can,section,status,button,command,action,select,person} from '../ui.mjs'
import {access,aliHint,aliLink} from './delivery.mjs'

export const deliver = v=>can(v,'handoff.submit') || can(v,'handoff.repair')
const link = (name,text='网盘分享内容',required=true)=>{
  const hint=muted(aliHint)
  hint.hidden=true
  const entry=field(name,text,'password',{
    required,autocomplete:'off',spellcheck:'false',autocorrect:'off',autocapitalize:'none',
    placeholder:'粘贴一条 https:// 分享内容，提交后清空',
    oninput:e=>{hint.hidden=!aliLink(e.currentTarget.value)}
  })
  entry.append(hint)
  return entry
}
const rawVersion = v=>v.handoff?.rawVersion ?? 0
function validateText(text) {
  if (!text.trim() || text.length>8192) throw Error('分享内容须为 1 至 8192 个字符。')
}
function clearInputs(node) {
  for (const input of node.querySelectorAll('input[type=password]')) input.value=''
  for (const input of node.querySelectorAll('input[type=checkbox]')) input.checked=false
}

export function sameScene(rows) {
  const sets=new Map()
  for(const v of rows) {
    const session=v.production?.shootSession
    if(!deliver(v)||(!session&&!v.shootAt))continue
    const key=JSON.stringify([v.projectId,v.businessLine,v.accountId,v.destinationId,v.assignedShooterId,
      v.assignedEditorId,session??null,v.shootAt??v.businessDate])
    const group=sets.get(key)??[]
    group.push(v)
    sets.set(key,group)
  }
  return [...sets.values()].filter(group=>group.length>=2)
}
const check=(name,text)=>el('label',{class:'check'},el('input',{type:'checkbox',name}),text)
const sensitiveRepair=v=>v.handoff && v.handoff.status!=='rejected'
const replaceKey=v=>'replace-'+v.videoId
const permission=v=>check(replaceKey(v),'确认替换原片 v'+rawVersion(v)+'，旧链接及接收失效')

export function batch(ctx,rows) {
  const state = ctx.state.batch ??= {page:0,results:[]}
  const box = fold('批量交接',muted('每页最多 50 部，只提交本页填写的作品。换页或提交后清空输入。'))
  if(rows.some(v=>v.handoff)) box.append(el('p',{class:'reason'},
    '标有“补链”的作品已交过原片。重新提交会作废旧链接和接收记录，剪辑需重新接收。无需更换的请留空。'))
  box.open=true
  const content = el('div'),groups=sameScene(rows)
  const mode=el('div',{class:'segmented'})
  const show=shared=>{state.shared=shared;render(0)}
  mode.append(action('separate','分别填写',()=>show(false)),action('shared','同场共用链接',()=>show(true)))
  box.append(mode,content)
  box.addEventListener('toggle',()=>{ if (!box.open) clearInputs(box) })
  function render(page) {
    clearInputs(content)
    state.page = page
    for(const node of mode.children)node.setAttribute('aria-pressed',String((node.dataset.action==='shared')===!!state.shared))
    const start = page*50,visible=rows.slice(start,start+50)
    const results = el('ol',{class:'batch-results'},state.results.map(r=>
      el('li',{class:r.ok ? 'good' : 'bad'},r.videoId+' · '+r.text)))
    async function submit(filled){
      const rejected = new Map()
      const items = filled.filter(({videoId,rawVersion,shareText})=>{
        if (shareText.length>8192 || new TextEncoder().encode(JSON.stringify({rawVersion,shareText})).length>16384) {
          rejected.set(videoId,{videoId,ok:false,error:'BODY_TOO_LARGE'})
          return false
        }
        return true
      })
      let results
      try {
        const data = items.length ? await ctx.write('/handoffs/batch',{items},'POST',state.retryKey ??= crypto.randomUUID()) :
          {results:[]}
        if (!ctx.current()) return
        results=data.results
        if (!Array.isArray(results) || results.length!==items.length ||
            results.some((r,i)=>r.videoId!==items[i].videoId || typeof r.ok!=='boolean' ||
              r.ok && r.rawVersion!==items[i].rawVersion+1))
          throw Object.assign(Error('提交状态未知，请刷新核对版本。'),{status:0})
      } catch (error) {
        if (!ctx.current()) return
        if (![0,503].includes(error.status)) state.retryKey=null
        state.results = filled.map(({videoId})=>({videoId,ok:false,
          text:errorTip(rejected.get(videoId)?.error ?? error.code,error.status)}))
        if (![0,401,403,409,503].includes(error.status)) render(page)
        throw error
      }
      state.retryKey=null
      const outcomes = new Map(results.map(r=>[r.videoId,r]))
      results = filled.map(({videoId})=>rejected.get(videoId) ?? outcomes.get(videoId))
      state.results = results.map(r=>({videoId:r.videoId,ok:r.ok,
        text:r.ok ? '已交接 v'+r.rawVersion : '未交接 · '+errorTip(r.error)}))
      const failed = results.filter(r=>!r.ok).length
      // No write was accepted in a validation-only failure. Preserve the rest of the page.
      const stay = results.every(r=>!r.ok && ['HTTPS_REQUIRED','INVALID_SHARE','INVALID_BODY','BODY_TOO_LARGE'].includes(r.error))
      if (stay) render(page)
      return ctx.result('已交接 '+(results.length-failed)+' 部，未交接 '+failed+' 部。',failed>0,stay)
    }
    if(state.shared){
      const selectScene=select('scene',groups.map(([v,...rest],i)=>[i,[v.production?.shootSession,v.shootAt?.replace('T',' ')??v.businessDate,
        v.label,(rest.length+1)+' 部'].filter(Boolean).join(' · ')]),state.scene??0,e=>{
        state.scene=Number(e.target.value)
        render(0)
      })
      selectScene.setAttribute('aria-label','选择同一拍摄场次')
      const group=groups[state.scene]??groups[0]
      if(!group) {
        content.replaceChildren(results,muted('当前没有同场作品。建卡时填写相同的拍摄场次或时间，并核对项目、账号、IP、拍摄和剪辑一致。'))
        return
      }
      const targets=group.map(v=>el('div',{class:'scene-item'},
        check('pick-'+v.videoId,[el('strong',{},v.topicTitle),muted(v.videoId+' · '+(v.handoff?'补链 v'+rawVersion(v):'首次交片'))]),
        v.handoff && permission(v)))
      const shared=form(ctx,'确认并逐片交接',[
        muted('请逐一勾选同场作品。一个分享应只包含本场素材，提交后由指定剪辑逐片接收。'),
        row(person(group[0].assignedShooterId,group[0],'拍摄 · '),person(group[0].assignedEditorId,group[0],'剪辑 · ')),
        targets,link('common','本场网盘分享内容',false)
      ],async(values,target)=>{
        clearInputs(target)
        const selected=group.filter(v=>values['pick-'+v.videoId])
        if(!selected.length||selected.length>50)throw Error('请确认 1 至 50 部同场作品。')
        if(selected.some(v=>v.handoff&&!values[replaceKey(v)]))throw Error('请逐片确认需要替换的旧链接。分享内容已清空。')
        validateText(values.common)
        return submit(selected.map(v=>({videoId:v.videoId,rawVersion:rawVersion(v),shareText:values.common,
          sceneAnchor:selected[0].videoId,...v.handoff&&{replaceConfirmed:true}})))
      })
      shared.autocomplete='off'
      shared.dataset.action='shared-submit'
      content.replaceChildren(results,selectScene,shared)
      return
    }
    const fields = visible.map(v=>{
      const result = state.results.find(r=>r.videoId===v.videoId)
      const input=link(v.videoId,(v.handoff?'补链 · ':'')+v.videoId+' · '+v.topicTitle+' · v'+rawVersion(v)+
        (result ? result.ok ? ' · 已交接' : ' · 请核对' : ''),false)
      return sensitiveRepair(v)?el('div',{class:'scene-item'},input,permission(v)):input
    })
    const send = form(ctx,'逐片提交',fields,async (values,target)=>{
      clearInputs(target)
      const chosen=visible.filter(v=>values[v.videoId]?.trim())
      if (!chosen.length) throw Error('请至少填写一片。')
      if(chosen.some(v=>sensitiveRepair(v)&&!values[replaceKey(v)]))throw Error('请逐片确认需要替换的旧链接。分享内容已清空。')
      return submit(chosen.map(v=>({videoId:v.videoId,shareText:values[v.videoId],rawVersion:rawVersion(v)})))
    })
    send.dataset.action='batch-submit'
    send.autocomplete='off'
    content.replaceChildren(row(page>0 && button('上一页',()=>render(page-1)),
      muted('第 '+(page+1)+' / '+Math.ceil(rows.length/50)+' 页'),
      start+50<rows.length && button('下一页',()=>render(page+1))),results,send)
  }
  ctx.cleanup(()=>clearInputs(box))
  document.addEventListener('visibilitychange',()=>{ if (document.hidden) clearInputs(box) },{signal:ctx.signal})
  render(Math.max(0,Math.min(state.page,Math.ceil(rows.length/50)-1)))
  return box
}

export function handoffPanel(ctx,v) {
  const path='/videos/'+v.videoId,{handoff}=v
  const details=section('原片交接',row(status(handoff?.status),handoff && muted('第 '+handoff.rawVersion+' 版')))
  ctx.cleanup(()=>clearInputs(details))
  document.addEventListener('visibilitychange',()=>{ if (document.hidden) clearInputs(details) },{signal:ctx.signal})
  if(handoff?.returnReason)details.append(el('p',{class:'reason'},'退回原因 · '+handoff.returnReason))
  if (deliver(v)) {
    const single = form(ctx,handoff ? '补链并作废旧接收' : '交接原片',[link('shareText'),sensitiveRepair(v)&&permission(v)],async (b,target)=>{
      clearInputs(target)
      validateText(b.shareText)
      if(sensitiveRepair(v)&&!b[replaceKey(v)])throw Error('请确认要替换旧链接。分享内容已清空。')
      delete b[replaceKey(v)]
      if (/http:\/\//i.test(b.shareText)) throw Error(errorTip('HTTPS_REQUIRED'))
      const retry = ctx.state.retry
      const key = retry?.path===path && retry.version===rawVersion(v) ? retry.key : crypto.randomUUID()
      try { return await ctx.write(path+'/handoffs',{rawVersion:rawVersion(v),...b},'POST',key) }
      catch (error) {
        if (ctx.current()) ctx.state.retry = [0,503].includes(error.status) ? {path,key,version:rawVersion(v)} : null
        throw error
      }
    })
    single.autocomplete='off'
    details.append(single)
  }
  if (handoff?.status==='accepted' && v.assignedEditorId===ctx.me.personId && can(v,'handoff.access'))
    details.append(access(ctx,v,path))
  if (can(v,'handoff.accept')) details.append(command(ctx,'接收第 '+handoff.rawVersion+' 版',
    path+'/handoffs/'+handoff.handoffId+'/accept',{rawVersion:handoff.rawVersion}))
  if(can(v,'handoff.reject')) details.append(fold('链接打不开或缺素材？',form(ctx,'退回补链',[
    field('reason','哪里需要补充？','textarea',{maxlength:300,placeholder:'例如，文件夹里缺第二段口播。请勿填写链接或提取码。'})
  ],b=>ctx.write(path+'/handoffs/'+handoff.handoffId+'/reject',{rawVersion:handoff.rawVersion,reason:b.reason}))))
  if(!handoff&&!deliver(v))details.append(muted(v.manuscriptRequired && v.latestManuscript?.reviewStatus!=='approved' ?
    '审稿通过后，拍摄就能在这里交原片。':'拍摄交片后，指定剪辑可在这里接收。'))
  return details
}
