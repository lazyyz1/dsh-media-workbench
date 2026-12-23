'use strict'
const {createHash}=require('node:crypto')
const website='https://www.ieh5.com'
const path='/home/short-video/launch-data/launch-data'
const reportUrl=website+path
const materialUrl=website+'/home/short-video/material'
function originFor(candidate,local=false) {
  const u=new URL(candidate)
  if(u.origin!==candidate || u.username || u.password ||
     (local ? u.protocol!=='http:' || u.hostname!=='127.0.0.1'||!u.port : u.protocol!=='https:'))throw Error('BAD_ORIGIN')
  return u.origin
}
function officeDocument(url,origin){
  try{
    const u=new URL(url)
    return u.origin===origin && !u.username && !u.password && !u.search &&
      ['/media','/media/','/media/ads','/media/studio','/media/rules'].includes(u.pathname)
  }catch{return false}
}
function siteDocument(url,reportOnly=false){
  try{
    const u=new URL(url)
    return !u.username && !u.password && (reportOnly?u.origin===website&&u.pathname===path:
      [website,'https://ieh5.com','https://open.weixin.qq.com'].includes(u.origin))
  }catch{return false}
}
function principal(me,namespace) {
  if(!me || me.canViewFunds!==true || !me.navigation?.includes('funds') ||
    me.desktopCapabilities?.haitun===false ||
    !me.domainRoles?.some(r=>['boss','ops','media_buyer'].includes(r)) ||
    ![me.tenantId,me.personId,namespace].every(v=>typeof v==='string' && v.length>0) ||
    !Number.isSafeInteger(me.employmentEpoch) || me.employmentEpoch<0 ||
    !Number.isSafeInteger(me.grantVersion) || me.grantVersion<=0 ||
    !Number.isSafeInteger(me.authzVersion) || me.authzVersion<=0)throw Error('NO_ACCESS')
  return createHash('sha256').update(JSON.stringify([namespace,me.tenantId,me.personId,me.employmentEpoch,me.grantVersion,me.authzVersion])).digest('hex')
}
function checkRequest(command,input){
  if(command==='materials'){
    if(!input||Object.keys(input).length!==2)throw Error('BAD_COMMAND')
    for(const day of [input.day,input.through])checkRequest('sync',{day})
    if(input.day>input.through||Date.parse(input.through)-Date.parse(input.day)>6*86400000||
      input.through>new Date(Date.now()+28800000).toISOString().slice(0,10))throw Error('DAY_REQUIRED')
    return
  }
  if(!['sync','open','disconnect'].includes(command))throw Error('BAD_COMMAND')
  if(command!=='sync') {if(input!==null)throw Error('BAD_COMMAND');return}
  if(!input||Object.keys(input).length!==1||typeof input.day!=='string'||!/^20\d\d-\d\d-\d\d$/.test(input.day)||
    !Number.isFinite(Date.parse(input.day))||new Date(input.day).toISOString().slice(0,10)!==input.day)throw Error('DAY_REQUIRED')
}
function acceptReport(report,day){
  if(!report||report.source!=='ieh5:short-video:contacts:v1'||report.basis!=='同步时间'||report.scope!=='全部投放号'||
    report.report!=='视频计划'||!Array.isArray(report.rows)||report.rows.length===0||report.totalRows!==report.rows.length||
    report.totalRows>50||!Array.isArray(report.headers)||!report.rows.every(r=>Array.isArray(r)&&r.length===report.headers.length))throw Error('INCOMPLETE')
  if(report.day!==day)throw Error('DAY_MISMATCH')
  if(Buffer.byteLength(JSON.stringify(report))>15000)throw Error('TOO_LARGE')
  return report
}
const messages={
  MAT_MONTH:'海豚日历没有显示所选月份，请在可见月份内重试。',
  MAT_INCOMPLETE:'素材列表超过一页或尚未加载完整，请缩短计划创建日期范围。',
  MAT_SCOPE:'请先清空素材搜索和账号筛选，再同步。',
  MATERIAL_SAVE:'素材和计划的核对没有通过，已保留上次结果。请检查计划日期、筛选范围和金额。',
  MAT_DETAIL_AMOUNT:'素材消耗与计划详情暂时不一致，未覆盖已有数据。',
  MAT_DETAIL_OWNER:'计划中的视频和素材信息不一致，未写入飞书。',
  BAD_COMMAND:'请从工作台的同步按钮开始。', UNTRUSTED:'请回到工作台重新点击同步。',
  NO_ACCESS:'当前账号没有海豚报表权限，请重新核对办公登录。', LOGIN_REQUIRED:'请在打开的海豚窗口完成登录，再点同步海豚。',
  NO_NETWORK:'暂时无法打开海豚，请检查网络。',PAGE_REQUIRED:'请打开海豚的短视频投放数据页后再试。',
  NOT_ACTIVE:'请在同步结束前保留海豚窗口。', BUSY:'正在读取，请等待这次完成。',
  TIMEOUT:'海豚报表加载超时，本次未更新数据。',DAY_REQUIRED:'请在海豚选择同一自然日的完整时间。',
  FILTERS:'请将两个报表都设为同一天，清空额外筛选条件。',BASIS_REQUIRED:'请在海豚选择同步时间。',
  ACCOUNT_SCOPE:'请先选择全部投放号。',DAY_MISMATCH:'海豚日期与工作台不一致，请选择同一天。',
  INCOMPLETE:'报表行数不全。请调大每页条数，在同一页显示全部视频。',
  TOTAL_CHANGED:'报表仍在变化，请待页面更新完成后再同步。',
  TOO_LARGE:'报表超出本次容量，未截断保存。', FIELDS:'海豚指标不完整，请在更多里核对加企微数据。',
  MORE:'未找到完整报表，请在海豚展开「更多」。', CARD:'未能核实视频卡片和明细的对应关系。',
  CANCELLED:'本次读取已取消。', DUPLICATE:'存在无法区分的视频，请核对来源。',
  PLAN_ROWS:'关联计划尚未对齐，请检查海豚右侧计划表。', UNSAFE:'报表包含无法安全保存的字段。',
  PAGE_CHANGED:'海豚页面已变化，本次未保存。',BAD_NUMBER:'报表中有无法核对的数值。'
}
function failure(code){
  const safe=Object.hasOwn(messages,code)?code:'PAGE_CHANGED'
  return {ok:false,code:safe,message:messages[safe]}
}
module.exports={originFor,officeDocument,siteDocument,principal,checkRequest,acceptReport,failure,reportUrl,materialUrl}
