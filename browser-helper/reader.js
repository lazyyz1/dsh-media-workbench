// Single invocation in the Harness isolated world, or a user-run connector.
// No listener, storage, network, or DOM access occurs just by loading this file.
async function readHaitunPage({destination,deadline=Date.now()+120000,confirmed=false}) {
  const site='https://www.ieh5.com',path='/home/short-video/launch-data/launch-data'
  const fields=['累计消耗金额','消耗现金金额','消耗微信豆金额','浏览数','组件点击次数','组件点击人数',
    '成功添加通讯录次数','成功添加通讯录人数','成功添加通讯录成本','关注数','点赞数','转发数','评论数']
  const money=new Set([fields[0],fields[1],fields[2],fields[8]])
  function need(ok,code='PAGE_CHANGED'){if(!ok)throw Error(code)}
  function guard() {
    need(window===window.top && location.origin===site && location.pathname===path,'PAGE_REQUIRED')
    need(Date.now()<deadline,'TIMEOUT')
    need(document.visibilityState==='visible','NOT_ACTIVE')
  }
  function shown(el) {
    if(!el || !el.isConnected || el.closest('[hidden],[aria-hidden="true"],.arco-tabs-pane-hidden') ||
      el.getClientRects().length===0 || getComputedStyle(el).visibility!=='visible')return false
    for(let node=el;node;node=node.parentElement)if(getComputedStyle(node).opacity==='0')return false
    return true
  }
  const all=(root,selector)=>[...root.querySelectorAll(selector)].filter(shown)
  const text=el=>(el.innerText||'').normalize('NFKC').trim()
  const exact=(el,t)=>text(el)===t
  const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms))
  function one(items,code='PAGE_CHANGED'){
    need(items.length===1,code)
    return items[0]
  }
  async function stable(fn){
    const end=Date.now()+5000
    let last='',streak=0,error='PAGE_CHANGED'
    while(Date.now()<end){
      guard()
      try{
        need(!all(document,'[aria-busy="true"],.arco-spin-loading,.arco-spin-icon,.ant-spin-spinning,.el-loading-mask').length,'LOADING')
        const data=fn(),key=JSON.stringify(data)
        streak=key===last?streak+1:1
        last=key
        if(streak>=3)return data
      }catch(e){error=e.message;streak=0}
      await delay(180)
    }
    throw Error(error)
  }
  function click(el,what){
    guard()
    need(shown(el) && exact(el,what) && !el.closest('a[href],form button,[disabled],[aria-disabled="true"]'))
    el.click()
  }
  function tab(name){
    return one(all(document,'[role="tab"]').filter(n=>exact(n,name)),'TABS')
  }
  function active(el){
    const selected=el.getAttribute('aria-selected')
    return selected==='true' || selected===null &&
      (el.classList.contains('arco-tabs-header-title-active') || all(el,'.arco-tabs-header-title-active').length===1)
  }
  function panel(name){
    const selected=tab(name)
    need(active(selected),'TABS')
    const link=selected.getAttribute('aria-controls')
    const panels=all(document,'[role="tabpanel"]')
    return panels.find(el=>link && el.id===link) || document
  }
  // The only clickable targets are the two report tabs, the report's expand
  // control and the exact publication timestamp inside a visible video card.
  async function switchTo(name){
    const t=tab(name)
    if(!active(t)){
      const child=all(t,'span,div').filter(e=>exact(e,name)).at(-1)
      click(child||t,name)
      await delay(450)
      if(!active(tab(name))){
        // Arco may have scrolled its tab rail on the first interaction.
        click(tab(name),name)
        await delay(350)
      }
    }
    await stable(()=>!!panel(name))
  }
  function fromPanel(root,selector){
    const local=all(root,selector)
    return local.length?local:all(document,selector)
  }
  function settings(root) {
    // Both reports share the time basis in Arco's header. The selected panel
    // also has its own creation-date sort and page-size dropdowns.
    const startField=one(fromPanel(root,'input[placeholder="开始日期"]:not([type="password"])'),'FILTERS')
    const timeScope=startField.closest('.arco-tabs-header-extra')||document
    const endField=one(all(timeScope,'input[placeholder="结束日期"]:not([type="password"])'),'FILTERS')
    const start=startField.value.trim(),end=endField.value.trim(),day=start.slice(0,10)
    need(/^20\d\d-\d\d-\d\d$/.test(day) && start===day+' 00:00:00' && end===day+' 23:59:59','DAY_REQUIRED')
    const basis=all(timeScope,'.arco-select-view-value').filter(n=>exact(n,'同步时间'))
    need(basis.length===1,'BASIS_REQUIRED')
    const account=one(fromPanel(root,'input[placeholder="全部投放号"]:not([type="password"])'),'ACCOUNT_SCOPE')
    const wrap=account.closest('.arco-select,.arco-select-view,.ant-select,.el-select')||account.closest('[role="combobox"]')
    need(!account.value.trim() && (!wrap || (!all(wrap,'.ant-select-selection-item,.el-tag,.arco-tag,[aria-selected="true"]').length &&
      all(wrap,'.arco-select-view-value').every(n=>!text(n) || exact(n,'全部投放号')))),'ACCOUNT_SCOPE')
    return day
  }
  function amount(raw,monetary) {
    if(/^(?:--?|—)$/.test(raw))return null
    const m=(monetary?/^¥?\s*(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?\s*元?$/:/^(\d{1,3}(?:,\d{3})+|\d+)\s*(?:人|次)?$/).exec(raw)
    need(m,'BAD_NUMBER')
    const n=Number(m[1].replaceAll(',','')+(monetary?(m[2]||'').padEnd(2,'0'):''))
    need(Number.isSafeInteger(n),'BAD_NUMBER')
    return n
  }
  function values(root){
    const out={}
    for(const item of fromPanel(root,'div[class*="data-box--"]')){
      const lines=text(item).split(/\r?\n/).map(s=>s.trim()).filter(Boolean)
      const key=lines[0]?.replace(/[:：]$/,'')
      if(!fields.includes(key))continue
      need(!Object.hasOwn(out,key) && (lines.length===2 || lines.length===3 && lines[1]==='¥'),'FIELDS')
      const value=lines.slice(1).join('')
      const n=amount(value,money.has(key))
      need(n!==null || key===fields[8],'FIELDS')
      out[key]=value
    }
    need(fields.slice(0,9).every(k=>Object.hasOwn(out,k)),'FIELDS')
    const num=k=>amount(out[k],money.has(k))
    need(num(fields[0])===num(fields[1])+num(fields[2]),'TOTAL_CHANGED')
    need(!num(fields[7]) || num(fields[8])!==null,'FIELDS')
    return out
  }
  async function expand(root){
    const labels=fromPanel(root,'div[class*="data-box--"]').map(n=>text(n).split(/\r?\n/)[0].trim())
    if(labels.includes(fields[7]))return
    const control=one(fromPanel(root,'div[class*="data-more--"]').filter(n=>
      ['更多','收回'].includes(text(n)) && !n.closest('tr,[role="row"],[class*="group-item--"]')),'MORE')
    if(exact(control,'更多'))click(control,'更多')
    await delay(280)
    if(fromPanel(root,'div[class*="data-box--"]').some(n=>text(n).split(/\r?\n/)[0].trim()===fields[7]))return
    // On a new sign-in the default group is 商品. Only this sibling group
    // controls displayed metrics. Never interact with a plan or editor.
    const metric=fromPanel(root,'div').filter(n=>exact(n,'加企微') && !n.children.length &&
      !n.closest('tr,[role="row"],a,button,form,[contenteditable],[class*="group-item--"]') &&
      [...n.parentElement.children].filter(shown).map(text).join('|')==='商品|短剧|游戏|加企微')
    if(metric.length===1){
      click(metric[0],'加企微')
      await delay(350)
    }
  }
  const cardSelector='div[class*="group-item--"]'
  function describe(item){
    const [title,published,author,...rest]=text(item).split(/\r?\n/).map(s=>s.trim()).filter(Boolean)
    need(/^20\d\d-\d\d-\d\d \d\d:\d\d:\d\d$/.test(published) && author && title,'CARD')
    need(author.length<=128 && title.length<=400 &&
      !/(?:[<>@]|1[3-9]\d{9}|https?:|www\.|\/\/|密码|微信号|提取码|手机号|验证码|cookie|bearer|authorization|token\s*[:=])/i.test(author+' '+title),'UNSAFE')
    const detail=rest.join(' ').split('备注')[0]
    const price=detail.match(/消耗\s*:?\s*(¥\s*[\d,]+(?:\.\d+)?)/)?.[1]
    need(price,'CARD')
    return {title,published,author,spend:amount(price,true)}
  }
  // Locate the count in the nearest same-side container. Never pick the
  // global maximum or use the number of copied rows as proof of coverage.
  function countFor(anchor,other) {
    const left=anchor.closest('div[class*="launch-left--"]')
    const panel=anchor.closest('[role="tabpanel"]')||document
    const totals=all(panel,'.arco-pagination-total-text')
    if(totals.length){
      const scoped=totals.filter(el=>el.closest('div[class*="launch-left--"]')===left)
      const match=/^共\s*([\d,]+)\s*条$/.exec(text(one(scoped,'INCOMPLETE')))
      need(match,'INCOMPLETE')
      return Number(match[1].replaceAll(',',''))
    }
    for(let box=anchor.parentElement;box;box=box.parentElement){
      const counters=all(box,'.arco-pagination-total,[class*="pagination"],[class*="total"],[class*="pager"]')
        .filter(n=>!n.closest('tr') && !n.closest(cardSelector) && !n.querySelector(other))
        .flatMap(n=>[...text(n).matchAll(/共\s*([\d,]+)\s*条/g)].map(m=>Number(m[1].replaceAll(',',''))))
      if(!counters.length)continue
      if(all(box,other).length)return null
      return one([...new Set(counters)],'INCOMPLETE')
    }
    return null
  }
  function inventory(root){
    const nodes=fromPanel(root,cardSelector)
    need(nodes.length,'INCOMPLETE')
    const count=countFor(nodes[0],'thead')
    const cards=nodes.map(describe)
    need(count>0 && count<=50 && count===cards.length,'INCOMPLETE')
    need(new Set(cards.map(c=>JSON.stringify(c))).size===count,'DUPLICATE')
    return cards
  }
  const compact=s=>s.normalize('NFKC').replace(/\s+/g,'')
  const nameOf=cell=>compact(text(cell)).replace(/[:：]$/,'')
  function tableFor(root){
    // Arco renders a separate header and body table, with a blank leading
    // checkbox column. Never infer a column from its ordinal alone.
    const header=one(fromPanel(root,'thead tr').filter(tr=>
      [...tr.cells].some(cell=>shown(cell)&&nameOf(cell)==='计划ID')),'PLAN_HEADER')
    const columns=[...header.cells].map(cell=>shown(cell)?nameOf(cell):'')
    const index=label=>one(columns.flatMap((c,i)=>c===label?[i]:[]),'PLAN_HEADER')
    const plan=index('计划ID'),video=index('被投号视频信息')
    const videoId=columns.includes('视频ID')?index('视频ID'):-1
    let shell=header.closest('.arco-table-content-inner') || header.closest('.arco-table') || header.closest('.arco-table-container') || header.closest('table')
    while(shell && !all(shell,'tbody tr').length && shell!==document.body)shell=shell.parentElement
    need(shell && shell!==document.body && !all(shell,cardSelector).length,'PLAN_TABLE')
    const source=all(shell,'.arco-table-body tbody tr.arco-table-tr')
    const rows=(source.length?source:all(shell,'tbody tr')).filter(tr=>tr.getBoundingClientRect().height>1 &&
      !tr.matches('.arco-table-tr-measure,.arco-table-tr-hidden,.arco-table-expand-content'))
    need(rows.length>0 && rows.length<=500,'PLAN_ROWS')
    return {plan,video,videoId,rows}
  }
  // Horizontal navigation only. Arco keeps the fixed title cells mounted
  // while the remaining columns share a separate body scroll container.
  function revealPlan(root){
    const {plan,rows}=tableFor(root)
    const body=rows[0].closest('.arco-table-body,.arco-table-content')
    const cell=rows[0].cells[plan]
    if(!body || !cell || body.scrollWidth<=body.clientWidth)return null
    const area=body.getBoundingClientRect(),at=cell.getBoundingClientRect()
    if(at.left>=area.left && at.right<=area.right)return null
    const initial=body.scrollLeft
    body.scrollLeft+=at.left-area.left-(body.clientWidth-at.width)/2
    return ()=>{if(body.isConnected)body.scrollLeft=initial}
  }
  const safeId=v=>/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/.test(v) && !/^(?:\d+e[+-]?\d+|1[3-9]\d{9})$/i.test(v)
  function plans(root,card){
    const {plan,video,videoId,rows}=tableFor(root)
    const count=countFor(rows[0],cardSelector)
    // 订单数 counts purchases. A video with zero purchases may have many plans.
    // Require the distinct right-hand plan pager as the coverage signal.
    need(count!==null && count===rows.length,'INCOMPLETE')
    const ids=new Set(),nativeIds=new Set()
    let mixed=false
    for(const tr of rows){
      const at=i=>{
        const cell=tr.cells[i]
        need(shown(cell) && cell.getBoundingClientRect().width>0,'PLAN_CELL')
        return text(cell)
      }
      const id=at(plan)
      need(safeId(id) && /^\d{6,24}(?:_\d{1,24})?$/.test(id),'PLAN_ID')
      need(!ids.has(id),'DUPLICATE')
      ids.add(id)
      const lines=at(video).split(/\r?\n/).map(compact).filter(Boolean)
      const desc=lines.join(''),owner=compact(card.author)
      const group=desc.match(/的(\d+)个视频/)
      if(group && Number(group[1])>1){
        mixed=true
        need(desc.includes(owner),'PLAN_OWNER')
      }else{
        need(lines.includes(owner) && lines.includes(compact(card.title)),'PLAN_OWNER')
        const stamp=desc.match(/20\d\d-\d\d-\d\d\d\d:\d\d:\d\d/)?.[0]
        if(stamp)need(stamp===compact(card.published),'PLAN_OWNER')
        if(videoId>=0){
          const native=at(videoId)
          if(native && !/^[-—]+$/.test(native)){
            need(safeId(native),'PLAN_VIDEO_ID')
            nativeIds.add(native)
          }
        }
      }
    }
    need(nativeIds.size<=1,'PLAN_VIDEO_ID')
    return {ids:[...ids].sort(),mixed,nativeId:[...nativeIds][0]??null}
  }
  async function summary(day) {
    await switchTo('计划列表')
    const root=panel('计划列表')
    const selected=await stable(()=>settings(root))
    need(!day || day===selected,'FILTERS')
    await expand(root)
    return {day:selected,stats:await stable(()=>values(root))}
  }
  async function pass() {
    const before=await summary()
    await switchTo('视频计划')
    const root=panel('视频计划')
    const cards=await stable(()=>inventory(root))
    need(settings(root)===before.day,'FILTERS')
    const columns=fields.filter(k=>Object.hasOwn(before.stats,k))
    const rows=[],sources=[]
    for(const [i,card] of cards.entries()){
      guard()
      need(settings(root)===before.day,'FILTERS')
      const item=fromPanel(root,cardSelector)[i]
      need(item && JSON.stringify(describe(item))===JSON.stringify(card),'TOTAL_CHANGED')
      if(!item.className.includes('select--')){
        const nodes=all(item,'span,div,p,time').filter(n=>exact(n,card.published))
        click(one(nodes.filter(n=>!nodes.some(c=>n!==c && n.contains(c))),'CARD'),card.published)
        await delay(350)
      }
      const selected=()=>{
        const node=one(fromPanel(root,cardSelector+'[class*="select--"]'),'CARD')
        need(JSON.stringify(describe(node))===JSON.stringify(card),'CARD')
        return true
      }
      await stable(selected)
      await expand(root)
      const data=await stable(()=>{
        selected()
        const metrics=values(root)
        need(amount(metrics[fields[0]],true)===card.spend,'TOTAL_CHANGED')
        need(columns.every(k=>Object.hasOwn(metrics,k)),'FIELDS')
        return metrics
      })
      // In the live report, expanding the figures replaces the plan table
      // with a chart. Collapse ONLY this panel before checking plan ids.
      const control=fromPanel(root,'div[class*="data-more--"]').filter(n=>
        exact(n,'收回')&&!n.closest('tr,[role="row"],[class*="group-item--"]'))
      if(control.length){
        click(one(control,'MORE'),'收回')
        await delay(220)
      }
      await stable(()=>tableFor(root).plan)
      const restore=revealPlan(root)
      try {
        const source=await stable(()=>{
          selected()
          need(settings(root)===before.day,'FILTERS')
          const compactMetrics=fromPanel(root,'div[class*="data-box--"]').filter(n=>text(n).split(/\r?\n/)[0].trim()===fields[0])
          const displayed=text(one(compactMetrics,'FIELDS')).split(/\r?\n/).slice(1).join('').trim()
          need(amount(displayed,true)===card.spend,'TOTAL_CHANGED')
          const source=plans(root,card)
          // Never attach a stale right-hand plan after changing cards.
          const previous=sources.find(s=>s.ids.some(id=>source.ids.includes(id)))
          need(!previous || previous.mixed && source.mixed,'PLAN_OWNER')
          return source
        })
        sources.push(source)
        rows.push([card.title,card.published,card.author,...columns.map(k=>data[k])])
      } finally {restore?.()}
    }
    need(JSON.stringify(inventory(root))===JSON.stringify(cards),'TOTAL_CHANGED')
    const after=await summary(before.day)
    for (const [i,k] of columns.entries()){
      const num=v=>amount(v,money.has(k))
      need(Object.hasOwn(after.stats,k) && num(after.stats[k])===num(before.stats[k]),'TOTAL_CHANGED')
      if(k!==fields[8])need(rows.reduce((n,r)=>n+BigInt(num(r[3+i])),0n)===BigInt(num(after.stats[k])),'TOTAL_CHANGED')
    }
    const withNative=sources.some(s=>s.nativeId)
    for(const [i,row] of rows.entries()){
      row.push(sources[i].ids.join(','),sources[i].mixed?'是':'否')
      if(withNative)row.push(sources[i].nativeId??'')
    }
    return {source:'ieh5:short-video:contacts:v1',basis:'同步时间',scope:'全部投放号',report:'视频计划',
      day:after.day,capturedAt:new Date().toISOString(),summary:after.stats,
      headers:['视频名称','发布时间','作者',...columns,'关联计划ID','是否混投',...withNative?['海豚视频ID']:[]],rows,totalRows:rows.length}
  }
  guard()
  // The Harness main process may attest its own one-shot confirmation.
  // The bookmark and extension never forward a caller's confirmation flag.
  need(confirmed===true || window.confirm('本次只读海豚智投报表。将切换计划列表和视频计划，展开更多，逐条核对标题、时间、公开作者名、计划及视频编号、混投情况和加企微指标。不会操作广告。确认将本次数据交给 '+destination+' 吗？'),'DECLINED')
  guard()
  try {return await pass()}
  catch(error) {
    if(error?.message!=='TOTAL_CHANGED')throw error
    return pass()
  }
}

// Read-only, isolated-world reader for the separate creation-date report.
// Only calendar cells, the plan list, plan details and their close controls
// are actionable. No ad operations, form submissions or network requests.
async function readHaitunMaterials({day,through,deadline}){
 const sleep=ms=>new Promise(r=>setTimeout(r,ms))
 const need=(v,code)=>{if(!v)throw Error(code)}
 const guard=()=>{
   need(location.href==='https://www.ieh5.com/home/short-video/material'&&window===top,'PAGE_REQUIRED')
   need(Date.now()<deadline,'TIMEOUT')
   need(document.visibilityState==='visible','NOT_ACTIVE')
 }
 const shown=n=>n.isConnected&&n.getClientRects().length&&!n.closest('[hidden],[aria-hidden="true"],.arco-tabs-pane-hidden')&&getComputedStyle(n).visibility!=='hidden'
 const all=(root,selector)=>[...root.querySelectorAll(selector)].filter(shown)
 const clean=s=>s.normalize('NFKC').replace(/\s+/gu,' ').trim()
 const txt=n=>clean(n.innerText||'')
 const one=(a,code)=>{need(a.length===1,code);return a[0]}
 async function settled(fn,limit=6000){
   const end=Date.now()+limit
   let seen='',err='MATERIAL_LOADING'
   while(Date.now()<end){
     guard()
     try{
       need(!all(document,'.arco-spin-loading,.arco-spin-icon,[aria-busy=true]').length,'MATERIAL_LOADING')
       const data=fn(),sig=JSON.stringify(data)
       if(seen===sig)return data
       seen=sig
     }catch(e){err=e.message;seen=''}
     await sleep(220)
   }
   throw Error(err)
 }
 const field=k=>one(all(document,'input[placeholder="'+k+'"]'),'MAT_FILTER')
 const dateValues=()=>[field('开始日期').value,field('结束日期').value]
 const wanted=[day+' 00:00:00',through+' 23:59:59']
 const datesOk=()=>dateValues().every((v,i)=>v===wanted[i])
 const showCalendar=async which=>{
   guard()
   const el=field(which)
   el.focus();el.click()
   await sleep(440)
 }
 async function chooseDate(val){
   guard()
   const [year,month,d]=val.split('-').map(Number)
   const calendars=all(document,'.arco-picker-header-value')
   const box=calendars.find(x=>{
     const parts=txt(x).match(/20\d\d\s*[-年/.]\s*(\d{1,2})/)
     return parts&&Number(parts[1])===month&&parts[0].startsWith(String(year))
   })
   need(box,'MAT_MONTH')
   let panel=box
   while(panel&&panel!==document.body&&!all(panel,'.arco-picker-cell-in-view').length)panel=panel.parentElement
   need(panel&&panel!==document.body&&all(panel,'.arco-picker-header-value').length===1,'MAT_PANEL')
   const cell=one(all(panel,'.arco-picker-cell-in-view').filter(n=>Number(txt(n))===d&&!n.closest('[class*="disabled"]')),'MAT_DAY')
   const hit=cell.querySelector('.arco-picker-date-value')||cell
   need(!hit.closest('a,button,form')&&Number(txt(hit))===d,'MAT_DAY')
   hit.click()
   await sleep(410)
 }
 const fields=['累计消耗金额','空耗金额','浏览数','组件点击人数','组件点击次数','转发数','总计划数']
 const perPlan=['消耗金额','空耗金额','组件点击人数','组件点击次数','成功添加通讯录人数','成功添加通讯录次数','计划创建/关闭时间','计划加热时间']
 const table=(names,kind)=>{
   const head=one(all(document,'thead tr').filter(tr=>names.every(k=>[...tr.cells].some(c=>txt(c)===k))),kind+'_HEAD')
   const root=head.closest('.arco-table')
   need(root,kind+'_TABLE')
   const columns=[...head.cells].map(txt)
   const rows=all(root,'.arco-table-body tbody tr.arco-table-tr').filter(tr=>tr.getBoundingClientRect().height>1)
   const cell=(tr,k)=>{const n=columns.indexOf(k);need(n>=0&&columns.lastIndexOf(k)===n&&tr.cells[n]&&shown(tr.cells[n]),kind+'_COLUMN');return tr.cells[n]}
   const scope=root.closest('.arco-drawer,.arco-modal,[role=tabpanel]')||document
   const counts=all(scope,'.arco-pagination-total,.arco-pagination-total-text,.arco-pagination span,.arco-pagination div').filter(n=>/^共\s*\d+\s*条$/.test(txt(n)))
   const count=one(counts.filter(n=>!counts.some(child=>child!==n&&n.contains(child))),kind+'_PAGER')
   const expected=Number(txt(count).match(/共\s*(\d+)\s*条/)?.[1])
   need(expected>0&&expected<=50&&rows.length===expected,kind+'_INCOMPLETE')
   return {rows,cell,expected}
 }
 const findAction=(el,what)=>{
   const hit=all(el,'a,span,div,button').filter(n=>txt(n)===what&&!all(n,'a,span,div,button').some(t=>txt(t)===what))
   return one(hit,'MAT_ACTION')
 }
 function click(el,what){
   guard()
   need(['计划','详情'].includes(what)&&shown(el)&&txt(el)===what&&!el.closest('a[href],form,button[type=submit],[disabled],[aria-disabled=true]'),'MAT_ACTION')
   el.scrollIntoView({block:'center',inline:'nearest'})
   el.click()
 }
 const asFen=t=>{
   const s=t.replace(/[¥￥,\s]/g,'')
   need(/^-?\d+(?:\.\d{1,2})?$/.test(s),'MAT_MONEY')
   const [a,b='']=s.replace('-','').split('.')
   return (s.startsWith('-')?-1:1)*Number(a+b.padEnd(2,'0'))
 }
 const count=t=>{const s=t.replaceAll(',','');need(/^\d+$/.test(s),'MAT_COUNT');return Number(s)}
 const identity=t=>t.replace(/\s+/gu,'')
 function materialTable(){
   need(datesOk(),'DAY_MISMATCH')
   need(document.body.innerText.includes('创建时间')&&document.body.innerText.includes('拆分多视频计划'),'MAT_BASIS')
   for(const name of ['视频标题','全部作者','全部投放号','全部部门','全部员工','商品名称/ID']){
     const e=one(all(document,'input[placeholder="'+name+'"]'),'MAT_INPUT_'+['TITLE','OWNER','ACCT','DEPT','STAFF','ITEM'][['视频标题','全部作者','全部投放号','全部部门','全部员工','商品名称/ID'].indexOf(name)])
     const wrap=e.closest('.arco-select')
     need(!e.value.trim()&&(!wrap||!all(wrap,'.arco-tag').length&&all(wrap,'.arco-select-view-value').every(n=>!txt(n)||txt(n)===name)),'MAT_SCOPE')
   }
   const {rows,cell}=table(fields,'MAT')
   return rows.map(tr=>{
     const val=k=>txt(cell(tr,k))
     const info=val('被投号视频信息')
     const end=info.match(/(20\d\d-\d\d-\d\d \d\d:\d\d:\d\d)$/)?.[1]
     need(end&&info.length<512,'MAT_TITLE')
     return {info,publishedAt:end,planCount:count(val('总计划数')),spendFen:asFen(val('累计消耗金额')),idleFen:asFen(val('空耗金额')),
       views:count(val('浏览数')),clicks:count(val('组件点击次数')),people:count(val('组件点击人数')),shares:count(val('转发数'))}
   })
 }
 function planTable(row){
   const {rows,cell}=table(perPlan,'PLAN')
   need(rows.length===row.planCount,'PLAN_COUNT')
   return rows.map(tr=>{
     const val=k=>txt(cell(tr,k))
     const label=val('被投号视频信息')
     need(identity(row.info)===identity(label+' '+row.publishedAt),'PLAN_OWNER')
     const times=k=>val(k).match(/20\d\d-\d\d-\d\d \d\d:\d\d/g)||[]
     const [start,end]=times('计划加热时间')
     return {spendFen:asFen(val('消耗金额')),idleFen:asFen(val('空耗金额')),people:count(val('组件点击人数')),clicks:count(val('组件点击次数')),
       adds:count(val('成功添加通讯录人数')),addTimes:count(val('成功添加通讯录次数')),
       created:times('计划创建/关闭时间')[0],start:start||null,end:end||null}
   })
 }
 const details=()=>all(document,'[role=tabpanel]').find(n=>n.innerText.includes('加热数据')&&n.innerText.includes('加热时长'))
 function inspect(row,plan){
   const pane=details()
   need(pane,'MAT_DETAIL')
   const root=pane.closest('.arco-drawer,.arco-modal')
   need(root,'MAT_LAYER')
   const text=txt(root)
   need(identity(text).includes(identity(row.publishedAt))&&identity(text).includes(identity(row.info.split(' ')[0].slice(0,8))),'MAT_DETAIL_OWNER')
   const id=text.match(/\bID\s*:\s*(\d{6,24}_\d{1,24})\b/)?.[1]
   need(id,'MAT_PLAN_ID')
   const money=txt(pane).match(/(?:累计)?消耗金额\s*[¥￥]?\s*([\d,.]+)/)?.[1]
   need(money&&asFen(money)===plan.spendFen,'MAT_DETAIL_AMOUNT')
   return id
 }
 async function closeLayer(root){
   guard()
   const close=one(all(root,'.arco-drawer-close-icon,.arco-modal-close-icon'),'MAT_CLOSE')
   need(!close.closest('a[href],form')&&!txt(close),'MAT_CLOSE')
   close.click()
   await sleep(410)
   need(!shown(root),'MAT_CLOSE')
 }
 await settled(()=>dateValues(),15000)
 if(!datesOk()){
   await showCalendar('开始日期')
   await chooseDate(day)
   if(!all(document,'.arco-picker-date').length)await showCalendar('结束日期')
   await chooseDate(through)
   await sleep(950)
 }
 const rows=await settled(materialTable)
 const before=JSON.stringify(rows)
 for(const [i,row] of rows.entries()){
   if(!row.planCount){row.plans=[];continue}
   const t=table(fields,'MAT')
   need(txt(t.cell(t.rows[i],'被投号视频信息'))===row.info,'TOTAL_CHANGED')
   click(findAction(t.cell(t.rows[i],'操作'),'计划'),'计划')
   await sleep(500)
   const plans=await settled(()=>planTable(row))
   const ref=JSON.stringify(plans)
   row.plans=[]
   for(const [j,p] of plans.entries()){
     const detailTable=table(perPlan,'PLAN')
     need(JSON.stringify(planTable(row))===ref,'TOTAL_CHANGED')
     const target=findAction(detailTable.cell(detailTable.rows[j],'状态/操作'),'详情')
     click(target,'详情')
     await sleep(480)
     const planId=await settled(()=>inspect(row,p))
     row.plans.push({...p,planId})
     await closeLayer(details().closest('.arco-drawer,.arco-modal'))
   }
   need(JSON.stringify(planTable(row))===ref,'TOTAL_CHANGED')
   await closeLayer(table(perPlan,'PLAN').rows[0].closest('.arco-drawer,.arco-modal'))
 }
 need(JSON.stringify(await settled(materialTable))===before,'TOTAL_CHANGED')
 return {source:'ieh5:materials:v1',basis:'创建时间',day,through,rows,capturedAt:new Date().toISOString()}
}
