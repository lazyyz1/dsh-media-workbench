import {el,muted,section,line,row,fold,form,field,choice,can,badge,command,action,button,chooser} from '../ui.mjs'
import {today,shift} from '../core/calendar.mjs'
import {measures} from './insights.mjs'
import {readSheet,delimited,rowsFrom} from './sheet.mjs'
import {sale} from './kpi.mjs'

const source=()=>field('sourceRef','来源报表编号','text',{placeholder:'例如 M1-20261222-A',minlength:3,maxlength:80})
const asOf=()=>field('businessDate','数据日期','date',{value:today(),max:today()})
const visible=(rows,range)=>rows.filter(r=>r.businessDate>=range.from && r.businessDate<=range.to)
const salesMetrics={platformAdds:'平台添加',netNewLeads:'净客资',validConsults:'有效咨询',closedDeals:'成交'}
const organicMetrics={organicPlays:'自然播放次数',play3sCount:'播放满 3 秒',playCompleteCount:'播完次数'}
const numbers=map=>Object.entries(map).map(([name,label])=>field(name,label,'number',{min:0,step:1,required:name==='organicPlays'}))
const sourceNote='只填可复查的报表编号，使用字母、数字、点、横线或下划线。不要填写姓名、电话、聊天内容。'
function normalize(input,fields){
  const values={}
  for (const [key,name] of Object.entries(fields)){
    const raw=input[key]
    if(raw==null || raw===''){values[key]=null;continue}
    if(!/^\d+$/.test(raw) || !Number.isSafeInteger(Number(raw)) || /^1[3-9]\d{9}$/.test(raw))
      throw Error('请核对'+name+'，需要非负整数。')
    values[key]=Number(raw)
  }
  if(Object.values(values).every(n=>n===null))throw Error('请至少填写一个数字。')
  return values
}
function reference(value){
  if(!/^[A-Za-z0-9][A-Za-z0-9_.:-]{2,79}$/.test(value??'') || /1[3-9]\d{9}/.test(value))
    throw Error('请填写 3 到 80 位来源报表编号，不能包含手机号。')
  return value
}
export function published(ctx,v){
  return v.publishTasks.filter(t=>t.status==='published' && t.publishedAt && ctx.scopes.some(a=>
    a.accountId===t.accountId && a.platform===t.platform && a.projectId===v.projectId &&
    a.businessLine===v.businessLine && can(a,'funds.write')))
}
const taskName=t=>(t.platform==='douyin'?'抖音':t.platform==='wechat_channels'?'视频号':t.platform)+' · '+t.accountId
const accountChoice=tasks=>choice('task','发布账号',tasks.map((t,i)=>[i,taskName(t)]))
function selected(tasks,index,day) {
  const t=tasks[index]
  if(!t || t.publishedAt>=Date.parse(day+'T00:00:00+08:00')+86400000)
    throw Error('请选择已有发布回执的账号，数据日期不能早于发布日。')
  return {platform:t.platform,accountId:t.accountId}
}
export function period(ctx) {
  const {range}=ctx.state
  const from=field('startDate','起始日期','date',{value:range.from}),to=field('to','截止日期','date',{value:range.to})
  function change(a,b){
    if(a>b)return ctx.tell('起始日期不能晚于截止日期。',true)
    ctx.state.range={from:a,to:b}
    ctx.reload()
  }
  return el('form',{class:'range film-range',onsubmit:e=>{
    e.preventDefault()
    change(e.currentTarget.elements.startDate.value,e.currentTarget.elements.to.value)
  }},action('film-today','今日',()=>change(today(),today())),
  action('film-week','近 7 日',()=>change(shift(today(),-6),today())),from,to,el('button',{type:'submit'},'应用日期'))
}
function messages(error){
  const msg={DUPLICATE_LINK:'这个追踪码已经使用，请换一个。',DUPLICATE_SUMMARY:'这份来源报表已经回传过，请勿重复导入。',
    DUPLICATE_ORGANIC_DAY:'这个账号当天已有自然流记录，请先核对原记录。',PUBLISHED_RECEIPT_REQUIRED:'日期或账号与发布回执不符。',
    INVALID_METRIC:'播完次数、播放满 3 秒次数不能超过自然播放次数。'}
  if(Object.hasOwn(msg,error.code))throw Error(msg[error.code])
  throw error
}
export function natural(ctx,v,info,picker=false){
  const range=ctx.state.range
  const records=visible(info.organic,range).filter(r=>r.stagingStatus!=='rejected')
  const tasks=published(ctx,v)
  const path='/videos/'+v.videoId+'/organic-reports'
  const writable=can(v,'funds.write')
  return section('自然流核对',picker && chooser(ctx),
    muted(v.topicTitle+' · '+range.from+' 至 '+range.to),
    el('p',{class:'read-note'},'这里单独核对平台标明的自然流，不和投流日报相加，也不从总播放推算。'),
    writable && (tasks.length?fold('补录自然流日报',form(ctx,'提交自然流核对',[
      accountChoice(tasks),asOf(),source(),muted(sourceNote),...numbers(organicMetrics)
    ],async b=>{
      const result=normalize(b,organicMetrics)
      if(result.organicPlays===null)throw Error('请填写平台标明的自然播放次数。')
      await ctx.write(path,{...selected(tasks,b.task,b.businessDate),businessDate:b.businessDate,
        sourceRef:reference(b.sourceRef.trim()),...result}).catch(messages)
      if(b.businessDate<range.from || b.businessDate>range.to)ctx.state.range={from:b.businessDate,to:b.businessDate}
      return '已放入自然流核对列表，请确认来源和次数。'
    })):muted('这条作品还没有可用的发布回执，暂不能补录。')),
    records.length?records.map(r=>line(row(badge(r.stagingStatus==='confirmed'?'已确认':'待核对',r.stagingStatus==='confirmed'?'good':'warn'),
      r.businessDate,muted(taskName(r))),muted('来源指纹 '+r.sourceRefHash.slice(0,12)),
      measures(['自然播放',r.organicPlays],['播放满 3 秒',r.play3sCount],['播完',r.playCompleteCount]),
      r.stagingStatus==='candidate' && can(v,'funds.confirm') && row(
        command(ctx,'确认自然流',path+'/'+r.reportId+'/confirm'),
        command(ctx,'拒绝自然流',path+'/'+r.reportId+'/reject')))):muted('所选日期内还没有自然流单独回报。'))
}

const salesHeaders={追踪码:'trackingCode',数据日期:'businessDate',来源编号:'sourceRef',
  ...Object.fromEntries(Object.entries(salesMetrics).map(([k,v])=>[v,k]))}
export function salesRows(text,links){
  const rows=rowsFrom(delimited(text,text.split('\n')[0].includes('\t')?'\t':','))
  if (rows.length>30)throw Error('每次最多 30 行，请分批上传。')
  return rows.map((raw,i)=>{
    if (Object.keys(raw).length!==Object.keys(salesHeaders).length ||
      Object.keys(raw).some(k=>!Object.hasOwn(salesHeaders,k)))throw Error('请严格使用示例列名，不能加入个人信息或备注。')
    const b=Object.fromEntries(Object.entries(raw).map(([k,v])=>[salesHeaders[k],v]))
    if(!links.some(l=>l.trackingCode===b.trackingCode))throw Error('第 '+(i+2)+' 行不是本作品的追踪码。')
    if(!/^20\d\d-\d\d-\d\d$/.test(b.businessDate)||b.businessDate>today())throw Error('请核对第 '+(i+2)+' 行的数据日期。')
    return {trackingCode:b.trackingCode,businessDate:b.businessDate,sourceRef:reference(b.sourceRef),...normalize(b,salesMetrics)}
  })
}
function salesFile(ctx,links,save){
  let version=0
  const preview=el('div',{class:'sales-preview'})
  const input=field('sheet','选择匿名汇总文件','file',{accept:'.csv,.tsv,.xlsx',required:false})
  const node=form(ctx,'确认导入反馈',[input,field('table','粘贴已去除个人信息的表格','textarea',{placeholder:Object.keys(salesHeaders).join(',')}),
    muted('最多 30 行，只读取首张表。只保留以下七列，不能携带个人明细。'),
    el('code',{},Object.keys(salesHeaders).join(',')),preview],b=>save(salesRows(b.table,links)))
  function inspect(){
    version++
    preview.replaceChildren()
    try{
      const rows=salesRows(node.elements.table.value,links)
      preview.append(el('strong',{},'待核对 '+rows.length+' 行'),rows.map(r=>row(r.businessDate,muted(r.trackingCode),
        el('span',{},'净客资 '+(r.netNewLeads??'—')),muted('成交 '+(r.closedDeals??'—')))))
    }catch(e){preview.append(muted(e.message))}
  }
  node.elements.table.oninput=inspect
  node.elements.sheet.onchange=async e=>{
    const file=e.target.files[0],seq=++version
    node.elements.table.value=''
    preview.replaceChildren()
    if(!file)return
    try{
      const {text}=await readSheet(file)
      if(seq!==version || !ctx.current())return
      salesRows(text,links)
      node.elements.table.value=text
      inspect()
    }catch(e){ctx.report(e)}
  }
  return fold('批量导入销售反馈',node)
}

export function feedback(ctx,v,info){
  const {links}=info
  const range=ctx.state.range,records=visible(info.feedback,range)
  const tasks=published(ctx,v)
  const eligible=links.filter(r=>tasks.some(t=>t.accountId===r.accountId && t.platform===r.platform))
  const path='/videos/'+v.videoId
  const save=async rows=>{
    await ctx.write(path+'/sales-reports',{rows}).catch(messages)
    if(rows.some(r=>r.businessDate<range.from || r.businessDate>range.to)) {
      const dates=[range.from,range.to,...rows.map(r=>r.businessDate)].sort()
      ctx.state.range={from:dates[0],to:dates.at(-1)}
    }
    return '已记录 '+rows.length+' 条匿名汇总。平台添加和净客资分别保留。'
  }
  const permitted=can(v,'tracking.write') && can(v,'funds.write')
  return section('销售反馈',muted(range.from+' 至 '+range.to+' · 按追踪码分列，不跨来源重复相加。'),
    records.length?records.map(sale):el('p',{class:'read-note'},'所选日期内还没有销售回传。'),
    permitted && !tasks.length && muted('先在作品库登记发布回执，再为这个账号创建追踪码。'),
    permitted && tasks.length>0 && fold('新建追踪码',muted('只填用于核对投放来源的短码，不填客户信息。'),
      form(ctx,'保存追踪码',[accountChoice(tasks),field('trackingCode','追踪码','text',{placeholder:'例如 LIVE-1222-A',maxlength:80})],async b=>{
        const {accountId,platform}=tasks[b.task]
        const trackingCode=b.trackingCode.trim()
        if(!/^[a-zA-Z0-9_-]{1,80}$/.test(trackingCode)||/1[3-9]\d{9}/.test(trackingCode))
          throw Error('请使用字母、数字、横线或下划线，不能填写手机号。')
        await ctx.write(path+'/short-links',{platform,accountId,trackingCode}).catch(messages)
        return '追踪码已保存，可填写或导入对应的匿名反馈。'
      })),
    permitted && eligible.length>0 && fold('录入匿名销售反馈',form(ctx,'保存匿名反馈',[
      choice('trackingCode','追踪码',eligible.map(l=>[l.trackingCode,l.trackingCode+' · '+taskName(l)])),asOf(),source(),
      muted(sourceNote),...numbers(salesMetrics)
    ],b=>save([{trackingCode:b.trackingCode,businessDate:b.businessDate,
      sourceRef:reference(b.sourceRef.trim()),...normalize(b,salesMetrics)}]))),
    permitted && eligible.length>0 && salesFile(ctx,eligible,save))
}

