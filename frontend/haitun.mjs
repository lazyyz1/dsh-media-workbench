// Keep source observations separate from confirmed financial snapshots.
export const accountKey=key=>[key.projectId,key.businessLine,key.accountId].join('/')
export const historyPath=key=>'/projects/'+key.projectId+'/lines/'+key.businessLine+'/accounts/'+key.accountId+'/haitun-observations'
export const isSourceKey=s=>typeof s==='string' && /^ho1_[0-9a-f]{32}_[0-9a-f]{1,3}_[0-9a-f]{40}$/.test(s)
const dayPattern=/^20\d\d-\d\d-\d\d$/
export function routeFor(key,originKey,day,from='ads') {
  if(!isSourceKey(originKey)||!dayPattern.test(day))return null
  return '#haitun/'+accountKey(key)+'/'+originKey+'/'+day+'/'+(from==='video'?'video':'ads')
}
export function sourceRoute(hash,snapshot) {
  if(!snapshot.me.canViewFunds)return
  const [page,projectId,businessLine,accountId,originKey,day,from,...rest]=hash.split('/')
  if (page!=='#haitun'||rest.length||!isSourceKey(originKey)||!dayPattern.test(day)||!['ads','video'].includes(from))return
  const source=snapshot.reports.sources.find(s=>s.enabled&&s.key.projectId===projectId&&s.key.businessLine===businessLine&&s.key.accountId===accountId)
  return source&&{source,originKey,day,from}
}
export function statusOf(row){
  if(row.linkStatus==='mixed'||row.attributionLevel==='mixed_unattributed')return 'mixed'
  return row.linkStatus==='linked'&&row.linkedVideoId?'linked':
    ['ambiguous','missing_id'].includes(row.linkStatus)?row.linkStatus:'unmatched'
}
export const statusNames={linked:'已匹配作品',mixed:'混投，不分摊',ambiguous:'多条记录待核对',missing_id:'缺少作品标识',unmatched:'尚未匹配'}
export function linkedCard(snapshot,row) {
  if(!snapshot.me.canViewFunds || statusOf(row)!=='linked')return
  return snapshot.db.cards.find(c=>c.id===row.linkedVideoId&&c.workbench?.canViewFunds)
}
export function sourceRows(snapshot,day) {
  if(!snapshot.me.canViewFunds)return []
  return snapshot.reports.sources.flatMap(source=>source.enabled ? source.observations.flatMap(observation=>
    observation.report?.report==='视频计划'&&(!day||observation.day===day) ?
      observation.rows.flatMap((row,index)=>isSourceKey(row.originKey)?[{source,observation,row,index}]:[]):[]) : [])
    .sort((a,b)=>b.observation.day.localeCompare(a.observation.day)||Date.parse(b.observation.capturedAt)-Date.parse(a.observation.capturedAt))
}
export function assertReport(report,day) {
  if(!report||report.source!=='ieh5:short-video:contacts:v1'||report.basis!=='同步时间'||report.scope!=='全部投放号'||
     report.report!=='视频计划'||!Array.isArray(report.headers)||!Array.isArray(report.rows)||
     report.totalRows!==report.rows.length||!report.rows.length)throw Error('没有读到完整的视频计划，请打开海豚核对报表后再同步。')
  if(report.day!==day)throw Error('海豚报表日期与所选日期不同，本次未保存。')
  return report
}
