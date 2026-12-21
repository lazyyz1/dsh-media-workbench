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
  previewed:'已预览',exported:'已导出',invalidated:'已失效',created:'已派生'}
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
    ctx.run(()=>submit(values,target),target)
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
export const crew = ()=>[field('topicTitle','作品主题'),field('businessDate','业务日期','date'),
  field('assignedShooterId','拍摄员工 ID'),field('assignedEditorId','剪辑员工 ID'),
  field('assignedReviewerId','审片员工 ID（可选）','text',{required:false}),
  choice('publishPolicyMode','发布策略',Object.entries(modes))]
export const manuscript = ()=>field('contentMarkdown','稿件正文','textarea',{placeholder:'标题：作品标题\n口播：正文内容'})
export function taskRow(ctx,task) {
  const {taskId,version} = task
  return row(el('strong',{},task.platform+' / '+task.accountId),status(task.status),muted(modes[task.publishPolicyMode]),
    task.assignedPublisherId && muted('领发人 '+task.assignedPublisherId),
    can(task,'publish.claim') && command(ctx,'领取发布','/publish-tasks/'+taskId+'/claim',{version}))
}
