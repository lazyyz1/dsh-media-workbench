import test from 'node:test'
import assert from 'node:assert/strict'
import {buildDossierV2Plan} from '../server/feishu/dossier-renderer.mjs'
import {dossierContext} from './support/feishu.mjs'
import {desk,ready} from './support/workbench.mjs'
import {videoId,videos} from './support/media.mjs'

test('单片档案缺展示数时不拿付费播放计算 CPM，也不据此给出点击率结论',t=>{
  const {dossier}=dossierContext(t)
  const text=impressions=>JSON.stringify(buildDossierV2Plan({...dossier,metrics:{
    ...dossier.metrics,spendFen:25500,paidPlays:3500,totalPlays:4860,clickPeople:92,impressions
  }}).descendants)
  for(const exposure of [undefined,0,null]){
    const report=text(exposure)
    assert.ok(report.includes('CPM 待核'))
    assert.ok(!report.includes('点击转化活跃')&&!report.includes('点击偏平'))
  }
  assert.ok(text(10000).includes('CPM ¥25.50'))
  assert.ok(text(10000).includes('点击转化活跃'))
  assert.ok(text(10000).includes('千次付费播放 ¥72.86'))
})

test('运营从发布安排直接代填并更正同一回执，不必切换到审片台', {timeout:35000},async t=>{
  const {env,visit,hit,tab,until,evaluate,errors}=await desk(t,'review',{extra:false})
  await ready(env,{notes:false})
  const item=await env.request('/workbench'+videos+'/detail',undefined,200,'review')
  const cut=item.latestCut
  const {approvalId}=await env.request(videos+'/cuts/'+cut.cutVersionId+'/approve',{version:cut.version},200,'review')
  const {taskId}=await env.request(videos+'/publish-tasks',{approvalId,platform:'douyin',accountId:'account'},200,'review')
  await env.request('/publish-tasks/'+taskId+'/claim',{version:1},200,'edit')
  env.db.exec("UPDATE media_role_grants SET role='ops' WHERE person_id='review';UPDATE media_account_grants SET can_view_funds=0")
  await visit('#make?page=board&card='+videoId,'.post-item')
  assert.ok(await evaluate('document.querySelector(".post-item").textContent.includes("代填")'))
  assert.ok(await evaluate('!!document.querySelector(".post-item label input:not([type])")'))
  for(const i of [0,1]){
    if(i)await hit('.post-item button','更正回执')
    await evaluate(`(()=>{
      const set=(text,value)=>{
        const input=[...document.querySelectorAll('.post-item label')].find(el=>el.textContent.includes(text)).querySelector('input')
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,value)
        input.dispatchEvent(new Event('input',{bubbles:true}))
      }
      set('作品编号','TEST-POST-${i}')
      ${i===0?"set('实际发布时间','2026-01-01T08:00')":"set('更正原因','测试发布回执')"}
    })()`)
    await hit('.post-item button',i?'保存更正':'保存发布回执')
    await until('document.querySelector(".post-record")?.textContent.includes("TEST-POST-'+i+'")')
    await until('document.querySelectorAll(".post-record .revision").length==='+String(i+1))
    if(!await evaluate('document.querySelector(".post-record details").open'))await hit('.post-record summary')
    assert.equal(await evaluate('document.querySelectorAll(".post-record details[open] .revision").length'),i+1)
    assert.ok(await evaluate('document.querySelector(".post-record details").textContent.includes("TEST-POST-0")'))
    assert.ok(await evaluate('[...document.querySelectorAll(".post-record .revision .byline")].every(n=>n.textContent.includes("edit")&&n.textContent.includes("review"))'))
    assert.equal(await evaluate('location.pathname'),'/media')
    assert.equal(await evaluate('location.hash.includes("page=board")'),true)
  }
  const final=await env.request('/workbench'+videos+'/detail',undefined,200,'review')
  assert.deepEqual(final.publishTasks[0].revisions.map(x=>[x.actualPublisherId,x.recordedByPersonId]),[['edit','review'],['edit','review']])
  assert.deepEqual(errors,[])
})
