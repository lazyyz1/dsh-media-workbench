'use strict'
// Electron main only. The media application and the third-party site never
// share a partition, preload, credentials, or arbitrary script execution IPC.
const {app,BrowserWindow,ipcMain,session}=require('electron')
const {readFileSync,existsSync}=require('node:fs')
const {join}=require('node:path')
const {randomUUID}=require('node:crypto')
const {originFor,officeDocument,siteDocument,principal,checkRequest,acceptReport,failure,reportUrl,materialUrl}=require('./policy.cjs')
const channel='dsh:media:haitun'
const loadReader=()=>readFileSync(existsSync(join(__dirname,'reader.js'))?join(__dirname,'reader.js'):join(__dirname,'../browser-helper/reader.js'),'utf8')
const secure={sandbox:true,nodeIntegration:false,webSecurity:true,contextIsolation:true,webviewTag:false,
  allowRunningInsecureContent:false,devTools:false,spellcheck:false}
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))
const check=(ok,code='UNTRUSTED')=>{if(!ok)throw Error(code)}
const limited=async (fn,ms)=>{
  let timer
  try{return await Promise.race([fn,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('TIMEOUT')),ms)})])}
  finally{clearTimeout(timer)}
}
const windows=new Map()
let registered=false
function lockSession(s){
  s.setPermissionRequestHandler((wc,permission,callback)=>callback(false))
  s.setPermissionCheckHandler(()=>false)
  s.setDevicePermissionHandler(()=>false)
  s.setDisplayMediaRequestHandler((r,cb)=>cb({}))
  s.on('will-download',e=>e.preventDefault())
}
function guardNavigation(w,test){
  const wc=w.webContents
  wc.setWindowOpenHandler(()=>({action:'deny'}))
  const guard=(e,url)=>{if(!test(url))e.preventDefault()}
  wc.on('will-navigate',guard)
  wc.on('will-redirect',guard)
  wc.on('will-attach-webview',e=>e.preventDefault())
}
async function identify(c){
  const r=await c.owner.webContents.session.fetch(c.origin+'/media/api/v1/me',{
    cache:'no-store',credentials:'include',redirect:'error',signal:AbortSignal.timeout(6000)})
  check(r.ok,'NO_ACCESS')
  return principal(await r.json(),c.namespace)
}
function visible(w){return w&&!w.isDestroyed()&&w.isVisible()&&!w.isMinimized()}
function raise(w){
  if(w.isMinimized())w.restore()
  w.show()
  w.focus()
}
function closeSource(c){
  if(c.child&&!c.child.isDestroyed())c.child.destroy()
  c.child=null
}
function openSource(c,key) {
  if(c.child&&!c.child.isDestroyed()&&key===c.key){
    raise(c.child);return c.child
  }
  closeSource(c)
  const profile=session.fromPartition('persist:media-haitun-'+key)
  if(c.profile!==profile){
    lockSession(profile)
    // Keep the remote, untrusted page out of local workbench endpoints.
    profile.webRequest.onBeforeRequest({urls:['<all_urls>']},(d,done)=>{
      try{
        const u=new URL(d.url)
        const remote=u.protocol==='https:'&&!/^(?:localhost|127\.|0\.|10\.|192\.168\.|\[::1\])/i.test(u.hostname)
        done({cancel:d.resourceType==='mainFrame'?!siteDocument(d.url):!remote&&!['data:','blob:','wss:'].includes(u.protocol)})
      }catch{done({cancel:true})}
    })
    c.profile=profile
  }
  c.key=key
  const win=new BrowserWindow({width:1430,height:912,minWidth:900,minHeight:620,
    title:'海豚智投 · Harness',backgroundColor:'#ffffff',show:false,autoHideMenuBar:true,
    webPreferences:{...secure,session:profile}})
  win.removeMenu()
  c.child=win
  guardNavigation(win,url=>siteDocument(url))
  win.on('page-title-updated',e=>e.preventDefault())
  win.on('closed',()=>{if(c.child===win)c.child=null})
  win.on('close',e=>{
    if(!c.closing){e.preventDefault();win.hide()}
  })
  win.webContents.on('did-fail-load',(_e,code,_description,_url,isMain)=>{
    if(c.local&&isMain)console.info('Haitun navigation result',code,siteDocument(_url))
    if(isMain&&code!==-3&&!win.isDestroyed())win.setTitle('海豚加载失败 · 请检查网络后重试')
  })
  raise(win)
  c.opening=win.loadURL(reportUrl).then(()=>true,async e=>{
    if(c.local)console.info('Haitun main document',Number(e.errno)||'failed',String(e.code||'').match(/^ERR_[A-Z_]+$/)?.[0]||'')
    if(e.errno!==-3&&e.code!=='ERR_ABORTED')return false
    for(let n=0;n<30&&visible(win);n++){
      await wait(250)
      if(siteDocument(win.webContents.getURL())&&!win.webContents.isLoadingMainFrame())return true
    }
    return false
  })
  return win
}
async function safeEval(w,script,timeout){
  check(visible(w),'CANCELLED')
  check(siteDocument(w.webContents.getURL(),true),'LOGIN_REQUIRED')
  return limited(w.webContents.executeJavaScriptInIsolatedWorld(1004,[{code:script}],false),timeout)
}
const probe='(()=>({loaded:!![...document.querySelectorAll("[role=tab]")].find(e=>e.getClientRects().length&&e.innerText.trim()==="计划列表"),login:/扫码登录|验证码登录|手机号登录|微信登录|登录海豚/.test(document.body?.innerText||"")}))()'
async function collect(c,win,day){
  check(await limited(c.opening,25000),'NO_NETWORK')
  if(!siteDocument(win.webContents.getURL(),true)){
    const url=new URL(win.webContents.getURL())
    if(!siteDocument(url.href)||/login|sign|auth/i.test(url.pathname)||url.origin!=='https://www.ieh5.com')throw Error('LOGIN_REQUIRED')
    await limited(win.loadURL(reportUrl),20000)
  }else{
    // Reload the day the user selected only when no filter is currently shown.
    const current=await safeEval(win,'document.querySelector("input[placeholder=开始日期]")?.value.slice(0,10)',6000)
    const today=new Date(Date.now()+28800000).toISOString().slice(0,10)
    if(current===today && day===today)await limited(win.loadURL(reportUrl),20000)
  }
  let ready=false
  for(let i=0;i<36;i++){
    const r=await safeEval(win,probe,4500)
    if(r.loaded){ready=true;break}
    if(r.login)throw Error('LOGIN_REQUIRED')
    await wait(280)
  }
  check(ready,'LOGIN_REQUIRED')
  const source='(async()=>{try{\n'+loadReader()+'\n;const report=await readHaitunPage({destination:"Harness",deadline:Date.now()+120000,confirmed:true});return {ok:true,report}}catch(e){return {ok:false,code:String(e.message||"PAGE_CHANGED").slice(0,50)}}})()'
  const response=await safeEval(win,source,125000)
  check(response?.ok,response?.code||'PAGE_CHANGED')
  check(visible(win)&&siteDocument(win.webContents.getURL(),true),'CANCELLED')
  return acceptReport(response.report,day)
}
async function materials(c,win,range){
  check(await limited(c.opening,25000),'NO_NETWORK')
  await limited(win.loadURL(materialUrl),25000)
  const wc=win.webContents
  check(visible(win)&&wc.getURL()===materialUrl,'LOGIN_REQUIRED')
  const code='(async()=>{try{\n'+loadReader()+'\n;return {report:await readHaitunMaterials({...'+JSON.stringify(range)+',deadline:Date.now()+210000})}}catch(e){return {code:String(e.message).slice(0,40)}}})()'
  const {report,code:err}=await limited(wc.executeJavaScriptInIsolatedWorld(1004,[{code}],false),215000)
  check(visible(win)&&wc.getURL()===materialUrl,'CANCELLED')
  check(report,err||'PAGE_CHANGED')
  check(report.day===range.day&&report.through===range.through&&report.source==='ieh5:materials:v1'&&
    report.rows?.length&&Buffer.byteLength(JSON.stringify(report))<=131072,'INCOMPLETE')
  return report
}
async function watchAccess(c,expectedKey,task){
  let timer,failed=false
  const abort=new Promise((_,reject)=>{
    timer=setInterval(async()=>{
      try{
        if(c.closing||c.owner.isDestroyed()){failed=true;closeSource(c);reject(Error('CANCELLED'));return}
        const liveKey=await identify(c)
        if(liveKey!==expectedKey){failed=true;closeSource(c);reject(Error('NO_ACCESS'))}
      }catch{
        failed=true;closeSource(c);reject(Error('NO_ACCESS'))
      }
    },15000)
  })
  try{return await Promise.race([task,abort])}
  finally{clearInterval(timer);if(failed)closeSource(c)}
}
async function invoke(event,command,input){
  const c=windows.get(event.sender.id)
  if(!c)return failure('UNTRUSTED')
  let started=false
  try{
    checkRequest(command,input)
    const frame=event.senderFrame
    const assertCaller=()=>check(!c.closing&&event.sender===c.owner.webContents&&frame===event.sender.mainFrame&&
      officeDocument(frame.url,c.origin)&&visible(c.owner))
    assertCaller()
    check(!c.busy,'BUSY')
    c.busy=true;started=true
    const key=await identify(c)
    assertCaller()
    if(key!==c.key)closeSource(c)
    if(command==='disconnect'){
      closeSource(c)
      const s=session.fromPartition('persist:media-haitun-'+key)
      await s.clearStorageData()
      await s.clearCache()
      await s.closeAllConnections()
      return {ok:true}
    }
    const source=openSource(c,key)
    if(command==='open'){
      const opened=await limited(c.opening,25000)
      check(opened,'NO_NETWORK')
      return {ok:true}
    }
    const report=await watchAccess(c,key,command==='materials'?materials(c,source,input):collect(c,source,input.day))
    assertCaller()
    check(key===await identify(c),'NO_ACCESS')
    assertCaller()
    if(command==='materials'&&c.local&&c.acceptReport){
      await c.acceptReport(report)
      source.hide()
      raise(c.owner)
      return {ok:true,stored:true}
    }
    source.hide()
    raise(c.owner)
    return {ok:true,report}
  }catch(err){
    const result=failure(err?.message)
    if(c.local)console.info('Haitun action',command,result.code,/^[A-Z_]{3,32}$/.test(err?.message)?err.message:'')
    if(started&&result.code!=='LOGIN_REQUIRED'){
      if(['TIMEOUT','UNTRUSTED','NO_ACCESS','NO_NETWORK'].includes(result.code))closeSource(c)
      else if(visible(c.child))c.child.hide()
      if(!c.closing&&!c.owner.isDestroyed())raise(c.owner)
    }
    return result
  }finally{if(started)c.busy=false}
}
function openMediaWorkbench({origin,startURL,namespace}){
  originFor(origin,false)
  const url=new URL(startURL)
  check(url.origin===origin && !url.username&&!url.password&&officeDocument(startURL,origin),'BAD_ORIGIN')
  check(typeof namespace==='string'&&namespace.length>=3)
  return mountWindow({origin,startURL,namespace,local:false,acceptReport:null})
}
function openLocalMediaWorkbench({origin,startURL,namespace,acceptReport=null}){
  check(!app.isPackaged,'BAD_ORIGIN')
  originFor(origin,true)
  const url=new URL(startURL)
  check(url.origin===origin && !url.username&&!url.password&&
    (officeDocument(startURL,origin)||/^\/view\/[A-Za-z0-9_-]{32,90}$/.test(url.pathname)),'BAD_ORIGIN')
  check(typeof namespace==='string'&&namespace.length>=3)
  return mountWindow({origin,startURL,namespace,local:true,acceptReport})
}
function mountWindow({origin,startURL,namespace,local,acceptReport}){
  if(!registered){ipcMain.handle(channel,invoke);registered=true}
  const owner=new BrowserWindow({width:1456,height:958,minWidth:740,minHeight:590,autoHideMenuBar:true,
    title:local?'Harness · 新媒体工作台（本机）':'Harness · 新媒体工作台',backgroundColor:'#f4f7fb',
    webPreferences:{...secure,preload:join(__dirname,'preload.cjs'),
      ...(local?{partition:'media-local-'+randomUUID()}:{})}})
  owner.removeMenu()
  const ctx={owner,origin,namespace,local,acceptReport:local?acceptReport:null,closing:false,child:null,profile:null,key:null,busy:false}
  const id=owner.webContents.id
  windows.set(id,ctx)
  owner.on('page-title-updated',e=>e.preventDefault())
  const dispose=()=>{ctx.closing=true;closeSource(ctx)}
  app.once('before-quit',dispose)
  owner.on('close',()=>{ctx.closing=true;closeSource(ctx)})
  owner.on('closed',()=>{windows.delete(id);app.off('before-quit',dispose);dispose()})
  guardNavigation(owner,url=>{
    try{const u=new URL(url);return u.origin===origin&&!u.username&&!u.password}catch{return false}
  })
  owner.webContents.on('did-navigate',(_e,url)=>{if(!officeDocument(url,origin))closeSource(ctx)})
  owner.webContents.on('render-process-gone',()=>closeSource(ctx))
  owner.loadURL(startURL).catch(()=>{if(!owner.isDestroyed())owner.setTitle('工作台连接失败 · 请重新打开')})
  return owner
}
module.exports={openMediaWorkbench,openLocalMediaWorkbench}
