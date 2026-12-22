(() => {
  'use strict'
  const here=()=>window.top===window && location.protocol==='http:' && location.hostname==='127.0.0.1' &&
    location.pathname==='/media/ads'
  const valid=n=>typeof n==='string' && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(n)
  let active=null
  const used=new Set()
  const origin=location.origin
  function send(data){
    if(here() && origin===location.origin)window.postMessage(data,origin)
  }
  function fail(nonce,code,message) {send({type:'XSJ_HAITUN_ERROR',nonce,code,message})}
  window.addEventListener('pagehide',()=>{active=null})
  window.addEventListener('message',async event=>{
    if(!here() || !event.isTrusted || event.source!==window || event.origin!==origin || !valid(event.data?.nonce))return
    const {nonce,type}=event.data
    if(type==='XSJ_HAITUN_PROBE')return send({type:'XSJ_HAITUN_READY',nonce})
    if(type!=='XSJ_HAITUN_READ' || used.has(nonce))return
    if(!navigator.userActivation.isActive || document.visibilityState!=='visible')
      return fail(nonce,'GESTURE','请在本机投流日报页面手动点击取数。')
    if(active)return fail(nonce,'BUSY','上一次读取还没有结束。')
    active=nonce
    used.add(nonce)
    try{
      const response=await chrome.runtime.sendMessage({kind:'read',nonce,origin})
      if(active!==nonce || !here())return
      if(response?.nonce!==nonce || response.origin!==origin)throw Error()
      if(response.ok===true && response.report?.source==='ieh5:short-video:contacts:v1')
        send({type:'XSJ_HAITUN_RESULT',nonce,report:response.report})
      else fail(nonce,response.code,response.message)
    }catch{if(active===nonce)fail(nonce,'DISCONNECTED','读取助手已断开，请刷新两个页面后重试。')}
    finally{if(active===nonce)active=null}
  })
})()
