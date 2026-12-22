import {el,action,muted,section,field,form,fold,can,choice} from '../ui.mjs'
import {money,total,metrics} from '../core/metrics.mjs'
import {today} from '../core/calendar.mjs'
import {thumbnail} from '../components/thumbnail.mjs'
import {icon} from '../components/icon.mjs'
import {picture,reportError} from './imports.mjs'

const pretty=n=>n==null?'—':n.toLocaleString('zh-CN')
const daily=(r,a,b)=>r.businessDate>=a && r.businessDate<=b && r.stagingStatus==='confirmed' &&
  r.windowKind==='daily' && r.attributionLevel==='exact_video' && !!r.videoId
export function cashPerAdd(rows){
  if(!rows.length || rows.some(r=>r.financial?.direction!=='debit'))return null
  const cash=total(rows.map(r=>r.financial.cashSpendFen)).value
  const adds=total(rows.map(r=>r.platformAddUsers)).value
  if(cash==null || !adds)return null
  return Number((2n*BigInt(cash)+BigInt(adds))/(2n*BigInt(adds)))
}
export function breakdown(rows,start,finish){
  const known=rows.filter(r=>daily(r,start,finish))
  const collect=group=>{
    const f=k=>total(group.map(r=>r[k])).value
    const adds=f('platformAddUsers'),clicks=f('clickUsers')
    return {adds,clicks,plays:f('totalPlays'),paid:f('paidPlays'),organic:f('organicPlays'),cost:cashPerAdd(group),
      complete:f('playCompleteCount'),three:f('play3sCount'),
      rate:clicks>0 && adds!=null && adds<=clicks ? (adds*100/clicks).toFixed(1)+'%' : '—'}
  }
  const grouped=Map.groupBy(known,r=>r.videoId)
  return {...collect(known),count:known.length,items:[...grouped].map(([id,group])=>({id,...collect(group)}))}
}
export function rank(ctx,stats,videoMode=false){
  const labels=videoMode ? {plays:'总播放',organic:'自然播放',paid:'付费播放',complete:'播完次数'} :
    {adds:'添加人数',clicks:'点击人数',cost:'每人现金成本'}
  const choices=el('div',{class:'segmented'}),list=el('div',{class:'ranks'})
  const films=new Map(ctx.videos.map(v=>[v.videoId,v]))
  function draw(key){
    for (const b of choices.children)b.setAttribute('aria-pressed',String(b.dataset.action===key))
    const ordered=stats.items.slice().sort((a,b)=>a[key]==null ? (b[key]==null?0:1) :
      b[key]==null?-1:key==='cost'?a[key]-b[key]:b[key]-a[key])
    const high=ordered.reduce((mx,r)=>Math.max(mx,r[key]??0),1)
    const render=r=>{
      const v=films.get(r.id),title=v?.topicTitle,n=r[key], value=key==='cost'?money(n):pretty(n)+(n==null?'':videoMode?' 次':' 人')
      const content=[thumbnail(ctx,v,el('span',{class:'rank-art'},icon(videoMode?'review':'chart',18))),
        el('span',{class:'rank-name'},el('strong',{},title??r.id),
          n==null ? muted('缺少可比数据') : el('progress',{value:n,max:high,'aria-label':labels[key]})),
        el('strong',{},value),title&&icon('arrow',15)]
      return title ? action('open-film',content,()=>{ctx.state.adsTab='performance';ctx.select(r.id)},'rank-row') :
        el('div',{class:'rank-row'},content)
    }
    list.replaceChildren(...ordered.slice(0,6).map(render))
    if(ordered.length>6)list.append(fold('其余 '+(ordered.length-6)+' 条作品',ordered.slice(6).map(render)))
    if(!ordered.length)list.append(el('p',{class:'rest'},'这段时间还没有核对过的单片日报。可以换个日期，或在下方补数据。'))
  }
  for(const [key,text] of Object.entries(labels))choices.append(action(key,text,()=>draw(key)))
  draw(Object.keys(labels)[0])
  return el('section',{class:'ranking'},el('div',{class:'home-head'},el('h2',{},videoMode?'视频表现':'素材表现'),choices),list)
}
export function conversion(stats){
  return el('section',{class:'conversion'},el('h2',{},'从播放到添加'),
    [['播放次数',stats.plays],['点击人数',stats.clicks],['平台添加人数',stats.adds]].map(([name,n],i)=>
      el('div',{class:'conversion-row'},icon(['review','team','plus'][i],18),name,el('strong',{},pretty(n)))),
    el('div',{class:'rate'},el('strong',{},stats.rate),el('span',{},'点击后添加比例')),
    muted('按平台日报统计，人数跨计划未去重。实际客资以销售回传为准。'))
}
export function measures(...pairs){
  return el('div',{class:'measure-group'},pairs.map(([label,value])=>
    el('span',{},muted(label),' ',el('strong',{},value??'—'))))
}
export function singleFilm(v,range){
  const rows=v.performance.map(r=>({...r,financial:r}))
  const stats=breakdown(rows,range.from,range.to),m=metrics(rows,[],range.from,range.to)
  const hint=!stats.count?'还没有本片的单日数据。先核对日期、平台账号和对应的作品。' :
    stats.adds===0 && stats.clicks>0 ? '有点击，暂时没有添加。先核对添加入口和承接文案，再决定是否调整素材。' :
    stats.clicks===0 && stats.plays>0 ? '有播放，未记录到点击。可以检查片尾有没有说清下一步。' :
    stats.adds>0 && !v.sales.some(s=>s.businessDate>=range.from && s.businessDate<=range.to) ? '平台已有添加。销售还没回传，请先核对新增和有效咨询。' :
    '结合这条片的开头、引导语和销售反馈，下一版只改一个地方，方便比较。'
  return section(v.topicTitle,muted('本片日报 · '+range.from+' 至 '+range.to),
    measures(['现金消耗',money(m.values.cashSpendFen.value)],['平台添加',pretty(stats.adds)],['每人现金成本',money(stats.cost)]),
    measures(['总播放',pretty(stats.plays)],['自然播放',pretty(stats.organic)],['付费播放',pretty(stats.paid)]),
    measures(['播放满 3 秒',pretty(stats.three)],['播完',pretty(stats.complete)],['点击',pretty(stats.clicks)],['点击后添加',stats.rate]),
    el('p',{class:'tip'},hint))
}

export function yuanToFen(input){
  if(!/^\d{1,14}(?:\.\d{1,2})?$/.test(input))throw Error('金额请填写元，最多两位小数。')
  const [yuan,fraction='']=input.split('.')
  const fen=Number(yuan+fraction.padEnd(2,'0'))
  if(!Number.isSafeInteger(fen))throw Error('金额超出可记录的范围。')
  return fen
}
export function simpleImport(ctx){
  const videos=ctx.videos.filter(v=>v.canViewFunds && can(v,'funds.write') &&
    (!v.manuscriptRequired || v.latestManuscript?.reviewStatus==='approved'))
  if(!videos.length)return null
  const selectFilm=choice('videoId','对应作品',[['','请选择作品']])
  const published=v=>v.publishTasks.some(t=>t.status==='published' && t.publishedAt)
  for(const history of [false,true]){
    const items=videos.filter(v=>published(v)!==history)
    if(items.length)selectFilm.querySelector('select').append(el('optgroup',{label:history?'历史补录 · 无回执':'已有发布回执'},
      items.map(v=>el('option',{value:v.videoId},history?'历史补录 · ':'',v.topicTitle+' · '+v.videoId))))
  }
  const account=choice('account','发布平台与账号',[['','请先选作品']])
  const evidence=picture(ctx)
  const warning=el('p',{class:'import-warning',hidden:true})
  const verified=choice('asset','已核验的云端截图',[['','不附云端证据']])
  verified.querySelector('select').required=false
  verified.hidden=true
  const asset=verified.querySelector('select')
  let options=[]
  const selector=selectFilm.querySelector('select')
  selector.onchange=async e=>{
    evidence.clear()
    verified.hidden=true
    asset.replaceChildren(el('option',{value:''},'不附云端证据'))
    const v=videos.find(item=>item.videoId===e.target.value)
    warning.hidden=!v || published(v)
    warning.textContent=warning.hidden?'':'历史补录 · 本片没有发布回执。只在平台确有历史记录时继续，填写可复查的原始计划编号作为来源。'
    options=ctx.scopes.filter(s=>v && s.projectId===v.projectId && s.businessLine===v.businessLine &&
      can(s,'funds.write') && (published(v)?v.publishTasks.some(t=>t.status==='published' &&
        t.platform===s.platform&&t.accountId===s.accountId):v.accountId===s.accountId))
    account.querySelector('select').replaceChildren(...options.map((s,i)=>el('option',{value:i},
      ({douyin:'抖音',wechat_channels:'视频号'})[s.platform]??s.platform,' · '+s.accountId)))
    if(!v)return
    try {
      const data=await ctx.api('/videos/'+v.videoId+'/insights')
      if(!ctx.current() || selector.value!==v.videoId)return
      const images=data.evidence.filter(a=>a.kind==='ad_screenshot')
      verified.hidden=!images.length
      for(const image of images)asset.append(el('option',{value:image.assetId},image.assetId))
    } catch {
      if(ctx.current() && selector.value===v.videoId)ctx.report(Error('暂时无法读取云端截图，请刷新后再选。'))
    }
  }
  const fields={totalPlays:'总播放次数',paidPlays:'付费播放次数',organicPlays:'自然播放次数',clickUsers:'点击人数',
    platformAddUsers:'平台添加人数',cashSpendFen:'现金消耗（元）',wechatBeansQty:'微信豆数量',wechatBeansFen:'微信豆金额（元）'}
  return fold('补一条已核对的日报',muted('按平台后台原数填写，缺少的留空。这里只收完整的北京自然日，提交后还要确认。'),
    form(ctx,'放入待核对列表',[selectFilm,account,warning,field('planId','平台计划编号'),
      field('businessDate','数据日期','date',{value:today(),max:today()}),
      verified,evidence.panel,
      ...Object.entries(fields).map(([key,label])=>field(key,label,'number',{required:false,min:0,step:key.endsWith('Fen')?'0.01':'1'}))],
      async b=>{
        if(!options[b.account])throw Error('请先选择作品对应的发布账号。')
        const {platform,accountId}=options[b.account]
        const film=videos.find(v=>v.videoId===b.videoId)
        const mode=published(film)?'published':'historical'
        const windowStart=Date.parse(b.businessDate+'T00:00:00+08:00')
        const payload={platform,accountId,videoId:b.videoId,businessDate:b.businessDate,planId:b.planId.trim(),
          windowKind:'daily',windowStart,windowEnd:windowStart+86400000,attributionLevel:'exact_video'}
        let entries=0
        for(const key of Object.keys(fields))if(b[key]!==''){
          if(!key.endsWith('Fen') && (!/^\d+$/.test(b[key])||!Number.isSafeInteger(Number(b[key])))) throw Error('请核对'+fields[key]+'，需要填非负整数。')
          payload[key]=key.endsWith('Fen')?yuanToFen(b[key]):Number(b[key])
          entries++
        }
        if(!entries)throw Error('请至少填一个数字。')
        const intake={mode}
        if(mode==='historical')intake.sourceRef=payload.planId
        if(b.asset && evidence.hash())throw Error('请只选一种证据，使用云端截图或本地图片。')
        if(b.asset)payload.sourceAssetId=b.asset
        if(evidence.hash())Object.assign(intake,{evidence:'local_image',fileSha256:evidence.hash()})
        await ctx.write('/imports/ad-candidates',{sourceKind:b.asset?'vlm_screenshot':'manual_verified',rows:[payload],intake}).catch(reportError)
        return '已放入待核对列表，确认后才会计入日报。'
      }))
}
