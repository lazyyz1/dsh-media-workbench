import assert from 'node:assert/strict'
import test from 'node:test'
import {desk,ready} from './support/workbench.mjs'
import {videoId} from './support/media.mjs'
import {today} from '../web/core/calendar.mjs'

test('同片档案直接回到单片复盘，日报和销售数字各自成组，空选不发起导出预览',async t=>{
  const {env,visit,tab,hit,until,evaluate,requests,errors,viewport}=await desk(t,'review',{extra:false})
  const {request}=env
  const account={platform:'douyin',accountId:'account'}
  const businessDate=today()
  const windowStart=Date.parse(businessDate+'T00:00:00+08:00')
  const row={...account,businessDate,windowStart,windowEnd:windowStart+86400000,windowKind:'daily',
    attributionLevel:'exact_video',videoId,planId:'TEST-REPORT',totalPlays:532,platformAddUsers:8,cashSpendFen:2300}
  const {snapshots}=await request('/imports/ad-candidates',{sourceKind:'manual_verified',rows:[row]},200,'review')
  await request('/imports/ad-candidates/'+snapshots[0].snapshotId+'/confirm',{},200,'review')
  const {shortLinkId}=await request('/videos/'+videoId+'/short-links',{...account,trackingCode:'TEST-SOURCE'},200,'review')
  await request('/sales-quality',{shortLinkId,businessDate,sourceRefHash:'c'.repeat(64),
    platformAdds:8,netNewLeads:5,validConsults:0,closedDeals:null},200,'review')
  await visit('#dossier/'+videoId,'.vx-tabs')
  const archive=()=>hit('.vx-tabs button','档案资料')
  await archive()
  const count=requests.length
  await hit('button','生成脱敏预览')
  await until('[...document.querySelectorAll(".vx-box [role=alert]")].some(n=>n.innerText.includes("至少选"))')
  assert.ok(!requests.slice(count).some(path=>path.endsWith('/external-briefs/preview')))
  assert.deepEqual(await evaluate('[...document.querySelectorAll(".vx-box .vx-pairs dd")].map(n=>n.innerText)'),['532','¥23.00','8'])
  await hit('button','打开单片复盘 →')
  await hit('button','查看追踪码与反馈')
  await until('!!document.querySelector("[data-sale]")')
  assert.equal(await evaluate('location.hash'),'#dossier/'+videoId)
  assert.deepEqual(await evaluate('[...document.querySelectorAll("[data-sale] .vx-pairs dd")].map(n=>n.innerText)'),
    ['5','0','—'])
  for (const width of [1440,375]) {
    await viewport(width,812)
    assert.ok(await evaluate('!!document.querySelector("[data-sale] .vx-pairs") && [...document.querySelectorAll("[data-sale] .vx-pairs")].every(n=>n.children.length>=3 && n.scrollWidth<=n.clientWidth)'))
    assert.ok(await evaluate('document.documentElement.scrollWidth<=innerWidth'))
  }
  assert.deepEqual(errors,[])
})

test('一视频一档导出可直接阅读的 Markdown，标题与片号各自成段',async t=>{
  const {visit,evaluate,hit,until,errors}=await desk(t,'review',{extra:false})
  await visit('#dossier/'+videoId,'.vx-tabs')
  const title=await evaluate('document.querySelector(".vx-heading h1").innerText')
  await evaluate(`(()=>{
    const create=URL.createObjectURL
    URL.createObjectURL=blob=>{if(blob.type.startsWith("text/markdown")) window.exportBody=blob.text();return create(blob)}
    HTMLAnchorElement.prototype.click=function(){window.exportName=this.download}
  })()`)
  await hit('.vx-actions button','导出档案')
  await until('!!window.exportBody')
  assert.equal(await evaluate('window.exportName'),videoId+'.md')
  const markdown=await evaluate('window.exportBody')
  assert.deepEqual(markdown.split('\n\n').slice(0,2),['# '+title,videoId])
  assert.deepEqual(errors,[])
})

test('从二创档案点原作、从原作点子片，都保持档案视图和非财务权限',async t=>{
  const {env,visit,hit,until,evaluate,requests,errors}=await desk(t,'review')
  env.db.exec("UPDATE media_role_grants SET role='ops' WHERE person_id='review';UPDATE media_account_grants SET can_view_funds=0")
  env.db.prepare("UPDATE video_cards SET parent_video_id=?,remake_variable='开头' WHERE video_id='TEST-OTHER-002'").run(videoId)
  const parent=env.db.prepare('SELECT topic_title FROM video_cards WHERE video_id=?').get(videoId).topic_title
  await visit('#dossier/TEST-OTHER-002','.vx-tabs')
  for(const [title,id] of [[parent,videoId],['测试作品','TEST-OTHER-002']]){
    await hit('.vx-tabs button','档案资料')
    await hit('.vx-box a',title)
    await until('document.querySelector(".vx-heading h1")?.textContent==='+JSON.stringify(title))
    assert.equal(await evaluate('location.hash'),'#dossier/'+id)
    assert.equal(await evaluate('document.querySelectorAll(".vx-box [data-sale],.vx-box [data-scope]").length'),0)
    assert.ok(!await evaluate('document.querySelector(".vx-tabs").textContent.includes("投流数据")'))
  }
  assert.ok(!requests.some(path=>/ad-candidates|\/insights|\/performance|archive-options/.test(path)))
  assert.deepEqual(errors,[])
})

test('原版档案只在展开时读取当前精剪字幕，支持按时间回放，收起后清除；无播放权不取正文', {timeout:35000},async t=>{
  let who='review'
  const {env,visit,hit,until,evaluate,requests,errors,call}=await desk(t,()=>who,{extra:false})
  await ready(env,{notes:false})
  const path='/videos/'+videoId
  const {latestCut}=await env.request(path+'/detail')
  const target=path+'/cuts/'+latestCut.cutVersionId
  const {version}=await env.request(target+'/transcript',{version:latestCut.version,format:'srt',
    content:'1\n00:00:00,000 --> 00:00:00,500\n测试提问\n\n2\n00:00:00,750 --> 00:00:01,800\n第二段课堂观察'})
  await env.request(target+'/approve',{version},200,'review')
  await visit('#dossier/'+videoId,'.vx-tabs')
  await hit('.vx-tabs button','档案资料')
  assert.ok(!requests.some(p=>p.endsWith('/creative')))
  await hit('button','查看成片与文字稿')
  await until('document.body.textContent.includes("第二段课堂观察")')
  assert.equal(requests.filter(p=>p.endsWith(target+'/creative')).length,1)
  assert.match(await evaluate('document.body.textContent'),/剪辑上传稿 · 2 段/)
  await hit('.vx-box button','00:00.8')
  await until('document.querySelector("video").currentTime>=0.74')
  await hit('button','收起文字稿')
  await until('!document.body.textContent.includes("第二段课堂观察")')
  who='shoot'
  requests.length=0
  await call('Page.reload',{ignoreCache:true})
  await until('!!document.querySelector(".vx-tabs") && !document.querySelector(".vx-tabs").textContent.includes("投流数据")')
  await hit('.vx-tabs button','档案资料')
  assert.ok(await evaluate('document.body.textContent.includes("当前岗位没有本版回放权限")'))
  assert.ok(!requests.some(p=>/\/creative|\/playback|\/transcript|archive-options|\/insights/.test(p)))
  assert.deepEqual(errors,[])
})

test('原版外发参考按结构预览，明确批准才可导出，不含原稿和内部数据', {timeout:30000},async t=>{
  const {env,visit,hit,until,evaluate,requests,errors}=await desk(t,'review',{extra:false})
  const path='/videos/'+videoId
  const {version}=await env.request(path+'/detail')
  await env.request(path+'/manuscripts',{version,contentMarkdown:'标题：测试文稿\n口播：此句不得出现在外发参考'},200,'review')
  await visit('#dossier/'+videoId,'.vx-tabs')
  await hit('.vx-tabs button','档案资料')
  await hit('input[name=skeleton][value=question]')
  await hit('input[name=skeleton][value=summary]')
  await hit('button','生成脱敏预览')
  await until('document.body.textContent.includes("批准该预览")')
  assert.ok(!await evaluate('document.body.textContent.includes("导出获批参考")'))
  const brief=(await env.request(path+'/detail',undefined,200,'review')).briefs[0]
  assert.deepEqual(brief.preview.skeleton,['用一个问题开场','归纳要点'])
  assert.doesNotMatch(JSON.stringify(brief.preview),/此句不得|internal|资金|现金消耗/)
  await hit('button','批准该预览')
  await until('document.body.textContent.includes("导出获批参考")')
  assert.equal(requests.filter(r=>r.endsWith('/external-briefs/'+brief.exportId+'/approve')).length,1)
  assert.equal((await env.request(path+'/detail',undefined,200,'review')).briefs[0].status,'approved')
  assert.ok(!requests.some(p=>p.endsWith('/export')))
  assert.deepEqual(errors,[])
})
