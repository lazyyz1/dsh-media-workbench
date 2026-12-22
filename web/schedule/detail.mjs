import {el,row,muted,section,choice,select,form,field,can,crew,modes,fold,ip,
  status,stages,badge,label,tabs,crewLine,action} from '../ui.mjs'
import {scope} from '../core/lifecycle.mjs'
import {classify} from '../core/workflow-stage.mjs'
import {slot,minutes,clock,overlaps} from '../core/calendar.mjs'
import {videoLink} from '../core/route.mjs'
import {hasStudio} from '../core/tasks.mjs'
import {intake} from './intake.mjs'
import {dossier} from '../components/dossier.mjs'
import {manuscripts} from '../components/manuscript.mjs'
import {receipts} from '../studio/review.mjs'
import {handoffPanel} from './handoff.mjs'
import {history as productionHistory} from './history.mjs'

const optional=value=>({value,required:false})
function create(ctx,existing=false) {
  const scopes = ctx.scopes.filter(s=>can(s,'video.create'))
  const scopeSelect = select('scope',scopes.map((s,i)=>[i,[s.projectId,s.businessLine,s.accountId].join(' / ')]))
  const node=form(ctx,existing?'给已有原片领号':'创建现场拍摄任务',[
    muted(existing?'已拍好的原片不必重新排拍。指定原拍摄人和剪辑后，原拍摄人在自己的工作台提交网盘分享。':
      '用于活动、会议或临时拍摄。创建后直接交给拍摄，不需要审稿。普通口播请用“导入稿件”。'),
    label('项目 / 业务线 / 账号',scopeSelect),
    choice('destinationId','IP 目录',ip,ctx.state.destination),...crew(ctx,scopes,scopeSelect),
    field('shootAt',existing?'原片拍摄时间（可留空）':'拍摄时间（可留空）','datetime-local',{required:false}),
    field('shootSession','拍摄场次（选填）','text',{maxlength:36,required:false,placeholder:'如，周三公开课。同场交片时使用。'})
  ],async ({scope,...data})=>{
    const {projectId,businessLine,accountId} = scopes[scope]
    if (!data.assignedReviewerId) delete data.assignedReviewerId
    if(!data.shootAt)delete data.shootAt
    data.shootSession=data.shootSession.trim()
    if(!data.shootSession)delete data.shootSession
    const result = await ctx.write('/videos',{...data,projectId,businessLine,accountId,manuscriptRequired:false,
      ...existing && {existingFootage:true}})
    if (!ctx.current()) return
    ctx.state.id = result.videoId
    ctx.state.detailTab=existing?'handoff':'overview'
    Object.assign(ctx.state,{destination:data.destinationId,project:'',stage:'',search:'',mine:false,activeOnly:false,includeReceive:false,view:'catalog'})
    return '已创建 '+result.videoId+(existing?'，请原拍摄人交接原片。':'')
  })
  node.dataset.action='create-video'
  return node
}

function overview(ctx,v) {
  const panel=section('分工与时间',crewLine(v),
    v.production?.existingFootage && badge('已有原片'),
    v.production?.shootSession && row('拍摄场次',v.production.shootSession),
    row(muted('拍摄'),v.shootAt?.replace('T',' ')||'时间待定'),
    row(muted('开剪'),v.scheduledDate,slot(v)),row(muted('交期'),v.due?.replace('T',' ') ?? '未设置'),
    v.latestCut && row(stages[v.latestCut.stage]+' v'+v.latestCut.cutNo,status(v.latestCut.status),
      muted(v.latestCut.transcript ? '已绑定文字稿' : '暂无文字稿')))
  if (!can(v,'schedule.write')) return panel
  const end=field('end','结束','time',optional(v.editWindowEndMin===1440 ? '' : clock(v.editWindowEndMin)))
  const midnight=el('input',{type:'checkbox',name:'midnight',checked:v.editWindowEndMin===1440})
  const update=()=>{ end.querySelector('input').disabled=midnight.checked }
  midnight.onchange=update
  update()
  const editor=form(ctx,'保存排期',[
    field('shootAt','拍摄时间','datetime-local',optional(v.shootAt)),
    field('scheduledDate','开剪日期','date',optional(v.scheduledDate)),
    field('start','开剪','time',optional(clock(v.editWindowStartMin))),end,
    el('label',{class:'check'},midnight,'结束于当日 24:00'),
    field('due','交期','datetime-local',optional(v.due))
  ],b=>{
    const start=minutes(b.start),finish=b.midnight ? 1440 : minutes(b.end)
    if ((start==null)!==(finish==null) || start!=null && (!b.scheduledDate || finish<=start))
      throw Error('请填写完整的开剪日期和有效时段，或同时留空起止时间。')
    if(b.shootAt && b.scheduledDate && (b.scheduledDate<b.shootAt.slice(0,10) ||
      b.start && b.scheduledDate+'T'+b.start<b.shootAt))throw Error('开剪时间不能早于拍摄时间。')
    if(b.due && b.shootAt && b.due<b.shootAt)throw Error('交片时间不能早于拍摄时间。')
    if (ctx.videos.some(other=>other.videoId!==v.videoId && other.assignedEditorId===v.assignedEditorId &&
      other.archiveStatus==='active' && other.scheduledDate===b.scheduledDate &&
      overlaps(start,finish,other.editWindowStartMin,other.editWindowEndMin))) throw Error('同一剪辑的时段冲突，请重新选择。')
    return ctx.write('/videos/'+v.videoId+'/schedule',{version:v.version,shootAt:b.shootAt||null,scheduledDate:b.scheduledDate || null,
      editWindowStartMin:start,editWindowEndMin:finish,due:b.due || null},'PATCH')
  })
  editor.dataset.action='schedule'
  panel.append(editor)
  return panel
}
function publishing(ctx,v) {
  const details=el('section'),path='/videos/'+v.videoId,{version}=v
  details.append(el('h3',{},'账号发布 · '+modes[v.publishPolicyMode]))
  if (can(v,'policy.write')) details.append(fold('调整新任务策略',form(ctx,'更新策略',[
    choice('publishPolicyMode','领发策略',Object.entries(modes),v.publishPolicyMode)
  ],b=>ctx.write(path+'/publish-policy',{version,...b},'PATCH'))))
  if (v.publishTasks.length) details.append(receipts(ctx,v))
  if (!v.publishTasks.length) details.append(muted('暂无发布任务'))
  if (v.publishAccounts.length && can(v,'publish.create')) details.append(form(ctx,'新增发布任务',[
    choice('account','平台 / 账号',v.publishAccounts.map((a,i)=>[i,a.platform+' / '+a.accountId]))
  ],b=>{
    const {platform,accountId} = v.publishAccounts[b.account]
    return ctx.write(path+'/publish-tasks',{platform,accountId,approvalId:v.latestCut.approval.approvalId})
  }))
  return details
}


export function drawer(ctx,root) {
  let local,dialog
  function close() {
    local?.dispose()
    dialog?.close()
    dialog?.remove()
    dialog=null
    delete ctx.state.id
    delete ctx.state.detailTab
    delete ctx.state.batch
    delete ctx.state.remixId
    if (location.hash) history.replaceState(null,'',location.pathname)
    for (const card of root.querySelectorAll('[data-video-id]')) card.setAttribute('aria-pressed','false')
  }
  ctx.cleanup(()=>dialog?.close())
  function open(title,render) {
    if (dialog) close()
    local=scope(ctx)
    dialog=el('dialog',{class:'drawer','aria-label':title,oncancel:e=>{e.preventDefault();close()}},
      el('div',{class:'drawer-head'},el('h2',{},title),action('close','关闭',close)),
      el('div',{class:'drawer-notice',role:'status'}),render(local))
    root.append(dialog)
    dialog.showModal()
  }
  function detail(v) {
    const stage=classify(v)
    const readOnly=['archive','warning'].includes(stage.key)
    const view=readOnly ? {...v,allowedActions:[],publishTasks:v.publishTasks.map(task=>({...task,allowedActions:[]}))} : v
    open(v.topicTitle,local=>el('div',{class:'detail'},row(muted(v.videoId),badge(stage.text,stage.key),
      hasStudio(ctx.me) && (v.latestCut || can(v,'cut.upload')) && el('a',{href:videoLink(v.videoId)},can(v,'cut.upload')?'交剪辑版 →':'进入审片台 →')),crewLine(v),
      tabs(local,'detailTab',{
        overview:['时间安排',c=>overview(c,view)],handoff:['原片交接',c=>handoffPanel(c,v.latestCut?.rawBindingStatus==='stale' ? v : view)],
        manuscripts:['稿件',c=>manuscripts(c,!readOnly)],publishing:['发布安排',c=>publishing(c,view)],
        dossier:['作品档案',c=>dossier(c,view)],history:['制作记录',c=>productionHistory(c,view)]
      })))
  }
  return {close,open,detail,create:()=>open('现场即拍',create),
    existing:()=>open('已有原片',local=>create(local,true)),intake:()=>open('导入稿件',intake)}
}
