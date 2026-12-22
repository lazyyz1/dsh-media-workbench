import {sha256} from '../contracts/office-identity-v1.mjs'
const fail=(ok,code='MATERIAL_INVALID')=>{if(!ok)throw Error(code)}
const check=(x,keys)=>fail(x&&typeof x==='object'&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k)))
const integer=x=>fail(Number.isSafeInteger(x)&&x>=0)
const sum=rows=>{const total=rows.reduce((a,b)=>a+b,0);fail(Number.isSafeInteger(total));return total}
const date=(x,len)=>{
  fail(typeof x==='string'&&x.length===len)
  const at=Date.parse(x.replace(' ','T')+(len===10?'T00:00:00':len===16?':00':'')+'Z')
  fail(Number.isFinite(at)&&new Date(at).toISOString().slice(0,len).replace('T',' ')===x)
}
export function parseMaterials(report,now=Date.now()){
  check(report,['source','basis','day','through','rows','capturedAt'])
  const {source,basis,day,through,capturedAt,rows}=report
  fail(source==='ieh5:materials:v1'&&basis==='创建时间')
  date(day,10);date(through,10)
  const time=Date.parse(capturedAt)
  fail(Number.isFinite(time)&&new Date(time).toISOString()===capturedAt&&time<=now+60000)
  fail(day<=through&&Date.parse(through)-Date.parse(day)<=6*86400000&&through<=new Date(time+28800000).toISOString().slice(0,10))
  fail(Array.isArray(rows)&&rows.length>0&&rows.length<=50)
  const seen=new Set(),plans=new Set()
  for(const row of rows){
    check(row,['info','publishedAt','spendFen','idleFen','views','clicks','people','shares','planCount','plans'])
    const {info,publishedAt}=row
    date(publishedAt,19)
    fail(typeof info==='string'&&info.length<=512&&info.endsWith(publishedAt)&&info.length>19&&publishedAt.slice(0,10)<=through)
    fail(!/[\p{Cf}\p{Cc}]|@|[a-z]+:\/\/|www\.|1[3-9]\d{9}|提取码|密码|手机号|客户原话|access.?token/iu.test(info.normalize('NFKC').replace(/[\s_-]/g,'')))
    const label=info.normalize('NFKC').replace(/\s+/g,'')
    fail(!seen.has(label),'MATERIAL_DUPLICATE');seen.add(label)
    for(const k of ['spendFen','views','clicks','people','shares','planCount'])integer(row[k])
    fail(Number.isSafeInteger(row.idleFen)&&row.people<=row.clicks)
    fail(Array.isArray(row.plans)&&row.plans.length===row.planCount&&row.planCount<=50)
    const unique=new Set()
    for(const p of row.plans){
      check(p,['planId','spendFen','idleFen','people','clicks','adds','addTimes','created','start','end'])
      fail(typeof p.planId==='string'&&/^\d{6,24}_\d{1,24}$/.test(p.planId)&&!unique.has(p.planId),'MATERIAL_PLAN_ID')
      unique.add(p.planId);plans.add(p.planId)
      for(const k of ['spendFen','people','clicks','adds','addTimes'])integer(p[k])
      fail(p.people<=p.clicks&&p.adds<=p.addTimes&&Number.isSafeInteger(p.idleFen))
      date(p.created,16)
      fail(p.created.slice(0,10)>=day&&p.created.slice(0,10)<=through,'MATERIAL_RANGE')
      if(p.start!==null)date(p.start,16)
      if(p.end!==null){date(p.end,16);fail(p.start&&p.end>=p.start)}
    }
    for(const k of ['spendFen','clicks'])fail(sum(row.plans.map(x=>x[k]))===row[k],'MATERIAL_SUM')
    // Negative waste corrections must never become a debit or a zero.
    row.plans.sort((a,b)=>a.created.localeCompare(b.created)||a.planId.localeCompare(b.planId))
  }
  rows.sort((a,b)=>a.info.localeCompare(b.info))
  const fingerprint=sha256(JSON.stringify([source,day,through,rows]))
  return {day,through,capturedAt,rows,fingerprint,planCount:plans.size}
}
