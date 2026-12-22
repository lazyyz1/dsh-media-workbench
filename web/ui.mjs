import { today } from './core/calendar.mjs'
import { formatPerson } from './core/people.mjs'
import { scope } from './core/lifecycle.mjs'
export function el(tag,attrs={},...children) {
  const node = document.createElement(tag)
  for (const [key,value] of Object.entries(attrs)) {
    if (value==null || value===false) continue
    if (key.startsWith('on')) node.addEventListener(key.slice(2),value)
    else node.setAttribute(key,value===true ? '' : String(value))
  }
  node.append(...children.flat(Infinity).filter(child=>child!=null && child!==false))
  return node
}
export const can = (obj,key)=>obj?.allowedActions?.includes(key)===true
export const row = (...children)=>el('div',{class:'row'},children)
export const line = (...children)=>el('div',{class:'line'},children)
export const muted = text=>el('span',{class:'muted'},text)
export const title = text=>el('h2',{},text)
export const section = (name,...children)=>el('section',{},title(name),children)
export const fold = (name,...children)=>el('details',{},el('summary',{},name),children)
export const button = (text,onclick,kind='')=>el('button',{type:'button',onclick,class:kind},text)
export const badge = (text,kind='')=>el('span',{class:'badge '+kind},text)
export const label = (text,control)=>el('label',{},text,control)
export const field = (name,text,type='text',attrs={})=>label(text,el(type==='textarea' ? 'textarea' : 'input',
  {name,type:type==='textarea' ? null : type,required:true,...attrs}))
export function select(name,options,value,onchange) {
  return el('select',{name,required:true,onchange},options.map(([id,text])=>el('option',{value:id,
    selected:String(id)===String(value)},text)))
}
export const choice = (name,text,options,value)=>label(text,select(name,options,value))
export const ip = [['duanzong_b','段局教培 B 端'],['duanzong_c','天工少年 C 端'],['shanshi_b','山石 IP']]
export const modes = {mixed:'混合领发',editor_publish:'剪辑领发',ops_publish:'运营领发'}
export const stages = {fine_cut:'精剪',rough_cut:'初剪'}
const names = {submitted:'待接收',accepted:'已接收',ready_for_review:'待审片',approved:'已终审',uploaded:'已预留',
  superseded:'历史版',revoked_frozen:'已撤权',frozen_revoked:'已冻结',pending:'待发布',published:'已发布',cancelled:'已取消',
  candidate:'待确认',confirmed:'已确认',conflict_halted:'冲突停账',resolved:'已解决',waived:'已豁免',open:'待处理',
  processing:'处理中',changes_requested:'待返修',rejected:'已拒绝',previewed:'已预览',exported:'已导出',invalidated:'已失效',created:'已派生'}
export function status(value) {
  return badge(names[value] ?? value ?? '待交接',/approved|accepted|published|confirmed|resolved|exported/.test(value) ? 'good' :
    /revoked|halted|invalidated/.test(value) ? 'bad' : /submitted|ready|pending|candidate|open/.test(value) ? 'warn' : '')
}
export const chinaTime = unix=>unix ? new Date(unix+28800000).toISOString().slice(0,16).replace('T',' ') : '—'
export const epoch = date=>Date.parse(date+':00+08:00')
export function form(ctx,action,fields,submit) {
  return el('form',{onsubmit:event=>{
    event.preventDefault()
    const target = event.currentTarget
    const values = Object.fromEntries(new FormData(target))
    for (const input of target.querySelectorAll('input[type=password]')) input.value=''
    if (ctx.current()) ctx.run(()=>submit(values,target),target)
  }},fields,el('button',{class:'primary',type:'submit'},action))
}
export const command = (ctx,text,path,body={},method='POST',confirmText)=>button(text,event=>{
  const target = event.currentTarget
  if (!confirmText || confirm(confirmText)) ctx.run(()=>ctx.write(path,body,method),target)
},confirmText ? 'danger' : '')
export function chooser(ctx) {
  const options = ctx.videos.map(v=>[v.videoId,v.videoId+' · '+v.topicTitle])
  return label('作品',select('video',options,ctx.video?.videoId,event=>ctx.select(event.target.value)))
}
function people(node,items,selected) {
  const placeholder = node.required ? '请选择' : '暂不指定'
  node.replaceChildren(el('option',{value:'',disabled:node.required,selected:true},placeholder),
    ...items.map(({personId,displayName})=>el('option',{value:personId,title:personId},displayName || formatPerson(personId))))
  if (items.some(p=>p.personId===selected)) node.value=selected
}

export function crew(ctx,scopes,scopeControl) {
  const shooter = select('assignedShooterId',[])
  const editor = select('assignedEditorId',[])
  const reviewer = select('assignedReviewerId',[])
  reviewer.required=false
  const note = muted('')
  let active
  async function update() {
    active?.abort()
    active = new AbortController()
    const {signal} = active
    for (const node of [shooter,editor,reviewer]) people(node,[])
    const scope = scopes[scopeControl?.value ?? 0]
    if (!scope) return
    const {projectId,businessLine,accountId} = scope
    note.textContent='正在核验可选成员…'
    try {
      const list = await ctx.api('/projects/'+projectId+'/lines/'+businessLine+'/accounts/'+accountId+'/crew-options',{signal})
      if (signal.aborted || !ctx.current()) return
      if (list.projectId!==projectId || list.businessLine!==businessLine || list.accountId!==accountId) throw Error()
      people(shooter,list.shooters)
      people(editor,list.editors)
      people(reviewer,list.reviewers)
      note.textContent='拍摄和剪辑需要分给不同的人。'
    } catch {
      if (ctx.current() && !signal.aborted) note.textContent='无法读取可选成员，请核对范围和权限后刷新。'
    }
  }
  scopeControl?.addEventListener('change',update)
  update()
  return [field('topicTitle','作品主题'),field('businessDate','建卡日期','date',{value:today()}),
    label('拍摄',shooter),label('剪辑',editor),label('审片人（可稍后指定）',reviewer),note,
    choice('publishPolicyMode','发布策略',Object.entries(modes))]
}

export function reviewerField(ctx,cut,delegate=false) {
  const node = select(delegate ? 'actingReviewerId' : 'designatedReviewerId',[])
  const note = muted('正在核验候选…')
  const videoId = ctx.video.videoId,id = cut.cutVersionId
  const path = '/videos/'+videoId+'/cuts/'+id+(delegate ? '/delegate-options' : '/reviewer-options')
  people(node,[])
  ctx.api(path).then(result=>{
    if (!ctx.current()) return
    if (result.videoId!==videoId || result.cutVersionId!==id) throw Error()
    const rows = delegate ? result.delegates : result.reviewers
    people(node,rows,delegate ? null : ctx.video.assignedReviewerId)
    note.textContent=rows.length ? '' : '暂无符合条件的成员'
  }).catch(error=>{
    if (ctx.current()) note.textContent=error.code==='ASSET_CONFLICT' ? '请等待校验完成后刷新。' : '请核对当前版本与权限后刷新。'
  })
  return el('label',{},delegate ? '代审人' : '审片人',node,note)
}
export const manuscript = ()=>field('contentMarkdown','稿件正文','textarea',{placeholder:'标题：作品标题\n口播：正文内容'})
export function taskRow(ctx,task) {
  const {taskId,version} = task
  return row(el('strong',{},task.platform+' / '+task.accountId),status(task.status),muted(modes[task.publishPolicyMode]),
    task.assignedPublisherId && person(task.assignedPublisherId,task,'领发人 '),
    can(task,'publish.claim') && command(ctx,'领取发布','/publish-tasks/'+taskId+'/claim',{version}))
}

export const person=(id,record,prefix='')=>el('span',{title:id},prefix+formatPerson(id,record?.personLabels))
export const reviewer=(v,cut=v.latestCut)=>cut?.designatedReviewerId ?
  person(cut.designatedReviewerId,cut,'本版审片 · ') : person(v.assignedReviewerId,v,'审 · ')
export const crewLine=(v,cut)=>row(person(v.assignedShooterId,v,'拍 · '),person(v.assignedEditorId,v,'剪 · '),
  reviewer(v,cut))
export function action(id,text,onclick,kind='') {
  const node=button(text,onclick,kind)
  node.dataset.action=id
  return node
}
export function tabs(ctx,key,items,connect) {
  const strip=el('div',{class:'tabs',role:'group','aria-label':'切换工作区'})
  const panel=el('div',{class:'panel'})
  let active
  function show(name) {
    if (!ctx.current() || panel.dataset.panel===name) return
    active?.dispose()
    active=scope(ctx)
    ctx.state[key]=name
    for (const node of strip.children) node.setAttribute('aria-pressed',String(node.dataset.action===name))
    panel.dataset.panel=name
    panel.replaceChildren(items[name][1](active))
    panel.scrollTop=0
  }
  for (const [name,[text]] of Object.entries(items)) strip.append(action(name,text,()=>show(name)))
  connect?.(show)
  show(Object.hasOwn(items,ctx.state[key]) ? ctx.state[key] : Object.keys(items)[0])
  return el('div',{class:'workspace'},strip,panel)
}
