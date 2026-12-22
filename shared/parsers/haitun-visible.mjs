// Plain text only. This module runs in the workbench without a browser connector.
const names=['累计消耗金额','消耗现金金额','消耗微信豆金额','浏览数','组件点击次数','组件点击人数',
  '成功添加通讯录人数','成功添加通讯录成本','成功添加通讯录次数','关注数','点赞数','转发数','评论数',
  '组件点击率','组件点击成本','千次展示成本','微信豆数量']
// These neighbouring counters belong to different products or units. Validate
// their visible numeric form, then discard them rather than relabel them.
const adjacent=['关注成本','点击数','支付流量点','退款流量点','补贴流量点','直播预约人数','直播预约成本']
const markers=new RegExp([...names,...adjacent].join('|'),'gu')
const stamp=/^(.{1,400})\n(20\d\d-\d\d-\d\d[ T]\d\d:\d\d:\d\d)\n(.{1,128})$/gmu
function ensure(ok,message) {
  if(!ok)throw Error(message)
}
function fen(text) {
  const m=/^¥?\s*(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?元?$/.exec(text)
  return m?BigInt(m[1].replaceAll(',','')+(m[2]??'').padEnd(2,'0')):null
}
function values(text,card=false) {
  const hits=[...text.matchAll(markers)]
  ensure(hits.length>0,'请复制展开「更多 → 加企微」之后的完整指标。')
  const prefix=text.slice(0,hits[0].index)
    .replace(/共\s*\d+\s*条|计划列表|投放数据|视频计划|总表|汇总|更多|收回|加企微|订单数\s*:?\s*\d+|图标|消耗|备注\s*:|[\s→/|:]/g,'')
  if(!card)ensure(prefix==='','开头只保留计划列表的加企微汇总，不要粘贴其他页面文字。')
  else ensure(!prefix || fen(prefix)!==null,'每条视频只保留标题、发布时间、作者、消耗和加企微指标。')
  const result={}
  for(const [i,hit] of hits.entries()){
    const key=hit[0]
    ensure(!Object.hasOwn(result,key),'存在重复指标，请先分开总表和单条视频。')
    let value=text.slice(hit.index+key.length,hits[i+1]?.index)
    value=value.replace(/(?:视频计划|共\s*\d+\s*条|加企微|收回|更多)\s*/g,'').trim()
      .replace(/^(?:\((?:元|人|次|豆|点|%)\))?\s*:?\s*/,'').replace(/[|,;、]\s*$/,'').trim()
    ensure(/^(?:¥?\s*\d[\d,]*(?:\.\d+)?\s*(?:元|人|次|豆|点|%)?|--?|—)$/.test(value),
      '请核对「'+key+'」下方的数字，不能混入其他内容。')
    if(!adjacent.includes(key))result[key]=value
  }
  if(card && prefix)ensure(fen(prefix)===fen(result['累计消耗金额']??''),'卡片消耗和右侧汇总不一致，请等数据更新后再复制。')
  ensure(names.slice(0,8).every(k=>Object.hasOwn(result,k)),'缺少加企微汇总字段，请展开更多并保留完整的八项指标。')
  return result
}
export function parseHaitunText(text,{day,scope,basis,capturedAt=new Date().toISOString(),totalRows}={}) {
  ensure(typeof text==='string' && text.length<=100000,'请只粘贴单日报表。')
  const raw=text.normalize('NFKC').replace(/\r\n?/g,'\n').split('\n').map(s=>s.trim()).filter(Boolean).join('\n')
  ensure(!/[<>\p{Cf}]|https?:|www\.|\/\/|@|cookie|bearer|password|验证码|提取码|密码|口令|登录|手机号|微信号|1[3-9]\d{9}|加载中|无权限/iu.test(raw),
    '粘贴内容含非报表信息。请只复制已脱敏的加企微指标和视频卡片。')
  ensure(basis==='同步时间' && scope==='全部投放号' && !/创建时间|运营报表|真实占用资金|支付总额/.test(raw),
    '只接受按同步时间、全部投放号查询的单日数据。')
  const start=Date.parse(day+'T00:00:00+08:00')
  ensure(/^20\d\d-\d\d-\d\d$/.test(day) && Number.isFinite(start) &&
    new Date(start+28800000).toISOString().slice(0,10)===day && start<=Date.parse(capturedAt),'请核对报表日期。')
  const matches=[...raw.matchAll(stamp)]
  const header=raw.slice(0,matches[0]?.index)
  const counts=[...header.matchAll(/共\s*(\d+)\s*条/g)].map(m=>Number(m[1]))
  const count=totalRows==null||totalRows===''?counts.at(-1):Number(totalRows)
  const summary=values(header)
  const common={source:'ieh5:short-video:contacts:v1',basis,day,capturedAt,scope,summary}
  if(!matches.length){
    ensure(!header.includes('视频计划') && !count,'没有完整的视频卡片，请先按页面总数补齐每条明细。')
    return {...common,report:'加企微汇总'}
  }
  ensure(count===matches.length && counts.every(n=>n===count),'复制的视频数和海豚总数不一致，请补齐所有页。')
  const cards=matches.map((m,i)=>{
    const stat=values(raw.slice(m.index+m[0].length,matches[i+1]?.index),true)
    return {title:m[1],published:m[2],author:m[3],stat}
  })
  const columns=names.filter(k=>cards.some(c=>Object.hasOwn(c.stat,k)))
  ensure(columns.every(k=>cards.every(c=>Object.hasOwn(c.stat,k))),'各卡片的列不一致，请逐条展开更多后重新核对。')
  return {...common,report:'视频计划',headers:['视频名称','发布时间','作者',...columns],totalRows:count,
    rows:cards.map(c=>[c.title,c.published,c.author,...columns.map(k=>c.stat[k])])}
}
