import {readFile} from 'node:fs/promises'
import test from 'node:test'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {createServer} from 'node:http'
import {randomBytes} from 'node:crypto'
import {sha256} from '../shared/contracts/office-identity-v1.mjs'
import {mediaFixture} from './support/media.mjs'
import {browser,clickVisible} from './support/browser.mjs'

// A separate loopback origin for each real API session. No user/role field
// comes from a browser, and no office service token reaches a browser.
async function workstation(t,env,person,writes,archivedWeb=false) {
  const authorization=env.tokens[person],csrf='TEST-'+person
  const bridge=createServer(async(req,res)=>{
    if (!/^\/media(?:\/|$)/.test(req.url)) return res.writeHead(404).end()
    if (archivedWeb && req.method==='GET' && req.url.startsWith('/media/assets/') && !req.url.startsWith('/media/assets/original/')) {
      const rel=req.url.slice('/media/assets/'.length)
      const target=rel==='shared/transcript.mjs'?'../shared/parsers/transcript-text.mjs':rel==='shared/manuscript.mjs'?'../shared/parsers/manuscript.mjs':rel==='shared/cloud-links.mjs'?'../shared/parsers/cloud-links.mjs':'../web/'+rel
      const body=await readFile(new URL(target,import.meta.url),'utf8')
      return res.writeHead(200,{'content-type':(target.endsWith('.css')?'text/css':'text/javascript')+'; charset=utf-8','cache-control':'no-store'}).end(body)
    }
    const headers={authorization,origin:env.config.officeOrigin}
    const chunks=[]
    for await (const chunk of req) chunks.push(chunk)
    if (req.method!=='GET') {
      assert.equal(req.headers['x-csrf-token'],csrf)
      assert.ok(req.headers['idempotency-key'])
      headers['x-csrf-token']=sha256(authorization)
      headers['idempotency-key']=req.headers['idempotency-key']
      headers['content-type']='application/json'
      writes.push([person,req.url])
    }
    const response=await env.call(req.url==='/media'?'/media/':req.url,
      {headers,method:req.method,body:chunks.length ? Buffer.concat(chunks) : undefined})
    const safeHeaders=Object.fromEntries([...response.headers].filter(([key])=>
      ['content-type','content-security-policy','cache-control','x-content-type-options'].includes(key)))
    const text=archivedWeb && response.ok && safeHeaders['content-type']?.startsWith('text/html')
      ? await readFile(new URL('../web/index.html',import.meta.url),'utf8')
      : await response.text()
    assert.ok(!text.includes(authorization.slice(7)))
    res.writeHead(response.status,{...safeHeaders,'x-csrf-token':csrf})
    res.end(text.replace('__MEDIA_CSRF_TOKEN__',csrf))
  })
  bridge.listen(0,'127.0.0.1')
  await once(bridge,'listening')
  t.after(()=>{bridge.close();bridge.closeAllConnections()})
  return 'http://127.0.0.1:'+bridge.address().port+'/media'
}

test('归档 DOM · 分岗浏览器实际流转：拆稿选篇、退改复审、派拍、退回坏链、补交、指定剪辑接收', {timeout:45000}, async t=>{
  const env=await mediaFixture(t,{videoPrefix:'TEST-',credentialKeys:new Map([['v1',randomBytes(32)]]),credentialKeyVersion:'v1'})
  env.db.exec("UPDATE media_role_grants SET role='boss' WHERE person_id='review'")
  const chrome=await browser(t)
  const {call,until,evaluate,errors}=chrome
  const writes=[]
  const boss=await workstation(t,env,'review',writes,true)
  const shooter=await workstation(t,env,'shoot',writes,true)
  const editor=await workstation(t,env,'edit',writes,true)
  const click=clickVisible(chrome)
  const button=text=>click('dialog[open] button',text)
  const visible=selector=>'document.querySelector('+JSON.stringify(selector)+')?.checkVisibility()'
  const fill=async (selector,value)=>{
    const target='document.querySelector('+JSON.stringify('dialog[open] '+selector)+')'
    await until(target+'?.checkVisibility() && !'+target+'.disabled')
    await evaluate('(()=>{const field='+target+';field.value='+JSON.stringify(value)+
      ';for(const event of ["input","change"])field.dispatchEvent(new Event(event,{bubbles:true}))})()')
  }
  const visit=async(url,width)=>{
    await call('Emulation.setDeviceMetricsOverride',{width,height:850,mobile:width<768,deviceScaleFactor:1})
    await call('Page.navigate',{url})
    await until('location.href==='+JSON.stringify(url)+' && '+visible('.schedule'))
    assert.ok(await evaluate('document.documentElement.scrollWidth<=innerWidth'))
  }
  await visit(boss,1440)
  await click('[data-action=intake]')
  await fill('[aria-label=待拆分的稿件]','标题：测试选题一\n口播：这是审稿用的口播内容。\n\n标题：测试选题二\n口播：暂时不送审。')
  await button('识别并预览')
  await until('document.querySelectorAll(".draft-box").length===2')
  await click('.draft-box:nth-child(2) input[type=checkbox]')
  for (const [name,value] of [['assignedShooterId','shoot'],['assignedEditorId','edit']]) {
    await until('!!document.querySelector("dialog [name='+name+'] option[value='+value+']")')
    await fill('[name='+name+']',value)
  }
  await button('送审选中的稿件')
  await until(visible('dialog [data-panel=manuscripts]'))
  const list=await env.request('/workbench/videos',undefined,200,'review')
  const created=list.videos.filter(v=>v.manuscriptRequired)
  assert.equal(created.length,1)
  const id=created[0].videoId,hash='#video='+id
  const read=who=>env.request('/workbench/videos/'+id+'/detail',undefined,200,who)
  assert.equal(created[0].latestManuscript.reviewStatus,'submitted')
  assert.equal(created[0].topicTitle,'测试选题一')
  assert.ok(!(await read('shoot')).allowedActions.includes('handoff.submit'))
  assert.ok(!await evaluate(visible('dialog pre.manuscript')))
  await button('查看正文')
  await until('document.querySelector("dialog pre.manuscript")?.textContent.includes("审稿用的口播")')
  await click('dialog summary','退回修改')
  await fill('[name=reason]','请补充开头案例')
  await button('退回改稿')
  await until('document.querySelector("dialog .reason")?.textContent.includes("请补充开头案例")')
  assert.equal((await read('review')).latestManuscript.reviewStatus,'returned')
  await click('dialog summary','修改稿件')
  await fill('[name=contentMarkdown]','标题：测试选题一\n口播：已补充开头案例。')
  await button('提交新版本')
  await until('document.querySelectorAll("dialog pre.manuscript").length===2')
  await click('dialog .line:first-of-type button','查看正文')
  await until('document.querySelector("dialog pre.manuscript")?.textContent.includes("已补充开头案例")')
  await button('通过并派拍')
  await until('document.querySelector("dialog .line .badge")?.textContent==="已通过"')
  assert.ok((await read('shoot')).allowedActions.includes('handoff.submit'))
  const openHandoff=async(url,width)=>{
    await visit(url+hash,width)
    await click('dialog [data-action=handoff]')
    await until(visible('dialog [data-panel=handoff]'))
    assert.ok(await evaluate('document.querySelector("dialog").scrollWidth<=innerWidth'))
  }
  await openHandoff(shooter,390)
  assert.equal(await evaluate('document.querySelectorAll("a[href^=\\"/media/studio\\"]").length'),0)
  await fill('[name=shareText]','https://pan.baidu.com/s/TEST-clip-one 提取码：2b8x')
  await button('交接原片')
  await until('document.querySelector("dialog [data-panel=handoff]")?.textContent.includes("第 1 版")')
  assert.equal((await read('edit')).handoff.status,'submitted')
  await openHandoff(editor,1280)
  await click('dialog summary','链接打不开或缺素材？')
  await fill('[name=reason]','素材缺少第二段口播')
  await button('退回补链')
  await until('document.querySelector("dialog [data-panel=handoff]")?.textContent.includes("素材缺少第二段口播")')
  assert.equal((await read('shoot')).handoff.status,'rejected')
  await openHandoff(shooter,390)
  await fill('[name=shareText]','https://pan.baidu.com/s/TEST-clip-two 提取码：3k6g')
  await button('补链并作废旧接收')
  await until('document.querySelector("dialog [data-panel=handoff]")?.textContent.includes("第 2 版")')
  await openHandoff(editor,1280)
  await button('接收第 2 版')
  await until(visible('dialog [data-action=reveal]'))
  const done=await read('edit')
  assert.deepEqual([done.handoff.status,done.handoff.rawVersion],['accepted',2])
  assert.ok(done.allowedActions.includes('cut.upload'))
  assert.doesNotMatch(JSON.stringify(done),/TEST-clip|2b8x|3k6g|shareUrl|passcode/)
  assert.deepEqual(writes.map(([who])=>who),['review','review','review','review','shoot','edit','shoot','edit'])
  assert.ok(writes.every(([,path])=>!path.endsWith('/access')))
  assert.deepEqual(errors,[])
})

test('12月18日组件直接连真实办公接口 · 选稿、退改、派拍、退链、补交与接收',{timeout:45000},async t=>{
  const env=await mediaFixture(t,{videoPrefix:'TEST-',credentialKeys:new Map([['v1',randomBytes(32)]]),credentialKeyVersion:'v1'})
  env.db.exec("UPDATE media_role_grants SET role='boss' WHERE person_id='review'")
  const chrome=await browser(t),{call,until,evaluate,errors}=chrome
  const writes=[]
  const [boss,shooter,editor]=await Promise.all(['review','shoot','edit'].map(person=>workstation(t,env,person,writes)))
  const click=clickVisible(chrome)
  const button=label=>click('.sheet button',label)
  const visit=async(url,width,selector)=>{
    await call('Emulation.setDeviceMetricsOverride',{width,height:870,mobile:width<768,deviceScaleFactor:1})
    await call('Page.navigate',{url})
    await until('!!document.querySelector('+JSON.stringify(selector)+')?.checkVisibility()')
    assert.ok(await evaluate('document.documentElement.scrollWidth<=innerWidth'))
    assert.ok(await evaluate('!document.querySelector(".drawer")'))
  }
  const fill=async(selector,value)=>{
    const target='document.querySelector('+JSON.stringify(selector)+')'
    await until(target+'?.checkVisibility() && !'+target+'.disabled')
    await evaluate('(()=>{const f='+target+';Object.getOwnPropertyDescriptor(Object.getPrototypeOf(f),"value").set.call(f,'+
      JSON.stringify(value)+');for(const k of ["input","change"])f.dispatchEvent(new Event(k,{bubbles:true}))})()')
  }
  const includes=text=>until('document.querySelector(".card-content")?.innerText.includes('+JSON.stringify(text)+')')
  await visit(boss,1440,'.x-drop')
  await click('.x-drop')
  await fill('.sheet textarea','# 测试选题一\n口播：这是审稿用的口播内容。\n\n# 测试选题二\n口播：暂时不送审。')
  await click('.sheet button.btn.primary','识别稿件 ')
  await until('document.querySelectorAll(".import-list input").length===2')
  await click('.import-list > div:nth-child(2) input')
  for(const [k,v] of Object.entries({assignedShooterId:'shoot',assignedEditorId:'edit',assignedReviewerId:'review',destinationId:'duanzong_b'})){
    await until('!!document.querySelector(".sheet [name='+k+'] option[value='+v+']")')
    await fill('.sheet [name='+k+']',v)
  }
  await click('.x-approve .btn.primary')
  await includes('审稿用的口播')
  const cards=(await env.request('/workbench/videos',undefined,200,'review')).videos.filter(v=>v.manuscriptRequired)
  assert.equal(cards.length,1)
  assert.equal(cards[0].topicTitle,'测试选题一')
  const id=cards[0].videoId
  const read=who=>env.request('/workbench/videos/'+id+'/detail',undefined,200,who)
  assert.equal((await read('review')).latestManuscript.reviewStatus,'submitted')
  assert.ok(!(await read('shoot')).allowedActions.includes('handoff.submit'))
  await button('退改')
  await fill('.card-content textarea','请补充开头案例')
  await button('确认退回修改')
  await includes('请补充开头案例')
  assert.equal((await read('review')).latestManuscript.reviewStatus,'returned')
  await fill('.card-content textarea','已补充开头案例。')
  await button('修改后重新送审')
  await includes('已补充开头案例')
  await button('确认稿件并派拍 ')
  await includes('拍摄时间')
  assert.ok((await read('shoot')).allowedActions.includes('handoff.submit'))
  const open=async(url,width)=>{
    await visit(url+'#make?page=board&card='+id,width,'.crew-receive')
    assert.ok(await evaluate('document.querySelector(".sheet").scrollWidth<=innerWidth'))
  }
  await open(shooter,390)
  assert.equal(await evaluate('document.querySelectorAll("a[href^=\\"/media/studio\\"]").length'),0)
  await fill('.crew-send input','https://www.alipan.com/s/TEST-clip-one 提取码：2b8x')
  await until('document.querySelector(".crew-send [role=status]")?.innerText.includes("SRT")')
  await fill('.crew-send input','https://pan.baidu.com/s/TEST-clip-one 提取码：2b8x')
  await until('!document.querySelector(".crew-send [role=status]")')
  await click('.crew-send .btn.primary')
  await includes('等待接收')
  assert.equal((await read('edit')).handoff.status,'submitted')
  await open(editor,1280)
  await button('链接有问题')
  await fill('.crew-receive input[maxlength="300"]','素材缺少第二段口播')
  await button('请拍摄补链接')
  await includes('素材缺少第二段口播')
  assert.equal((await read('shoot')).handoff.status,'rejected')
  await open(shooter,390)
  await fill('.crew-send input','https://pan.baidu.com/s/TEST-clip-two 提取码：3k6g')
  await button('重新交片')
  await includes('等待接收')
  assert.equal((await read('edit')).handoff.rawVersion,2)
  await open(editor,1280)
  await button('确认接收，开始剪辑')
  await includes('已接收')
  await includes('领取网盘链接与提取码')
  await until('!!document.querySelector(".card-content input[name=bundle]")')
  const done=await read('edit')
  assert.deepEqual([done.handoff.status,done.handoff.rawVersion],['accepted',2])
  assert.ok(done.allowedActions.includes('cut.upload'))
  assert.doesNotMatch(JSON.stringify(done),/TEST-clip|2b8x|3k6g|shareUrl|passcode/)
  assert.deepEqual(writes.map(([who])=>who),['review','review','review','review','shoot','edit','shoot','edit'])
  assert.ok(writes.every(([,path])=>!path.endsWith('/access')))
  assert.deepEqual(errors,[])
})
