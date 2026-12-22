(() => {
  'use strict'
  let busy=false
  chrome.runtime.onMessage.addListener((msg,sender,respond)=>{
    if(window!==window.top || sender.id!==chrome.runtime.id || sender.tab ||
      sender.url!==chrome.runtime.getURL('worker.js') ||
      location.origin!=='https://www.ieh5.com' || location.pathname!=='/home/short-video/launch-data/launch-data')return
    if(msg?.kind==='ready'){respond({ok:true});return}
    if(msg?.kind!=='collect' || !/^http:\/\/127\.0\.0\.1(?::\d{1,5})?$/.test(msg.origin) ||
      !/^[0-9a-f-]{36}$/i.test(msg.nonce) || !Number.isSafeInteger(msg.deadline))return
    const reply=data=>respond({nonce:msg.nonce,origin:msg.origin,...data})
    if(busy){reply({ok:false,code:'BUSY'});return}
    busy=true
    readHaitunPage({destination:msg.origin,deadline:msg.deadline}).then(
      report=>reply({ok:true,report}),
      error=>reply({ok:false,code:/^[A-Z_]{2,32}$/.test(error?.message)?error.message:'PAGE_CHANGED'})
    ).finally(()=>{busy=false})
    return true
  })
})()
