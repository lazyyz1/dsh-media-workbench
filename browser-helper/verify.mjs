// Optional local self-check. No user profile, credentials, or real page loads.
// All documents are fulfilled by Playwright, with network resolution disabled.
import {createRequire} from 'node:module'
import {mkdtemp,rm,readFile,realpath} from 'node:fs/promises'
import {join,dirname,basename} from 'node:path'
import {tmpdir,homedir} from 'node:os'
import {fileURLToPath} from 'node:url'
import {strict as assert} from 'node:assert'
import {parseHaitunPage} from '../shared/parsers/haitun-page.mjs'
const here=dirname(fileURLToPath(import.meta.url))
const require=createRequire(import.meta.url)
let chromium
try{({chromium}=require('playwright'))}catch{
  ({chromium}=require(join(homedir(),'.cache','codex-runtimes','codex-primary-runtime','dependencies','node','node_modules','playwright')))
}
const desk='http://127.0.0.1:51047/media/ads'
const remote='https://www.ieh5.com/home/short-video/launch-data/launch-data'
const fixture=String.raw`<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<style>
.arco-table-body,.arco-table-header{overflow-x:auto;width:750px}
th,td{min-width:115px;white-space:nowrap}
td:nth-child(3){position:sticky;left:0;background:white}
</style>
<button role="tab" aria-selected="true"><span>计划列表</span></button>
<button role="tab" aria-selected="false"><span>视频计划</span></button>
<div class="arco-tabs-header-extra"><input placeholder="开始日期" value="2026-12-17 00:00:00">
<input placeholder="结束日期" value="2026-12-17 23:59:59">
<div class="arco-select-view-value">同步时间</div></div><input placeholder="全部投放号">
<div class="data-more--test"><div>更多</div></div>
<div role="tabpanel" id="arco-tabs-0-panel-3">
<div class="arco-select-view-value">创建时间</div><div class="arco-select-view-value">20条/页</div><div class="launch-left--test"><div id="cards"></div><span class="arco-pagination-total-text" id="videoCount">共 7 条</span></div>
<section class="daily--test"><div><div>商品</div><div>短剧</div><div>游戏</div><div id="contact">加企微</div></div><div id="fields"></div>
<div class="arco-table-content-inner"><div class="arco-table-header"><table><thead><tr class="arco-table-tr" id="heads"></tr></thead></table></div>
<div class="arco-table-body"><table><tbody id="orders"></tbody></table></div></div>
<span class="arco-pagination-total-text" id="orderCount">共 1 条</span>
</section></div>
<button id="forbidden">同步数据</button><button id="forbidden2">投放</button>
<script>
let selected=0,isVideo=false,more=false,changes=0,contactView=false;
contact.onclick=()=>{contactView=true;draw()};
window.badClicks=0;
window.planScrolls=0;
document.querySelector('.arco-table-body').onscroll=()=>planScrolls++;
function table(i){
  const size=i===6?2:1;
  const labels=Array.from({length:44},(_,i)=>'统计项'+i)
  labels[0]='';labels[1]='状态/操作';labels[2]='被投号视频信息';labels[3]='投放号';labels[7]='消耗金额'
  labels[36]='计划ID'
  if(window.withNative)labels[39]='视频ID'
  heads.replaceChildren(...labels.map(label=>{const th=document.createElement('th');th.textContent=label;return th}))
  orders.replaceChildren()
  orderCount.textContent='共 '+(window.truncated?size+1:size)+' 条'
  for(let j=-1;j<size;j++){
    const tr=document.createElement('tr')
    if(j===-1)tr.style.display='none'
    tr.className='arco-table-tr'
    for(let k=0;k<44;k++){
      const td=document.createElement('td')
      if(k===2)td.innerText=i===6&&j===0?'图标\n示例账号的2个视频':'演示视频 '+(i+1)+'\n示例账号'
      if(k===36)td.textContent=j===-1?'1797868800_9999999':'1797868800_'+(1000000+i*10+(window.repeat?0:j))
      if(k===39 && window.withNative)td.textContent='80000000'+i
      if(k===1){td.textContent='投放 / 关停';td.onclick=()=>badClicks++}
      tr.append(td)
    }
    orders.append(tr)
  }
}
let names=['累计消耗金额','消耗微信豆金额','消耗现金金额','关注成本','浏览数','关注数',
  '点击数','点赞数','转发数','评论数','支付流量点','退款流量点','补贴流量点','直播预约人数',
  '直播预约成本','组件点击次数','组件点击人数','成功添加通讯录次数','成功添加通讯录人数','成功添加通讯录成本'];
function metrics(scale){
  fields.replaceChildren();
  let amounts=['￥'+scale+'.00','￥0.00','￥'+scale+'.00','￥4.14',scale*180,scale,scale*50,scale,scale,0,
    '900 点','2 点','0 点',0,'￥0.00',scale*4,scale*3,scale,scale,'￥1.00'];
  for(let i=0;i<(more?names.length:4);i++){
    if(!contactView&&names[i].startsWith('成功添加'))continue;
    const box=document.createElement('div');box.className='data-box--test';
    box.innerText=names[i]+'\n'+amounts[i];fields.append(box)
  }
}
function draw(){
  cards.replaceChildren();
  if(isVideo)for(let i=0;i<7;i++){
    const card=document.createElement('div');card.className='group-item--test'+(i===selected?' select--hit':'');
    for(let line of ['演示视频 '+(i+1),'2026-12-16 09:10:0'+i,'示例账号','图标','消耗','￥'+(i+1)+'.00','订单数','0','GMV','￥0.00','备注：']){
      const span=document.createElement('div');span.textContent=line;card.append(span);
      if(line.startsWith('2026-'))span.onclick=()=>{selected=i;draw()}
    }
    cards.append(card)
  }
  const next=isVideo?selected+1:28;
  if(isVideo){const pick=selected;setTimeout(()=>metrics(next),240);setTimeout(()=>table(pick),480)}
  else metrics(next)
}
document.querySelector('[class*=data-more]').onclick=e=>{more=!more;document.querySelector('.arco-table-content-inner').hidden=more;orderCount.hidden=more;e.currentTarget.firstChild.textContent=more?'收回':'更多';metrics(isVideo?selected+1:28)};
const tabs=[...document.querySelectorAll('[role=tab]')];
tabs.forEach((t,i)=>t.onclick=()=>{isVideo=i===1;tabs.forEach(n=>n.setAttribute('aria-selected',String(n===t)));draw()})
for(const b of [forbidden,forbidden2])b.onclick=()=>window.badClicks++
draw();
</script></html>`
const local=String.raw`<!doctype html><meta charset="utf-8"><button id="check">读取</button>
<script>
window.results=[];
window.addEventListener('message',e=>{if(!['XSJ_HAITUN_PROBE','XSJ_HAITUN_READ'].includes(e.data?.type))results.push(e.data)})
check.onclick=()=>window.postMessage({type:'XSJ_HAITUN_READ',nonce:crypto.randomUUID()},location.origin)
</script>`
const exe={chrome:'C:/Program Files/Google/Chrome/Application/chrome.exe',edge:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'}
const client=await readFile(join(here,'..','frontend','connection.jsx'),'utf8')
const snippet=client.slice(client.indexOf('function localPage()'),client.indexOf("const base='/imports/haitun/'"))
assert.match(snippet,/function readBrowser/)
const noExtension=process.argv.includes('--harness')
const names=process.argv.slice(2).filter(n=>Object.hasOwn(exe,n))
for(const name of names.length?names:['chrome','edge']){
  const profile=await mkdtemp(join(await realpath(tmpdir()),'xsj-extension-check-'))
  let ctx
  try{
    ctx=await chromium.launchPersistentContext(profile,{
      executablePath:exe[name],headless:true,ignoreDefaultArgs:noExtension?[]:['--disable-extensions'],
      args:['--no-first-run','--disable-sync','--disable-default-apps','--disable-background-networking',
        '--proxy-server=http://127.0.0.1:1','--host-resolver-rules=MAP * ~NOTFOUND',
        ...(noExtension?[]:name==='chrome'?['--enable-unsafe-extension-debugging']:
          ['--disable-extensions-except='+here,'--load-extension='+here])]
    })
    if(!noExtension && name==='chrome'){
      // The CDP transport is the child process's private pipe. The temporary
      // profile has no account and is destroyed at the end of this test.
      const pipe=ctx.browser()?await ctx.browser().newBrowserCDPSession():await ctx.newCDPSession(ctx.pages()[0])
      try {
        const {id}=await pipe.send('Extensions.loadUnpacked',{path:here})
        console.log('Loaded unpacked test extension via private pipe')
        const inventory=await pipe.send('Extensions.getExtensions').catch(()=>null)
        const our=inventory?.extensions?.find(x=>x.id===id)
        console.log('Temporary test installation enabled',our?.enabled)
      }
      catch(e){console.log('Standalone unpacked test unavailable:',e.message.slice(0,120))}
      finally{await pipe.detach()}
    }
    const extras=[]
    await ctx.route('**/*',r=>{
      const url=r.request().url()
      if(url===desk || url===remote)return r.fulfill({status:200,contentType:'text/html; charset=utf-8',body:url===desk?local:fixture})
      extras.push(new URL(url).origin)
      return r.abort()
    })
    const ht=await ctx.newPage()
    await ht.goto(remote)
    if(noExtension){
      const cdp=await ctx.newCDPSession(ht)
      const {frameTree}=await cdp.send('Page.getFrameTree')
      const {executionContextId:contextId}=await cdp.send('Page.createIsolatedWorld',{frameId:frameTree.frame.id,worldName:'audit-haitun'})
      const source=await readFile(join(here,'reader.js'),'utf8')
      async function collect(opts={}){
        const input={destination:'本机工作台',confirmed:true,...opts}
        const expression='(async()=>{'+source+'\ntry{return await readHaitunPage('+JSON.stringify(input)+')}catch(e){return {failure:e.message}}})()'
        const {result,exceptionDetails}=await cdp.send('Runtime.evaluate',{contextId,expression,awaitPromise:true,returnByValue:true})
        if(exceptionDetails)throw Error(result.description)
        return result.value
      }
      let dialogs=0
      ht.on('dialog',async d=>{dialogs++;await d.dismiss()})
      assert.equal((await collect({confirmed:false})).failure,'DECLINED')
      assert.equal((await collect({confirmed:'true'})).failure,'DECLINED')
      const response=await collect()
      assert.equal(response.failure,undefined)
      assert.equal(dialogs,2)
      assert.equal(response.totalRows,7)
      assert.equal(response.headers.includes('视频ID'),false)
      assert.equal(response.headers.includes('计划ID'),false)
      const ids=response.headers.indexOf('关联计划ID'),mixed=response.headers.indexOf('是否混投')
      assert.equal(response.rows[6][ids],'1797868800_1000060,1797868800_1000061')
      assert.equal(response.rows[6][mixed],'是')
      assert.equal(response.rows[1][mixed],'否')
      assert.ok(!JSON.stringify(response).includes('1797868800_9999999'))
      assert.ok(await ht.evaluate(()=>planScrolls>0))
      console.log(name,'isolated world: seven videos, eight plans, hidden rows excluded, mixed and multi-plan distinguished')
      const page=parseHaitunPage(response)
      assert.deepEqual(page.rows[6].planIds,['1797868800_1000060','1797868800_1000061'])
      assert.equal(page.rows[6].attributionLevel,'mixed_unattributed')
      assert.ok(page.rows.every(r=>!r.planId && !r.platformPostId))
      await ht.evaluate(()=>window.truncated=true)
      assert.equal((await collect()).failure,'INCOMPLETE')
      assert.equal(await ht.evaluate(()=>badClicks),0)
      assert.deepEqual(extras,[])
      console.log(name,'service parser and refusal checks passed; no ad operations, no external requests')
      continue
    }
    const app=await ctx.newPage()
    await app.goto(desk)
    const probe=()=>app.evaluate(()=>postMessage({type:'XSJ_HAITUN_PROBE',nonce:crypto.randomUUID()},location.origin))
    let loaded=false
    for(let i=0;i<10 && !loaded;i++){
      if(i===5) {await ht.reload();await app.reload()}
      await probe()
      await app.waitForTimeout(240)
      loaded=await app.evaluate(()=>results.some(r=>r.type==='XSJ_HAITUN_READY'))
    }
    console.log('Extension worker registered',ctx.serviceWorkers().some(w=>w.url().endsWith('/worker.js')))
    console.log(name,'real MV3 bridge',loaded)
    if(loaded){
      let destination
      await app.addScriptTag({content:snippet})
      await app.evaluate(()=>{check.onclick=()=>readBrowser(new AbortController().signal).then(r=>window.received=r).catch(e=>window.failure=e.message)})
      ht.once('dialog',async dialog=>{destination=dialog.message();await dialog.accept()})
      await app.click('#check')
      await app.waitForFunction(()=>window.received||window.failure,null,{timeout:30000})
      assert.equal(await app.evaluate(()=>window.failure),undefined)
      const result=await app.evaluate(()=>results.at(-1))
      assert.equal(result.type,'XSJ_HAITUN_RESULT',JSON.stringify(result))
      assert.deepEqual(await app.evaluate(()=>window.received),result.report)
      assert.ok(destination?.includes(new URL(desk).origin))
      const page=parseHaitunPage(result.report)
      assert.equal(page.totalRows,7)
      assert.equal(page.summary.spendFen,2800)
      assert.equal(page.summary.clickTimes,112)
      assert.equal(page.summary.wechatBeansQty,null)
      assert.equal(page.summary.wechatBeansFen,0)
      assert.doesNotMatch(JSON.stringify(result.report),/关注成本|流量点|直播预约|点击数/)
      assert.equal(await ht.evaluate(()=>badClicks),0)
      console.log(name,'real MV3 exchange passed, seven card samples')
    } else {
      // Branded builds can decline the command-line loading of unpacked
      // extensions. Test the exact reader in an isolated page and state this.
      await ht.bringToFront()
      await ht.addScriptTag({content:await readFile(join(here,'reader.js'),'utf8')})
      ht.once('dialog',d=>d.accept())
      const report=await ht.evaluate(()=>readHaitunPage({destination:'本机离线测试'}))
      assert.equal(parseHaitunPage(report).summary.spendFen,2800)
      assert.equal(report.totalRows,7)
      console.log(name,'isolated reader only passed; extension loading not established')
    }
    await ht.bringToFront()
    await ht.addScriptTag({content:await readFile(join(here,'reader.js'),'utf8')})
    ht.once('dialog',d=>d.dismiss())
    assert.equal(await ht.evaluate(()=>readHaitunPage({destination:'本机测试'}).catch(e=>e.message)),'DECLINED')
    ht.once('dialog',d=>d.accept())
    await ht.locator('#videoCount').evaluate(el=>el.textContent='共 8 条')
    assert.equal(await ht.evaluate(()=>readHaitunPage({destination:'本机测试'}).catch(e=>e.message)),'INCOMPLETE')
    await ht.locator('#videoCount').evaluate(el=>el.textContent='共 7 条')
    await ht.evaluate(()=>{const a=document.createElement('a');a.id='reader';a.textContent='本机书签';document.body.append(a)})
    await ht.addScriptTag({content:await readFile(join(here,'bookmark.js'),'utf8')})
    ht.once('dialog',d=>d.accept())
    await ht.locator('#reader').click()
    const copy=ht.locator('dialog[open] textarea')
    await copy.waitFor({timeout:30000})
    const echoed=parseHaitunPage(JSON.parse(await copy.inputValue()))
    assert.equal(echoed.summary.cashSpendFen,2800)
    assert.equal(echoed.rows.length,7)
    await ht.getByText('清除并关闭').click()
    await ht.locator('dialog').waitFor({state:'detached',timeout:2000})
    assert.equal(await ht.locator('dialog').count(),0)
    console.log(name,'bookmark preview passed; no clipboard writes')
    assert.equal(await ht.evaluate(()=>badClicks),0)
    assert.deepEqual(extras,[])
    console.log(name,'consent and incomplete-page refusal passed, no external requests')
  } finally {
    if(ctx)await ctx.close()
    const target=await realpath(profile)
    if(dirname(target)===await realpath(tmpdir()) && /^xsj-extension-check-[\w-]{6}$/.test(basename(target)))
      await rm(target,{recursive:true,force:true,maxRetries:5})
  }
}

