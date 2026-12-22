import {el,row,action,muted,person,can} from '../ui.mjs'
import {classify,mine} from '../core/workflow-stage.mjs'
import {roleHome,priority,eventsFor,inProgress} from '../core/tasks.mjs'
import {formatPerson} from '../core/people.mjs'
import {icon} from '../components/icon.mjs'
import {catalog,tile,stepButton,historyList,eventOwner} from './views.mjs'
import {today} from '../core/calendar.mjs'
import {breakdown} from '../ads/insights.mjs'
import {money,metrics} from '../core/metrics.mjs'

const later=(a,b)=>priority(a).localeCompare(priority(b))
const head=(glyph,title,extra)=>el('div',{class:'home-head'},el('h2',{},icon(glyph,18),title),extra)
const empty=text=>el('p',{class:'rest'},text)
export function dayText(){
  const d=new Date(Date.now()+28800000)
  return (d.getUTCMonth()+1)+'月'+d.getUTCDate()+'日　星期'+'日一二三四五六'[d.getUTCDay()]
}
export function summary(ctx,rows,panel,go,view) {
  const home=roleHome(ctx.me), own=rows.filter(v=>mine(v,ctx.me.personId))
  const production=can(ctx,'video.create')
  const lens=home.key==='shoot' ? [['shoot','待拍摄'],['receive','等接收'],['edit','已交接'],['release','已定稿']] :
    home.key==='edit' ? [['receive','待接收'],['edit','剪辑中'],['review','等审片'],['release','待发布']] :
    [['draft','待审稿'],['shoot','待拍摄'],['edit','剪辑中'],['review','待审片'],['release','待发布']]
  const summary=el('div',{class:'runway'+(lens.length===4?' personal':'')})
  if (production) summary.append(action('intake',[icon('upload',27),el('span',{},el('strong',{},'导入稿件'),el('small',{},'拖入文件或粘贴多篇口播稿')),icon('arrow',18)],panel.intake,'lead'))
  else if (home.key!=='library') summary.append(action('personal',[icon(home.key,23),el('span',{},el('strong',{},own.length+' 项待处理'),el('small',{},'只看我的待办')),icon('arrow')],()=>{
    ctx.state.mine=true
    go(home.key==='ops'?'catalog':'home',true)
  },'lead'))
  const active=rows.filter(v=>inProgress(v))
  for (const [key,label] of lens) {
    const all=key==='release' && home.key==='shoot' ? rows : active
    const count=all.filter(v=>classify(v).key===key || key==='edit' && !['edit','shoot'].includes(home.key) && classify(v).key==='receive').length
    const bar=el('progress',{value:count,max:Math.max(1,all.length),'aria-label':label})
    const node=action('stage-'+key,[el('span',{},icon(key),label),el('strong',{},count),bar],()=>{
      ctx.state.stage=ctx.state.stage===key?'':key
      ctx.state.activeOnly=!!ctx.state.stage && all===active
      ctx.state.includeReceive=!!ctx.state.stage && key==='edit' && !['edit','shoot'].includes(home.key)
      go('catalog',true)
    },'stat')
    node.dataset.tone=key
    node.setAttribute('aria-pressed',String(view==='catalog' && ctx.state.stage===key))
    summary.append(node)
  }
  return summary
}

function tasks(ctx,rows,go) {
  const mineNow=rows.filter(v=>mine(v,ctx.me.personId)).sort(later)
  const list=mineNow.map(v=>el('div',{class:'todo','data-video-id':v.videoId,'aria-pressed':String(ctx.state.id===v.videoId)},
    tile(ctx,v),action('detail',[el('strong',{},v.topicTitle),muted(classify(v).text+' · '+v.label+' · '+v.videoId)],()=>ctx.select(v.videoId),'link-title'),stepButton(ctx,v)))
  return el('section',{},head('home','我的待办',action('tasks',[mineNow.length+' 项',icon('arrow',14)],()=>{ctx.state.mine=true;go('catalog',true)},'quiet')),
    list.length ? list.slice(0,7) : empty('暂时没有需要你处理的作品。'))
}
function loadByCrew(rows) {
  const people=new Map()
  for(const v of rows.filter(inProgress)){
    const key=classify(v).key
    if (!['shoot','edit','receive'].includes(key)) continue
    const id=key==='shoot' ? v.assignedShooterId : v.assignedEditorId
    if(!id) continue
    const name=formatPerson(id,v.personLabels)
    // Do not borrow labels from another record for a historical assignment.
    const tag=JSON.stringify([id,name])
    const person=people.get(tag)??{name,shoot:0,receive:0,edit:0}
    person[key]++
    people.set(tag,person)
  }
  return [...people.values()].map(({name,shoot,receive,edit})=>el('div',{class:'person-load'},el('span',{class:'avatar'},name.slice(0,1)),
    el('div',{},el('strong',{},name),muted([shoot&&shoot+' 待拍',receive&&receive+' 待接',edit&&edit+' 在剪'].filter(Boolean).join(' · '))),
    el('strong',{},shoot+receive+edit)))
}
function agenda(ctx,rows,go) {
  const items=rows.filter(inProgress).flatMap(v=>eventsFor(v).filter(e=>e.day>=today()&&e.label!=='已发布').map(e=>({...e,v})))
  items.sort((a,b)=>(a.day+a.when).localeCompare(b.day+b.when))
  return el('section',{},head('calendar','近期安排',action('open-week','看周排期',()=>go('calendar'),'quiet')),
    items.length ? items.slice(0,5).map(({v,day,label,when,tone})=>el('div',{class:'agenda','data-tone':tone},
      el('span',{},day===today()?'今天':day.slice(5),el('strong',{},when)),
      action('event',[el('strong',{},v.topicTitle),eventOwner(v,label,label+' · ')],
        ()=>ctx.select(v.videoId),'link-title'))) : empty('近期还没排时间。可以在制作管理里安排拍摄和交片。'))
}
function adSummary(ctx,ideas,eligible){
  if(!ctx.me.canViewFunds||!ctx.me.navigation.includes('funds'))return null
  const content=empty('正在读今日投流数据…')
  ctx.api('/imports/ad-candidates').then(({snapshots})=>{
    if(!ctx.current() || !content.isConnected)return
    const {values,counts}=metrics(snapshots,[],today(),today())
    const best=breakdown(snapshots,today(),today()).items.filter(x=>x.adds>0 && eligible.has(x.id))
      .sort((a,b)=>b.adds-a.adds)[0]
    if(best){
      const v=eligible.get(best.id)
      const hint=el('div',{class:'idea-proof'},el('strong',{},'今日添加最多 · '+best.adds+' 人'),
        muted('按已确认的单片日报合计，跨计划未去重。'))
      const next=el('div',{class:'todo'},tile(ctx,v),action('reference',[el('strong',{},v.topicTitle),
        muted('查看这条作品的效果和创作记录')],()=>ctx.select(v.videoId,'dossier'),'link-title'),icon('arrow',15))
      ideas.replaceChildren(ideas.firstChild,next,hint,
        action('remix','用这条做新稿',()=>{ctx.state.remixId=v.videoId;ctx.select(v.videoId,'dossier')},'primary'))
    }
    content.className='ad-today'
    content.replaceChildren(el('span',{},'现金消耗',el('strong',{},money(values.cashSpendFen.value))),
      el('span',{},'平台添加',el('strong',{},values.platformAddUsers.value==null?'—':values.platformAddUsers.value+' 人')),
      muted('已确认的单片日报 · 跨计划未去重'+(counts.candidate?' · '+counts.candidate+' 条待核对':'')))
  }).catch(()=>{if(ctx.current())content.textContent='暂时读不到投流数据，请稍后刷新。'})
  return el('section',{},head('chart','今日投流',el('a',{href:'/media/ads'},'查看效果')),content)
}
export function home(ctx,rows,go){
  const role=roleHome(ctx.me).key
  if(role!=='boss') {
    const active=rows.filter(v=>!['archive','warning'].includes(classify(v).key))
    const own=active.filter(v=>mine(v,ctx.me.personId)).sort(later)
    const other=active.filter(v=>!mine(v,ctx.me.personId))
    const first=own[0]
    return el('div',{class:'work-list'},first && el('div',{class:'next-up'},el('strong',{},'接下来'),el('span',{},first.topicTitle),stepButton(ctx,first)),
      head('home','工作清单',muted(own.length+' 项待处理')),active.length ? catalog(ctx,[...own,...other]) : empty('当前没有分给你的任务。'),
      historyList(ctx,rows))
  }
  const people=loadByCrew(rows)
  const eligible=rows.filter(v=>classify(v).key==='release' && (can(v,'brief.preview')||can(v,'remake.submit')))
  const recent=eligible.slice(0,3)
  const ideas=el('section',{},head('book','下一条拍什么',action('library','看作品库',()=>go('catalog'),'quiet')),
    recent.length ? recent.map(v=>el('div',{class:'todo'},tile(ctx,v),action('reference',
      [el('strong',{},v.topicTitle),muted('打开档案，查看效果与二创记录')],()=>ctx.select(v.videoId,'dossier'),'link-title'),icon('arrow',15))) :
      empty('定稿后，可以从这里回看作品，挑一条当新稿的参考。'))
  return el('div',{class:'home-grid'},
    el('div',{},tasks(ctx,rows,go),el('section',{},head('team','拍剪分工',action('staff','制作管理',()=>go('board'),'quiet')),
      people.length ? el('div',{class:'staff'},people):empty('暂时没有在拍或在剪的作品。')),historyList(ctx,rows)),
    el('div',{},ideas,adSummary(ctx,ideas,new Map(eligible.filter(v=>v.canViewFunds && can(v,'remake.submit')).map(v=>[v.videoId,v]))),agenda(ctx,rows,go)))
}
