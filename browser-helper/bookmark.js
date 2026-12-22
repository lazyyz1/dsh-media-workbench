// Build locally from the exact reader shipped with the extension.
function standalone(read){
  if(location.origin!=='https://www.ieh5.com'||location.pathname!=='/home/short-video/launch-data/launch-data'||window!==window.top){
    alert('请在海豚智投的短视频投放数据页点击书签。')
    return
  }
  read({destination:'本机预览窗口，核对后手动复制'}).then(report=>{
    const modal=document.createElement('dialog')
    const intro=document.createElement('p'),box=document.createElement('textarea')
    const copy=document.createElement('button'),close=document.createElement('button')
    intro.textContent=report.day+' · 已核对 '+report.totalRows+' 条视频。只复制给自己的本机工作台。'
    box.readOnly=true;box.cols=65;box.rows=8;box.value=JSON.stringify(report)
    copy.textContent='复制日报'
    close.textContent='清除并关闭'
    copy.onclick=async e=>{
      if(!e.isTrusted)return
      try{await navigator.clipboard.writeText(box.value);copy.textContent='已复制'}
      catch{box.focus();box.select();copy.textContent='已选中，请用快捷键复制'}
    }
    close.onclick=()=>modal.close()
    modal.onclose=()=>{box.value='';modal.remove()}
    modal.append(intro,box,document.createElement('br'),copy,close)
    document.body.append(modal);modal.showModal()
    setTimeout(()=>{if(modal.open)modal.close()},120000)
  }).catch(error=>{
    if(error.message!=='DECLINED')alert('未读取完整日报。请核对同步时间、全部投放号、视频总条数及汇总，稍候重试。')
  })
}
document.querySelector('#reader').href='javascript:'+encodeURIComponent('void ('+standalone.toString()+')('+readHaitunPage.toString()+')')
