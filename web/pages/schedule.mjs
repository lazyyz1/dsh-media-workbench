import {el,muted,action,can,ip,select} from '../ui.mjs'
import {classify,lanes,mine} from '../core/workflow-stage.mjs'
import {roleHome,inProgress} from '../core/tasks.mjs'
import {board,catalog,calendar} from '../schedule/views.mjs'
import {home,summary,dayText} from '../schedule/home.mjs'
import {drawer} from '../schedule/detail.mjs'
import {batch,deliver} from '../schedule/handoff.mjs'
import {icon} from '../components/icon.mjs'
import {productionSummary} from '../schedule/history.mjs'
import {planning} from '../schedule/planning.mjs'
import {week,today} from '../core/calendar.mjs'

export function schedule(ctx) {
  const {videos,state,me}=ctx
  const role=roleHome(me)
  const personal=['shoot','edit','crew','review'].includes(role.key)
  const first=role.key==='ops'?'board':role.key==='library'?'catalog':'home'
  state.view??=first
  state.offset??=0
  const root=el('div',{class:'schedule'})
  const panel=drawer(ctx,root)
  const upper=el('div'),output=el('div'),count=muted(''),heading=el('h1')
  const views=el('div',{class:'subnav',role:'group','aria-label':'拍剪工作区'})
  const own=action('mine','待我处理',()=>{state.mine=!state.mine;render()})
  const search=el('input',{type:'search',name:'search',placeholder:'搜标题或片号', 'aria-label':'搜索片号或主题',
    value:state.search,oninput:e=>{state.search=e.target.value;render()}})
  function filter(key,name,options) {
    const control=select(key,[['',name],...options],state[key],e=>{
      state[key]=e.target.value
      if(key==='stage') state.includeReceive=state.activeOnly=false
      render()
    })
    control.required=false
    control.setAttribute('aria-label',name)
    return control
  }
  const stage=filter('stage','全部阶段',Object.entries({...lanes,edit:'剪辑中',release:'发布与留档',warning:'异常',archive:'已归档'}))
  const projects=[...new Set(videos.map(v=>v.projectId))].map(id=>[id,id])
  const layout={board,catalog,calendar,home}
  const titles={...(first==='home'&&{home:role.title}),board:personal?'团队进度':'制作管理',calendar:'拍剪排期',catalog:'作品库'}
  function go(key,keep=false){
    if(!keep) Object.assign(state,{mine:false,stage:'',includeReceive:false,activeOnly:false})
    if(key!=='calendar'){delete state.weekMode;delete state.weekPerson}
    if(key==='home'&&!keep) {
      Object.assign(state,{search:'',destination:'',project:''})
      search.value=''
      for(const node of tools.querySelectorAll('select'))node.value=''
    }
    state.view=key
    render()
  }
  for(const [key,text] of Object.entries(titles))
    views.append(action(key,[icon(key),text],()=>go(key)))
  let pending=[]
  const openBatch=()=>panel.open('批量交接',local=>batch(local,pending))
  const deliverAll=action('batch',[icon('upload'),'批量交接'],openBatch)
  const filterRow=el('div',{class:'role-filters'},filter('destination','全部 IP',ip),
    projects.length>1 && filter('project','全部项目',projects),stage,role.key!=='library' && own)
  const more=action('filters','筛选',()=>{state.filters=!state.filters;tools.classList.toggle('expanded',!!state.filters);more.setAttribute('aria-expanded',String(!!state.filters))})
  const tools=el('div',{class:'tools'+(state.filters?' expanded':'')},search,more,filterRow)
  const create=can(ctx,'video.create')
  const mast=el('div',{class:'mast'},el('div',{},muted(dayText()),heading),count,deliverAll,
    create && action('existing','已有原片',panel.existing),
    create && action('create',[icon('plus'),'现场即拍 · 领新片号'],panel.create),
    create && action('import-top',[icon('upload'),'导入稿件'],panel.intake,'primary'))
  root.append(views,mast,upper,tools,output)
  function render() {
    if (root.isConnected) panel.close()
    const key=state.view
    heading.textContent=key==='home' && role.key==='boss' ? (me.displayName ? me.displayName+'，':'')+
      (new Date(Date.now()+28800000).getUTCHours()<12?'上午好':new Date(Date.now()+28800000).getUTCHours()<18?'下午好':'晚上好') : titles[key]
    const term=state.search?.trim().toLowerCase()
    const assigned=v=>mine(v,me.personId) || (classify(v).key!=='draft' &&
      [v.assignedShooterId,v.assignedEditorId,v.assignedReviewerId,v.latestCut?.designatedReviewerId].includes(me.personId))
    const base=videos.filter(v=>(!state.destination || v.destinationId===state.destination) &&
      (!state.project || v.projectId===state.project) && (!term || (v.videoId+' '+v.topicTitle).toLowerCase().includes(term)) &&
      (!state.mine || mine(v,me.personId)) && (key!=='home'|| !personal || assigned(v)))
    const filtered=base.filter(v=>(!state.activeOnly || inProgress(v)) && (!state.stage || classify(v).key===state.stage ||
      state.includeReceive && classify(v).key==='receive'))
    const plan=key==='calendar'?planning(ctx,filtered,week(today(),state.offset),render):null
    const rows=plan?.rows??filtered
    pending=rows.filter(deliver)
    deliverAll.hidden=pending.length<2
    count.textContent=key==='home'?'':rows.length+' 条作品'
    stage.value=state.stage??''
    more.textContent=state.stage||state.mine||state.destination||state.project?'已筛选':'筛选'
    if((state.stage||state.mine) && state.filters===undefined){state.filters=true;tools.classList.add('expanded')}
    more.setAttribute('aria-expanded',String(!!state.filters))
    own.setAttribute('aria-pressed',String(!!state.mine))
    for (const node of views.children) node.setAttribute('aria-pressed',String(node.dataset.action===key))
    const showSummary=['home','board'].includes(key)
    const upload=mast.querySelector('[data-action=import-top]')
    if(upload)upload.hidden=showSummary
    upper.replaceChildren(...showSummary?[summary(ctx,base,panel,go,key)]:key==='catalog'?[productionSummary(rows)]:[])
    tools.hidden=key==='home' && !personal && !term && !state.destination && !state.project
    output.dataset.view=key
    output.replaceChildren(layout[key](ctx,rows,key==='home'?go:render,plan))
  }
  render()
  ctx.mounted=()=>{
    if (ctx.video) panel.detail(ctx.video)
    else if (state.batch && (pending.length>1||state.batch.results?.length)) openBatch()
  }
  return root
}
