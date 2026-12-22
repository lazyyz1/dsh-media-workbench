'use strict'
const {contextBridge,ipcRenderer}=require('electron')
const channel='dsh:media:haitun'
if(process.isMainFrame&&['/media','/media/','/media/ads','/media/studio','/media/rules'].includes(location.pathname)){
  let click=0
  window.addEventListener('click',e=>{if(e.isTrusted)click=performance.now()+5000},true)
  function send(name,input=null){
    if(!click||performance.now()>click||document.visibilityState!=='visible')
      return Promise.resolve({ok:false,code:'UNTRUSTED',message:'请直接点击工作台按钮。'})
    click=0
    return ipcRenderer.invoke(channel,name,input)
  }
  contextBridge.exposeInMainWorld('harnessHaitun',Object.freeze({
    open:()=>send('open'),sync:({day,through}={})=>through===undefined?send('sync',{day}):send('materials',{day,through}),disconnect:()=>send('disconnect')
  }))
}
