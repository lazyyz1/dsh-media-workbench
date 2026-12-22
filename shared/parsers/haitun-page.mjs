import { createHash } from 'node:crypto'

// Receives a projection of visible cells, never a page, URL, storage state, or
// executable markup. All errors are fixed codes with no source data attached.
export const HAITUN_SOURCE='ieh5:short-video:contacts:v1'
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex')
function check(ok,code='SCHEMA') {
  if (!ok) {
    const error=Error('HAITUN_'+code)
    error.code=error.message
    throw error
  }
}
const fields={
  spendFen:['累计消耗金额','消耗金额','消耗','总消耗'],
  cashSpendFen:['消耗现金金额','现金消耗金额','现金消耗','消耗现金'],
  wechatBeansFen:['消耗微信豆金额','微信豆消耗金额','微信豆金额'],
  wechatBeansQty:['微信豆数量','消耗微信豆数量','消耗微信豆数','微信豆消耗数量'],
  views:['浏览数','浏览','加热浏览量'],
  clickUsers:['组件点击人数','点击人数'],
  clickTimes:['组件点击次数','点击次数'],
  platformAddUsers:['成功添加通讯录人数','成功添加人数','添加人数'],
  platformAddTimes:['成功添加通讯录次数','成功添加次数','添加次数'],
  costFen:['成功添加通讯录成本','每人添加成本','每人添加成本金额'],
  follows:['关注数','关注'],shares:['转发数','转发'],likes:['点赞数','点赞'],comments:['评论数','评论'],
  clickRate:['组件点击率'],clickCostFen:['组件点击成本'],cpmFen:['千次展示成本'],
  budgetFen:['投放金额','计划预算'],emptySpendFen:['空耗金额','空耗'],
  paidPlays:['付费播放量','付费播放'],totalPlays:['总播放','总播放量'],organicPlays:['自然播放','自然播放量'],
  play3sCount:['播放满3秒次数','3秒播放次数'],playCompleteCount:['播完次数','完播次数'],
}
const columns={
  planId:['计划ID','计划编号','计划id'],creativeId:['素材ID','创意ID','平台素材ID'],
  platformPostId:['平台作品ID','视频号作品ID'],
  haitunVideoId:['海豚视频ID','海豚素材ID'],
  planIds:['关联计划ID','关联计划编号'],
  // An unqualified ID is not evidence of a publishing-platform identity.
  otherVideoId:['作品ID','视频ID','作品标识'],
  // A payer is not the account whose work was promoted.
  accountId:['被投号ID','视频号ID','平台账号ID','发布账号ID'],
  otherAccountId:['账号ID'],
  payerAccountId:['投放号ID','投放账户ID'],
  accountLabel:['投放号','投放账号','投放账户','投放号昵称'],
  ownerLabel:['被投号','被投号昵称','作者名称','视频号名称','作者'],
  publishedAt:['发布时间','视频发布时间','素材发布时间'],
  title:['视频标题','视频描述','被投号视频信息','视频名称'],
  planName:['计划名称'],status:['状态','计划状态','投放状态','状态/操作'],
  goal:['投放目标'],update:['数据更新时间','更新时间','同步时间'],
  creation:['计划创建/关闭时间'],period:['计划加热时间'],progress:['消耗进度'],
  mixed:['混投','是否混投'],materialCount:['素材数','素材数量','视频数量'],
}
const lookup=new Map(Object.entries({...fields,...columns}).flatMap(([k,labels])=>labels.map(label=>[label,k])))
const summaryKeys=['spendFen','cashSpendFen','wechatBeansFen','views','clickTimes','clickUsers','platformAddUsers']
const identityKeys=['planId','creativeId','accountId','payerAccountId','platformPostId']
const dateMs=86400000
const blank=v=>v===''||/^(-|--|—)$/.test(v)
function plain(obj) {
  return obj && typeof obj==='object' && [null,Object.prototype].includes(Object.getPrototypeOf(obj))
}
function allowedKeys(obj,keys) {
  check(plain(obj) && Reflect.ownKeys(obj).every(key=>typeof key==='string' && keys.includes(key)
    && Object.hasOwn(Object.getOwnPropertyDescriptor(obj,key),'value')))
}
function clean(value,limit=256) {
  check(typeof value==='string' && value.length<=limit && value.isWellFormed(),'VALUE')
  const s=value.normalize('NFKC').trim()
  check(!/[<>\p{Cf}\x00-\x08\x0b\x0c\x0e-\x1f\x7f]|https?:|www\.|\/\/|@|cookie|bearer|password|验证码|会话令牌|提取码|密码|登录|访问受限|加载中|暂无权限|(?:api[_-]?key|session|token|authorization)\s*[:=]/iu.test(s),'UNSAFE')
  return s
}
function identifier(value) {
  check(typeof value==='string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/.test(value)
    && !/^\d+e[+-]?\d+$/i.test(value) && !/^1[3-9]\d{9}$/.test(value)
    && !/^(?:bearer|cookie|secret|token|sessionid|authorization|password|apikey)(?:_|-|$)/i.test(value),'ID')
  return value
}
function label(value) {
  const name=clean(value,48).replace(/[\s:]/g,'').replace(/\((元|人|次|豆|点|%)\)$/,'')
  const key=lookup.get(name)
  check(key,'COLUMN')
  return key
}
function metric(key,value) {
  if (value==null)return null
  check(typeof value==='string' || typeof value==='number','VALUE')
  const text=clean(String(value),48).replace(/\s+/g,'')
  if(blank(text))return null
  if(key==='clickRate' || key==='progress') {
    check(/^\d{1,3}(\.\d+)?%$/.test(text),'VALUE')
    return text
  }
  const currency=key.endsWith('Fen')
  const match=(currency?/^¥?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?元?$/ :
    /^(\d{1,3}(?:,\d{3})+|\d+)(?:\.0+)?(人|次|豆|点)?$/).exec(text)
  check(match,'VALUE')
  if (!currency && match[2]) {
    const unit=key==='wechatBeansQty'?'豆':key==='platformAddUsers'||key==='clickUsers'?'人':'次'
    check(match[2]===unit || unit==='豆' && match[2]==='点','VALUE')
  }
  const n=Number(match[1].replaceAll(',','')+(currency?(match[2]??'').padEnd(2,'0'):''))
  check(Number.isSafeInteger(n),'RANGE')
  return n
}
function blankStats(){
  return Object.fromEntries(Object.keys(fields).map(k=>[k,null]))
}
function validateStats(stats,isSummary=false) {
  const {cashSpendFen:cash,wechatBeansFen:beans,spendFen:spend,platformAddUsers:adds,costFen:cost}=stats
  if(isSummary)check(summaryKeys.every(k=>stats[k]!==null) && (!adds || cost!==null),'SUMMARY')
  check(spend!==null,'VALUE')
  if(cash!==null && beans!==null)check(cash+beans===spend,'RECONCILE')
  if(cash!==null)check(cash<=spend,'RECONCILE')
  if(beans!==null)check(beans<=spend,'RECONCILE')
  if(adds===0) {
    check(cost===null || cost===0,'RECONCILE')
    stats.costFen=null
  }
  if(adds>0 && cost!==null) {
    const rounded=(2n*BigInt(spend)+BigInt(adds))/(2n*BigInt(adds))
    check(Math.abs(Number(rounded)-cost)<=1,'RECONCILE')
  }
  return stats
}
const adjacent=['关注成本','点击数','支付流量点','退款流量点','补贴流量点','直播预约人数','直播预约成本']
const marker=new RegExp([...Object.values(fields).flat(),...adjacent].sort((a,b)=>b.length-a.length).join('|'),'gu')
export function parseHaitunSummary(raw) {
  const stats=blankStats(),seen=new Set()
  function put(name,value) {
    if(adjacent.includes(name)){
      check(!seen.has(name),'DUPLICATE')
      seen.add(name)
      check((typeof value==='number'||typeof value==='string') &&
        /^(?:¥?\s*\d[\d,]*(?:\.\d+)?\s*(?:元|人|次|点)?|--?|—)$/.test(clean(String(value),48)),'VALUE')
      return
    }
    const k=label(name)
    check(Object.hasOwn(fields,k),'COLUMN')
    check(!seen.has(k),'DUPLICATE')
    seen.add(k)
    stats[k]=metric(k,value)
  }
  if(typeof raw==='string') {
    const text=clean(raw,8192)
    check(!/创建时间|运营报表|支付总额|占用资金/.test(text),'BASIS')
    const tokens=[...text.matchAll(marker)]
    check(tokens.length>0 && /^(?:(?:更多\s*[→/>-]?\s*)?加企微\s*:?)?\s*$/.test(text.slice(0,tokens[0].index)),'SUMMARY')
    for(let i=0;i<tokens.length;i++){
      const {index,0:key}=tokens[i]
      const value=text.slice(index+key.length,tokens[i+1]?.index).trim()
        .replace(/^(?:\((?:元|人|次|豆|点|%)\))?\s*:?\s*/,'').replace(/[|,;、]\s*$/,'')
      put(key,value)
    }
  } else {
    check(plain(raw),'SUMMARY')
    const keys=Reflect.ownKeys(raw)
    check(keys.length<=Object.keys(fields).length+adjacent.length,'COLUMN')
    for(const key of keys){
      check(typeof key==='string' && Object.hasOwn(Object.getOwnPropertyDescriptor(raw,key),'value'),'COLUMN')
      if(!adjacent.includes(key))label(key)
      put(key,raw[key])
    }
  }
  return validateStats(stats,true)
}

function calendar(day){
  check(typeof day==='string' && /^20\d\d-\d\d-\d\d$/.test(day) && Number.isFinite(Date.parse(day))
    && new Date(day).toISOString().slice(0,10)===day,'TIME')
  return Date.parse(day+'T00:00:00+08:00')
}
function capture(value,day,now) {
  check(typeof value==='string' && /^20\d\d-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|\+08:00)$/.test(value),'TIME')
  calendar(value.slice(0,10))
  const at=Date.parse(value)
  check(Number.isFinite(at) && at<=now+60000 && at>=calendar(day),'TIME')
  return new Date(at).toISOString()
}
function shortLabel(value) {
  const s=clean(value,128).replace(/\s*(?:在线|离线)$/,'').trim()
  check(s && !/^[=+\-@]|1[3-9]\d{9}|\r|\n/.test(s),'UNSAFE')
  return s
}
function publication(value,day) {
  const stamp=clean(value,40)
  check(/^20\d\d-\d\d-\d\d[ T](?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(stamp),'TIME')
  calendar(stamp.slice(0,10))
  check(stamp.slice(0,10)<=day,'TIME')
  return stamp.replace(' ','T')+(stamp.length===16?':00':'')+'+08:00'
}
function readTable(input) {
  const tsv=Object.hasOwn(input,'plansTSV')
  const total=tsv?input.planCount:input.totalRows
  check(Number.isInteger(total) && total>0 && total<=500,'INCOMPLETE')
  let {headers,rows}=input
  if (tsv) {
    check(input.report==='计划列表' && !headers && !rows && input.totalRows===undefined &&
      typeof input.plansTSV==='string' && input.plansTSV.length<=1000000,'SCHEMA')
    const lines=input.plansTSV.replace(/^\uFEFF/,'').replace(/\r?\n$/,'').split(/\r?\n/)
    ;[headers,...rows]=lines.map(s=>s.split('\t'))
  } else check(input.planCount===undefined,'SCHEMA')
  check(Array.isArray(headers) && headers.length>0 && headers.length<=48 && Array.isArray(rows)
    && rows.length===total,'INCOMPLETE')
  const keys=Array.from(headers,label)
  check(new Set(keys).size===keys.length,'DUPLICATE')
  check(keys.includes('spendFen'),'COLUMN')
  if(input.report==='计划列表')check(keys.includes('planId'),'COLUMN')
  else check(['views','clickUsers','clickTimes','platformAddUsers'].every(k=>keys.includes(k)),'COLUMN')
  return {keys,rows}
}

function parseLine(row,keys,scope) {
  check(Array.isArray(row) && row.length===keys.length,'INCOMPLETE')
  const daily=scope.report==='视频计划'
  let related,originId
  const item={platform:'wechat_channels',accountId:scope.accountId??null,payerAccountId:null,platformPostId:null,
    planId:null,creativeId:null,title:null,accountLabel:null,ownerLabel:null,publishedAt:null,
    businessDate:scope.day,windowKind:daily?'daily':'cumulative',
    windowStart:daily?scope.windowStart:null,windowEnd:daily?scope.windowEnd:null,
    attributionLevel:'unmatched',...blankStats()}
  for (const [i,k] of keys.entries()){
    const v=row[i]
    if(v===null || typeof v==='string' && blank(v.trim()))continue
    if(k==='planIds'){
      const values=clean(v,16384).split(',').map(x=>identifier(x.trim()))
      check(values.length<=500 && new Set(values).size===values.length,'DUPLICATE')
      related=values.sort()
    }
    else if(k==='haitunVideoId')originId=identifier(v)
    else if(k==='otherVideoId'||k==='otherAccountId')identifier(v)
    else if(Object.hasOwn(fields,k))item[k]=metric(k,v)
    else if(identityKeys.includes(k)){
      const value=identifier(v)
      if(k==='accountId' && scope.accountId)check(value===scope.accountId,'SCOPE')
      item[k]=value
    } else if(k==='accountLabel' || k==='ownerLabel')item[k]=shortLabel(v)
    else if(k==='publishedAt')item[k]=publication(v,scope.day)
    else if(k==='title' || k==='planName'){
      const text=clean(v,500).replace(/\s+/g,' ')
      check(!/^[=+\-@]|1[3-9]\d{9}/.test(text),'UNSAFE')
      if(!item.title || k==='title')item.title=text
    } else if(k==='mixed'){
      const mode=clean(v)
      check(['是','否','混投','单素材','单视频'].includes(mode),'VALUE')
      if(['是','混投'].includes(mode))item.attributionLevel='mixed_unattributed'
    } else if(k==='materialCount'){
      const count=metric(k,v)
      check(count>0,'VALUE')
      if(count>1)item.attributionLevel='mixed_unattributed'
    } else if(k==='progress')metric(k,v)
    else clean(v)
  }
  // Keep historical fingerprints stable when the additional cells are absent.
  if(originId)item.haitunVideoId=originId
  if(related)item.planIds=related
  if(related && item.planId)check(related.includes(item.planId),'SCOPE')
  if (daily) {
    check(['views','clickUsers','clickTimes','platformAddUsers'].every(k=>item[k]!==null),'INCOMPLETE')
    check(item.platformPostId || item.planId || item.haitunVideoId || item.publishedAt && item.ownerLabel,'ID')
  } else check(item.planId && (item.accountLabel || item.payerAccountId || item.accountId),'ID')
  validateStats(item)
  item.sourceFingerprint=hash([scope.source,scope.basis,scope.report,scope.scope,item])
  return item
}

function reconcile(summary,rows) {
  for(const field of [...summaryKeys,'wechatBeansQty','platformAddTimes','follows','shares','likes','comments']){
    if(summary[field]===null || rows.some(r=>r[field]===null))continue
    const sum=rows.reduce((n,r)=>n+BigInt(r[field]),0n)
    check(sum===BigInt(summary[field]),'RECONCILE')
  }
}

// Only pass visible label/value pairs and header/cell strings. The caller owns
// page traversal; totalRows must come from the report, not the copied array.
export function parseHaitunPage(input,{now=Date.now()}={}) {
  allowedKeys(input,['source','basis','day','capturedAt','scope','report','summary','accountId',
    'headers','rows','totalRows','plansTSV','planCount'])
  const {source,basis,day,scope,report}=input
  check(source===HAITUN_SOURCE,'SOURCE')
  check(basis==='同步时间' && ['视频计划','计划列表','加企微汇总'].includes(report),'BASIS')
  check(['全部投放号','单个投放号'].includes(scope),'SCOPE')
  const windowStart=calendar(day),windowEnd=windowStart+dateMs
  const capturedAt=capture(input.capturedAt,day,now)
  const accountId=input.accountId==null?null:identifier(input.accountId)
  const summary=parseHaitunSummary(input.summary)
  const result={source,basis,report,scope,day,businessDate:day,capturedAt,accountId,windowStart,windowEnd,summary,rows:[]}
  if(report==='加企微汇总'){
    check(['headers','rows','totalRows','plansTSV','planCount'].every(k=>!Object.hasOwn(input,k)),'INCOMPLETE')
    check(scope==='全部投放号' || accountId,'SCOPE')
  } else {
    const {keys,rows}=readTable(input)
    const seen=new Set(),plans=new Set(),postIds=new Set(),origins=new Set(),payers=new Set()
    for (const row of rows){
      const item=parseLine(row,keys,result)
      if(item.payerAccountId || item.accountLabel)payers.add(item.payerAccountId ?? item.accountLabel)
      check(!seen.has(item.sourceFingerprint),'DUPLICATE')
      seen.add(item.sourceFingerprint)
      if(item.planId){
        const id=JSON.stringify([item.payerAccountId??item.accountLabel,item.planId])
        check(!plans.has(id),'DUPLICATE')
        plans.add(id)
      }
      if(report==='视频计划' && item.platformPostId){
        const id=JSON.stringify([item.accountId,item.platformPostId])
        check(!postIds.has(id),'DUPLICATE')
        postIds.add(id)
      }
      if(report==='视频计划' && item.haitunVideoId){
        const key=JSON.stringify([item.accountId,item.haitunVideoId])
        check(!origins.has(key),'DUPLICATE')
        origins.add(key)
      }
      result.rows.push(item)
    }
    if(scope==='单个投放号')check(payers.size<=1 && (accountId || payers.size===1),'SCOPE')
    if(report==='视频计划')reconcile(summary,result.rows)
  }
  result.totalRows=result.rows.length
  result.sourceFingerprint=hash([source,basis,report,scope,day,accountId,summary,result.rows.map(r=>r.sourceFingerprint).sort()])
  return result
}

// Persist only canonical, validated business fields. Do not keep source
// markup, operation/status text, clipboard content or navigation data.
export function normalizedHaitunReport(page){
  const {source,basis,report,scope,day,capturedAt,accountId}=page
  const value=(k,v)=>v==null?'—':k.endsWith('Fen')?Math.floor(v/100)+'.'+String(v%100).padStart(2,'0'):String(v)
  const summary=Object.fromEntries(Object.keys(fields).filter(k=>page.summary[k]!=null||k==='costFen')
    .map(k=>[fields[k][0],value(k,page.summary[k])]))
  const result={source,basis,report,scope,day,capturedAt,summary,...accountId&&{accountId}}
  if(page.rows.length){
    const keys=[...identityKeys,'haitunVideoId','planIds','title','publishedAt','ownerLabel','accountLabel',...Object.keys(fields)]
      .filter(k=>page.rows.some(row=>row[k]!=null))
    if(page.rows.some(r=>r.attributionLevel==='mixed_unattributed'))keys.push('mixed')
    result.headers=keys.map(k=>(fields[k]??columns[k])[0])
    result.totalRows=page.rows.length
    result.rows=page.rows.map(row=>keys.map(k=>{
      if(k==='mixed')return row.attributionLevel==='mixed_unattributed'?'是':'否'
      if(k==='planIds')return row.planIds?.join(',')??''
      if(k==='publishedAt')return row[k]?.slice(0,19)??''
      return value(k,row[k])
    }))
  }
  return result
}
