'use strict'
const host='https://www.ieh5.com'
const page='/home/short-video/launch-data/launch-data'
const destination=host+page
const current=raw=>{
  try{const u=new URL(raw);return u.origin===host && u.pathname===page}
  catch{return false}
}
const errors={
  PAGE_REQUIRED:'请在海豚智投登录，打开短视频投放数据后再试。',
  BUSY:'还有一次读取正在进行，请稍后重试。',
  NOT_ACTIVE:'读取时请保持海豚标签页在前台。',
  DECLINED:'已取消本次读取，没有传回报表。',
  MULTIPLE:'同一窗口有多个海豚投放页。请只保留本次要读取的一个。',
  TIMEOUT:'等待海豚页面超时，请重新发起本次读取。',
  INCOMPLETE:'视频卡片数量与页面总条数不一致，请先显示完整单页。',
  FILTERS:'两个页面筛选条件没有对齐，请选同一日和全部投放号。',
  DAY_REQUIRED:'请把计划列表和视频计划都设为同一个完整自然日。',
  BASIS_REQUIRED:'请在两个报表页都选择同步时间。',
  ACCOUNT_SCOPE:'请清空账号筛选，选择全部投放号。',
  MORE:'找不到唯一的「更多」。请展开加企微汇总后重试。',
  FIELDS:'没有读到完整的加企微字段，请核对两个报表页。',
  CARD:'无法确认选中的视频卡片，请待页面稳定后重试。',
  TOTAL_CHANGED:'两轮读取仍未对齐，可能正在刷新。稍等片刻再读取。',
  DUPLICATE:'有完全重复的卡片，无法确认是否完整，请人工核对。',
  UNSAFE:'发现需要脱敏或超出范围的内容，本次没有传回数据。',
  PAGE_CHANGED:'报表结构不符合读取条件，请检查登录、日期及页面字段。',
}
function requireState(ok,code='PAGE_CHANGED'){if(!ok)throw Error(code)}
function local(tab,origin,documentUrl) {
  const url=new URL(tab.url)
  return url.protocol==='http:' && url.hostname==='127.0.0.1' && url.pathname==='/media/ads' &&
    url.origin===origin && url.href===documentUrl
}
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))
let pending=false
async function run(request,sender) {
  const tab=sender.tab
  const {origin,nonce}=request
  requireState(sender.id===chrome.runtime.id && sender.frameId===0 && sender.documentId && sender.origin===origin &&
    tab?.active && local(tab,origin,sender.url) && typeof nonce==='string' &&
    /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(nonce))
  requireState(!pending,'BUSY')
  pending=true
  const deadline=Date.now()+120000
  let timeout,source,tick
  try {
    const jobs=await chrome.tabs.query({windowId:tab.windowId,url:destination+'*'})
    const targets=jobs.filter(t=>current(t.url))
    requireState(targets.length<=1,'MULTIPLE')
    source=targets[0] ? await chrome.tabs.update(targets[0].id,{active:true}) :
      await chrome.tabs.create({url:destination,windowId:tab.windowId,active:true})
    async function verify() {
      const [from,to]=await Promise.all([chrome.tabs.get(tab.id),chrome.tabs.get(source.id)])
      requireState(from.windowId===tab.windowId && local(from,origin,sender.url))
      requireState(to.windowId===tab.windowId && current(to.url),'PAGE_REQUIRED')
      requireState(to.active,'NOT_ACTIVE')
    }
    let ready=false
    for (let i=0;i<45;i++){
      await wait(300)
      const target=await chrome.tabs.get(source.id)
      if(target.status!=='complete')continue
      await verify()
      const result=await chrome.tabs.sendMessage(source.id,{kind:'ready'},{frameId:0}).catch(()=>null)
      if(result?.ok){ready=true;break}
    }
    requireState(ready,'PAGE_REQUIRED')
    // The temporary keepalive exists only while a user-requested read is pending.
    tick=setInterval(()=>chrome.runtime.getPlatformInfo().catch(()=>{}),15000)
    const payload=await Promise.race([
      chrome.tabs.sendMessage(source.id,{kind:'collect',nonce,origin,deadline},{frameId:0}),
      new Promise((_,reject)=>{timeout=setTimeout(()=>reject(Error('TIMEOUT')),Math.max(1,deadline-Date.now()))})
    ])
    await verify()
    requireState(payload?.nonce===nonce && payload.origin===origin)
    requireState(payload.ok===true,payload.code)
    requireState(payload.report?.source==='ieh5:short-video:contacts:v1' && payload.report.report==='视频计划' &&
      new TextEncoder().encode(JSON.stringify(payload.report)).length<=15000,'INCOMPLETE')
    return {ok:true,report:payload.report}
  } finally {
    clearTimeout(timeout)
    clearInterval(tick)
    pending=false
    if(source) {
      try{
        const from=await chrome.tabs.get(tab.id)
        const to=await chrome.tabs.get(source.id)
        if(to.active && to.windowId===tab.windowId && local(from,origin,sender.url))
          await chrome.tabs.update(tab.id,{active:true})
      }catch{ /* No replacement tab or fallback recipient. */ }
    }
  }
}
chrome.runtime.onMessage.addListener((request,sender,respond)=>{
  if(request?.kind!=='read' || sender.id!==chrome.runtime.id || !sender.tab)return
  const {nonce,origin}=request
  run(request,sender).then(result=>respond({nonce,origin,...result}),error=>{
    const code=Object.hasOwn(errors,error.message)?error.message:'PAGE_CHANGED'
    respond({nonce,origin,ok:false,code,message:errors[code]})
  })
  return true
})
