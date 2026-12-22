import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile,readdir } from 'node:fs/promises'
import { mediaFixture,videoId,videos } from './support/media.mjs'
import { desk,ready } from './support/workbench.mjs'
import { today } from '../web/core/calendar.mjs'

const sizes=[[375,667],[375,850],[390,844],[768,1024],[920,850],[921,850],[1024,768],[1280,720],[1280,850],[1440,900],[1920,1080]]
const id='TEST-OTHER-002'
const detail='[data-video-id='+videoId+'] [data-action=detail]'

test('all local modules and styles require membership, allowlisted with no-store and strict CSP',async t=>{
  const {call,tokens}=await mediaFixture(t)
  for (const file of ['original/workbench.js','original/production.css','original/ops.css','original/common.css']) {
    const path='/media/assets/'+file
    assert.equal((await call(path)).status,401,path)
    const response=await call(path,{headers:{authorization:tokens.edit}})
    assert.equal(response.status,200,path)
    assert.equal(response.headers.get('cache-control'),'no-store')
    assert.match(response.headers.get('content-security-policy'),/style-src 'self'/)
  }
  for (const retired of ['/media/assets/app.mjs','/media/assets/api-client.mjs']) {
    assert.equal((await call(retired,{headers:{authorization:tokens.edit}})).status,404,retired)
  }
  assert.equal((await readFile('frontend/index.html','utf8')).split('__MEDIA_CSRF_TOKEN__').length,2)
})

test('archived Web: four authenticated pages and schedule surfaces at 11 real Chromium viewport sizes', {timeout:45000},async t=>{
  const {env,visit,viewport,fit,tab,hit,evaluate,errors,until}=await desk(t,'review',{archivedWeb:true})
  const path='/imports/ad-candidates'
  await env.request(path,{sourceKind:'haitun_excel',rows:['TEST-P1','TEST-P2'].map(planId=>({
    platform:'douyin',accountId:'account',planId,videoId,attributionLevel:'exact_video',
    businessDate:today(),windowStart:1000,windowEnd:2000,windowKind:'daily',
    platformAddUsers:2,platformAddTimes:4,cashSpendFen:0,wechatBeansFen:30,wechatBeansQty:5}))},200,'review')
  const {snapshots}=await env.request(path,undefined,200,'review')
  for(const [i,s] of snapshots.entries()) await env.request(path+'/'+s.snapshotId+(i ? '/reject' : '/confirm'),{},200,'review')
  assert.deepEqual((await env.request(path,undefined,200,'review')).rejectedDates,[today()])
  for (const [path,selector] of [['','.schedule'],['/studio#video='+videoId,'.desk'],['/ads','.kpis'],['/rules','.rules']]) {
    await visit(path,selector)
    for (const [width,height] of sizes) {
      await viewport(width,height)
      const name=selector+' '+width+'x'+height
      assert.equal(await evaluate('document.querySelector("header").offsetHeight'),54,name)
      await fit(name)
      if (!path) {
        for (const view of ['calendar','catalog','board']) {
          await tab(view)
          await fit(view+' '+name)
        }
        await hit(detail)
        await until('!!document.querySelector("dialog[open]")')
        await fit('drawer '+name)
        assert.deepEqual(await evaluate('[document.querySelector("[name=start]").value,document.querySelector("[name=midnight]").checked]'),['00:00',true])
        if (width<=920) assert.equal(await evaluate('document.querySelector("dialog").offsetWidth'),width)
        if (width===1280 && height===720) {
          const before=(await env.request(videos+'/schedule')).version
          await hit('[data-action=schedule] button[type=submit]')
          await until('document.querySelector(".drawer-notice")?.textContent.includes("操作成功")')
          const saved=await env.request(videos+'/schedule')
          assert.deepEqual([saved.version,saved.editWindowStartMin,saved.editWindowEndMin],[before+1,0,1440])
        }
        await tab('close')
      } else if (selector==='.desk') {
        const [rail,stage,side,choice]=await evaluate(`['.queue','.stage','.workspace','.mobile-choice'].map(s=>document.querySelector(s).offsetWidth)`)
        assert.equal(rail,width>=1440 ? 256 : width>=1200 ? 228 : 0,name)
        const available=await evaluate('document.documentElement.clientWidth')
        assert.equal(side,width>=1440 ? 368 : width>920 ? 336 : available,name)
        assert.equal(stage,width<=920 ? available : width-rail-side,name)
        assert.equal(choice>0,width<=920)
        if (width>920) assert.equal(await evaluate('document.querySelector(".desk").offsetHeight'),height-54)
        if (width===921) {
          await tab('toggle-queue')
          assert.ok(await evaluate('document.querySelector(".queue").offsetWidth>0'))
          await tab('collapse')
        }
      } else if (selector==='.kpis') {
        assert.equal(await evaluate('document.querySelectorAll(".kpis section").length'),4)
        assert.equal(await evaluate('document.querySelector(".kpis [data-field=cashSpendFen]").textContent'),'¥0.00')
        assert.equal(await evaluate('document.querySelector(".kpis [data-field=wechatBeansQty]").textContent'),'5 豆')
      } else assert.equal(await evaluate('document.querySelectorAll(".rules button").length'),2)
    }
  }
  assert.deepEqual(errors,[])
})

test('archived Web: delivery is destroyed on tabs, cancellation, drawer close, filters and late response',async t=>{
  const {env,visit,hit,tab,requests,errors,evaluate,until,viewport}=await desk(t,'edit',{archivedWeb:true})
  const repair=await env.request(videos+'/handoffs',{rawVersion:1,shareText:'https://pan.baidu.com/s/TEST-repair 提取码：4x9y'},200,'shoot')
  await env.request(videos+'/handoffs/'+repair.handoffId+'/accept',{rawVersion:2})
  await viewport(1280,720)
  await visit('','.schedule')
  assert.ok(await evaluate('document.querySelector(".history").textContent.includes("原片已更新，待核对")'))
  const access=()=>hit('dialog button','领取网盘链接与提取码')
  const reveal=async()=>{await access();await until('!!document.querySelector(".delivery a")')}
  const empty=async()=>assert.equal(await evaluate('!!document.querySelector(".delivery a") || document.body.textContent.includes("4x9y")'),false)
  await hit(detail)
  await tab('handoff')
  assert.equal(requests.filter(p=>p.endsWith('/access')).length,0)
  await reveal()
  await tab('manuscripts')
  await empty()
  await tab('handoff')
  await reveal()
  await tab('close')
  await empty()
  await hit(detail)
  await tab('handoff')
  await reveal()
  await evaluate(`Object.defineProperty(document,'hidden',{configurable:true,value:true});document.dispatchEvent(new Event('visibilitychange'))`)
  await empty()
  await evaluate('delete document.hidden')
  const delayed=Promise.withResolvers()
  env.hold=delayed.promise
  await access()
  await until('document.querySelector(".delivery").textContent.includes("正在复验")')
  await tab('overview')
  delayed.resolve()
  await tab('handoff')
  await empty()
  await reveal()
  await evaluate(`(()=>{const input=document.querySelector('[name=search]');input.value='TEST-OTHER';input.dispatchEvent(new Event('input'))})()`)
  await empty()
  assert.equal(await evaluate('document.querySelectorAll("dialog,.history .card").length'),0)
  await visit('/studio#video='+videoId,'.desk')
  await tab('upload')
  assert.equal(await evaluate('!!document.querySelector("[name=source]")'),false)
  await tab('transcript')
  assert.equal(await evaluate('!!document.querySelector("[name=content]")'),false)
  assert.deepEqual(errors,[])
})

test('archived Web: pinned hash, queue, real media, millisecond marker keyboard and version cleanup', {timeout:45000},async t=>{
  const {env,visit,hit,tab,requests,evaluate,until,call,viewport,fit,errors}=await desk(t,'review',{archivedWeb:true})
  await ready(env)
  await viewport(1280,720)
  await visit('','.schedule')
  await hit('[data-video-id='+videoId+'] a')
  await until('document.querySelector(".desk")?.dataset.videoId==="TEST-DEMO-001"')
  assert.equal(await evaluate('location.hash'),'#video='+videoId)
  assert.ok(await evaluate('document.querySelector(".stage-head").textContent.includes("本版审片 · 测试审片负责人长姓名与排版核对")'))
  assert.equal(requests.filter(p=>p.endsWith('/playback')).length,0)
  await tab('load-playback')
  await until('document.querySelectorAll(".marker").length===3')
  assert.ok(await evaluate('document.querySelector(".timeline").textContent.includes("时间码异常")'))
  await fit('loaded 1280x720')
  for (const [width,height] of sizes) {
    await viewport(width,height)
    await fit('decoded '+width+'x'+height)
    assert.ok(await evaluate('document.querySelector("video").offsetHeight>0'))
  }
  await viewport(1280,720)
  assert.deepEqual(await evaluate(`(()=>{const v=document.querySelector('video');return [v.videoWidth,v.videoHeight,getComputedStyle(v).objectFit]})()`),[720,1280,'contain'])
  const group='button.marker[aria-expanded]'
  assert.equal(await evaluate('document.querySelector("button.marker[aria-expanded]").textContent'),'3')
  await hit(group)
  await until('document.querySelector("video").currentTime===0.625')
  await hit('[data-action=seek-group]','635 ms · 建议 · 待处理 · TEST-635')
  await until('document.querySelector("video").currentTime===0.635')
  for (const [key,code,ms] of [['Enter',13,1500],[' ',32,625]]) {
    await evaluate(`document.querySelector('.marker[aria-label^="${ms} ms"]').focus()`)
    for (const type of ['keyDown','keyUp']) await call('Input.dispatchKeyEvent',{type,key,code:code===32?'Space':'Enter',windowsVirtualKeyCode:code,
      ...type==='keyDown' && {text:code===13?'\r':' '}})
    await until('document.querySelector("video").currentTime==='+ms/1000)
    assert.ok(await evaluate(`document.activeElement.matches('.marker')`))
  }
  assert.ok(await evaluate(`(()=>{const b=[...document.querySelectorAll('button')].find(b=>b.textContent==='确认终审')
    b.scrollIntoView({block:'center'});const r=b.getBoundingClientRect();return r.y>=54 && r.bottom<=innerHeight})()`))
  assert.equal(await evaluate('document.querySelector("[data-action=queue-review]").getAttribute("aria-pressed")'),'true')
  await tab('queue-all')
  await hit('.entry[data-video-id='+id+']')
  await until('document.querySelector(".desk")?.dataset.videoId==="TEST-OTHER-002"')
  assert.equal(await evaluate('document.querySelectorAll("video,.marker,.note").length'),0)
  env.db.exec("UPDATE videos SET project_id='hidden' WHERE video_id='TEST-OTHER-002'")
  const before=requests.filter(p=>p.endsWith('/detail')).length
  for (const hash of ['#video=TEST-MISSING','#video=TEST-OTHER-002','#video=TEST-OTHER-002&video=TEST-DEMO-001','#video=%ZZ','#video=']) {
    await evaluate('location.hash='+JSON.stringify(hash))
    await until('document.querySelector("#notice").textContent.includes("该作品不可访问或已失效")')
    assert.equal(await evaluate('document.querySelectorAll(".desk,video,.marker").length'),0)
  }
  assert.equal(requests.filter(p=>p.endsWith('/detail')).length,before)
  await env.reserve()
  await evaluate('location.hash="#video=TEST-DEMO-001"')
  await until('document.querySelectorAll("[data-action=version]").length===2')
  await hit('[data-action=version]','精剪 v1')
  await tab('load-playback')
  await until('document.querySelectorAll(".marker").length===3')
  assert.equal(await evaluate('!!document.querySelector(".decision button")'),false)
  await hit('[data-action=version]','精剪 v2')
  await until('document.querySelector("[data-action=version][aria-pressed=true]")?.textContent==="精剪 v2"')
  assert.equal(await evaluate('document.querySelectorAll(".note,.marker,video").length'),0)
  assert.deepEqual(errors,[])
})

test('archived Web: handoff access loss closes the visible delivery without repeating the POST',async t=>{
  const {env,visit,hit,tab,requests,errors,evaluate,until}=await desk(t,'edit',{archivedWeb:true})
  const repair=await env.request(videos+'/handoffs',{rawVersion:1,shareText:'https://pan.baidu.com/s/TEST-lease 提取码：4x9y'},200,'shoot')
  await env.request(videos+'/handoffs/'+repair.handoffId+'/accept',{rawVersion:2})
  await visit('','.schedule')
  await hit(detail)
  await tab('handoff')
  await tab('reveal')
  await until('!!document.querySelector(".delivery a")')
  env.db.exec("UPDATE media_account_grants SET revoked_at=1 WHERE person_id='edit'")
  await until('!document.querySelector(".delivery a") && !document.body.textContent.includes("4x9y")')
  assert.equal(requests.filter(p=>p.endsWith('/access')).length,1)
  assert.deepEqual(errors,[])
})


test('restored entry authenticates its compiled files and presents a responsive three-pane reviewer', {timeout:45000},async t=>{
  const {env,visit,requests,evaluate,until,call,viewport,hit,errors}=await desk(t)
  for(const file of ['workbench.js','production.css','ops.css','common.css']){
    const path='/media/assets/original/'+file
    assert.equal((await env.call(path)).status,401)
    const asset=await env.call(path,{headers:{authorization:env.tokens.review}})
    assert.equal(asset.status,200)
    assert.equal(asset.headers.get('cache-control'),'no-store')
    assert.match(asset.headers.get('content-security-policy'),/script-src 'self'/)
    await asset.arrayBuffer()
  }
  await ready(env)
  await visit('/studio#make?page=board&card='+videoId,'.studio-desk')
  assert.equal(requests.filter(p=>p.endsWith('/playback')).length,0)
  assert.equal(await evaluate('document.querySelector(".studio-desk").dataset.videoId'),videoId)
  assert.ok(requests.includes('/media/assets/original/workbench.js'))
  await hit('.rv-play')
  await until('document.querySelectorAll(".review-pins g").length===3')
  await until('document.querySelector(".pin-warning")?.textContent.includes("时间码异常")')
  for(const [width,height] of sizes){
    await viewport(width,height)
    const sizesNow=await evaluate(`['.studio-desk','.desk-rail','.rv-screen','.rv-panel','.rv-picture video'].map(s=>{
      const element=document.querySelector(s);return [element.offsetWidth,element.offsetHeight,element.scrollWidth,element.clientWidth]})`)
    const [sheet,rail,screen,side,media]=sizesNow
    assert.equal(sheet[0],width,'full-width review surface '+width)
    assert.ok(media[1]>0 && media[0]>0)
    assert.equal(await evaluate('getComputedStyle(document.querySelector("video")).objectFit'),'contain')
    if(width>920){
      assert.equal(sheet[1],height)
      assert.ok(rail[0]>0&&screen[0]>0&&side[0]>0)
      assert.ok(Math.abs(rail[0]+screen[0]+side[0]-width)<=3,'three panes at '+width)
    }else{
      assert.equal(screen[0],sheet[3],'stacked player at '+width+' '+JSON.stringify(sizesNow))
      assert.equal(side[0],sheet[3],'stacked controls at '+width)
    }
    assert.ok(await evaluate('document.documentElement.scrollWidth<=innerWidth'),'page width '+width)
  }
  await viewport(1280,720)
  assert.equal(await evaluate('document.querySelector(".review-pins [aria-expanded] text").textContent'),'3')
  for(const [key,code,ms] of [['Enter',13,1500],[' ',32,625]]){
    await evaluate(`document.querySelector('.review-pins [data-ms="${ms}"]').focus()`)
    for(const type of ['keyDown','keyUp'])await call('Input.dispatchKeyEvent',{type,key,code:code===32?'Space':'Enter',windowsVirtualKeyCode:code})
    await until('document.querySelector("video").currentTime==='+ms/1000)
    assert.ok(await evaluate('document.activeElement.matches(".review-pins g")'))
  }
  await hit('.review-picks [data-ms="635"]')
  await until('document.querySelector("video").currentTime===0.635')
  assert.deepEqual(await evaluate('Array.from(document.querySelectorAll("video"),v=>[v.videoWidth,v.videoHeight])'),[[720,1280]])
  assert.deepEqual(errors,[])
})

test('restored handoff: retrieval is explicit and cleared when closing, hidden, cancelled or revoked', {timeout:38000},async t=>{
  const {env,visit,hit,tab,requests,errors,evaluate,until}=await desk(t,'edit')
  const repair=await env.request(videos+'/handoffs',{rawVersion:1,shareText:'https://pan.baidu.com/s/TEST-lease 提取码：4x9y'},200,'shoot')
  await env.request(videos+'/handoffs/'+repair.handoffId+'/accept',{rawVersion:2})
  const open=()=>visit('#make?page=board&card='+videoId,'[data-action=reveal]')
  const empty=()=>until('!document.querySelector(".delivery a") && !document.body.textContent.includes("4x9y")')
  const reveal=async()=>{await tab('reveal');await until('!!document.querySelector(".delivery a")')}
  await open()
  assert.equal(requests.filter(p=>p.endsWith('/access')).length,0)
  await reveal()
  await hit('.sheet [aria-label=关闭]')
  await empty()
  await open()
  await reveal()
  await evaluate("window.dispatchEvent(new Event('pagehide'))")
  await empty()
  await reveal()
  await evaluate(`Object.defineProperty(document,'hidden',{configurable:true,value:true});document.dispatchEvent(new Event('visibilitychange'))`)
  await empty()
  await evaluate('delete document.hidden')
  const delayed=Promise.withResolvers()
  env.hold=delayed.promise
  await tab('reveal')
  await until('document.querySelector(".delivery").textContent.includes("正在复验")')
  await hit('.delivery button','隐藏')
  delayed.resolve()
  await empty()
  await reveal()
  const count=requests.filter(p=>p.endsWith('/access')).length
  env.db.exec("UPDATE media_account_grants SET revoked_at=1 WHERE person_id='edit'")
  await empty()
  assert.equal(requests.filter(p=>p.endsWith('/access')).length,count)
  assert.equal(count,5)
  assert.deepEqual(errors,[])
})
