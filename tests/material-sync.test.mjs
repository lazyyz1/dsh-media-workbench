import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
import {randomUUID} from 'node:crypto'
import {parseMaterials} from '../shared/parsers/haitun-materials.mjs'
import {identityOf,prepareMaterials,dossierMaterial} from '../shared/parsers/material-archive.mjs'
import {openMaterialReview} from '../server/services/material-review.mjs'
import {dossierContext} from './support/feishu.mjs'
import {buildDossierV2Plan} from '../server/feishu/dossier-renderer.mjs'
import {textContent} from '../server/feishu/block-builder.mjs'
import policy from '../desktop/policy.cjs'
const range=['2026-12-11','2026-12-12']
const shared='1797004800_1554085'
const p=(id,spendFen,people,adds,day=12)=>({planId:id,spendFen,people,clicks:people,adds,addTimes:adds,
  idleFen:0,created:'2026-12-'+day+' 10:00',start:'2026-12-'+day+' 10:30',end:'2026-12-'+day+' 14:00'})
function material(stamp,...plans){
 const publishedAt='2026-12-11 '+stamp
 const sum=k=>plans.reduce((n,p)=>n+p[k],0)
 return {info:'测试同名视频 测试作者 '+publishedAt,publishedAt,planCount:plans.length,spendFen:sum('spendFen'),
   idleFen:sum('idleFen'),views:12300,clicks:sum('clicks'),people:sum('people'),shares:9,plans}
}
function input(){
 return {source:'ieh5:materials:v1',basis:'创建时间',day:range[0],through:range[1],capturedAt:new Date().toISOString(),rows:[
   material('08:30:00',p('1796918400_12345',50000,62,10,11),{...p(shared,18016,24,3),idleFen:-99}),
   material('08:45:00',p(shared,31984,36,9)),material('09:30:00',p('1796918400_12345',56,0,0,11))]}
}
const grants=input().rows.slice(0,2).map((r,i)=>({id:'TEST-DEMO-00'+(i+1),title:'测试'+i,shortTitle:'测试'+i,accountId:'test-account',
  identity:identityOf(range,r.info,r.plans.map(p=>p.planId))}))
test('素材同步只读固定报表、单周日期，三种既有预加载能力不变',async()=>{
 policy.checkRequest('materials',{day:range[0],through:range[1]})
 for(const x of [{day:range[0],through:'2026-12-18'},{day:range[1],through:range[0]},
   {day:range[0],through:range[1],url:'https://example.invalid'}])assert.throws(()=>policy.checkRequest('materials',x))
 const reader=readFileSync(new URL('../browser-helper/reader.js',import.meta.url),'utf8')
 const fn=runInNewContext(reader+';readHaitunMaterials',{location:{href:'https://example.invalid'},window:{},top:{},setTimeout})
 await assert.rejects(fn({day:range[0],through:range[1],deadline:Date.now()+500}),/PAGE_REQUIRED/)
 assert.equal(policy.materialUrl,'https://www.ieh5.com/home/short-video/material')
})
test('同名不同片、共用计划按素材核对，以平台拆分为准，缺行或错账拒绝',()=>{
 const report=parseMaterials(input())
 const items=prepareMaterials(report,grants)
 assert.equal(items.length,2)
 assert.equal(report.planCount,2)
 assert.equal(items[0].plans[1].spend+items[1].plans[0].spend,50000)
 assert.equal(items[0].plans[1].idle,null)
 assert.ok(items[0].review.why.includes('12.5%')&&items[1].review.why.includes('25%'))
 assert.ok(items[0].review.findings.some(s=>s.includes('点击更便宜')))
 const drift=input()
 drift.rows[1].plans[0].planId='1797004800_66666'
 assert.equal(prepareMaterials(parseMaterials(drift),grants).length,1)
 for(const bad of [r=>r.planCount++,r=>r.spendFen++,r=>r.plans.reverse().pop(),
   r=>r.plans[0].created='2026-12-10 14:00',r=>r.plans[0].clicks++,r=>r.plans[0].planId=r.plans[1].planId,
   r=>r.info='提取码'+r.info,r=>r.plans[0].secret='x']){
   const x=input();bad(x.rows[0]);assert.throws(()=>parseMaterials(x))
 }
})
test('保存重投自动更新同一档，撤回后不留旧判断，撤权阻止后续写入，内容不串片',async t=>{
 const ctx=dossierContext(t)
 let active=true
 const writes=[],seen=[]
 const store=openMaterialReview({path:':memory:',scope:['private'],grants:[grants[0]],range,canAccess:()=>active,
   deliver:async(item,report,authorized)=>{
     assert.ok(authorized())
     const dossier=dossierMaterial({...ctx.dossier,approvedTopic:'测试'},item,report)
     const plain=buildDossierV2Plan(dossier,{visibilityTier:'sanitized'}).descendants.map(textContent).join('\n')
     assert.doesNotMatch(plain,/针对核心商圈|预算调整|180\.16/)
     const result=await ctx.sync({dossier})
     assert.equal(result.status,'synced')
     seen.push([...ctx.client.blocks.values()].map(textContent).join('\n'))
     writes.push(result.revision)
     return {revision:result.revision,verified:true}
   }})
 t.after(()=>store.stop())
 const settle=async()=>{
   for(let t=0;t<100&&store.read().pending;t++)await new Promise(r=>setTimeout(r,5))
   assert.match(store.read().message,/飞书回读 1 \/ 1/)
   return store.read().items[0]
 }
 const r=input()
 store.store(r)
 const first=await settle()
 store.store(structuredClone(r));await settle()
 assert.equal(writes[0],writes[1])
 const patch={action:'prepare',idOfVideo:first.id,sourceId:first.plans[0].id,revision:first.history.revision,
   reason:'waste',change:'audience',goal:'cost',note:'针对核心商圈测试',targetId:first.plans[1].id}
 const key=randomUUID()
 store.review(patch,key)
 const next=await settle()
 store.review(patch,key)
 assert.match(seen.at(-1),/针对核心商圈测试/)
 assert.throws(()=>store.review(patch,randomUUID()))
 const feedback={action:'assess',idOfVideo:first.id,revision:next.history.revision,id:next.history.records[0].id,verdict:'original'}
 store.review(feedback,randomUUID());const final=await settle()
 assert.match(seen.at(-1),/优先原方案/)
 store.review({action:'withdraw',idOfVideo:first.id,revision:final.history.revision,id:feedback.id},randomUUID())
 await settle()
 assert.doesNotMatch(seen.at(-1),/针对核心商圈测试|优先原方案/)
 assert.equal(ctx.client.nodes.length,1)
 active=false
 assert.throws(()=>store.read())
 assert.throws(()=>store.store(r))
})
