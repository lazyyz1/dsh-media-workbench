import test from 'node:test'
import assert from 'node:assert/strict'
import {summarize,normalizeSelection} from '../server/services/archive-scope.mjs'

const first={snapshot_id:'TEST-A',business_date:'2026-12-22',platform:'douyin',account_id:'a',plan_id:'TEST-01',total_plays:4860,
 paid_plays:3500,organic_plays:1360,click_users:92,platform_add_users:12,cash_spend_fen:25200,wechat_beans_fen:300,wechat_beans_qty:30}
const next={...first,snapshot_id:'TEST-B',plan_id:'TEST-02',total_plays:300,paid_plays:200,organic_plays:100,click_users:10,platform_add_users:2,cash_spend_fen:3000,wechat_beans_fen:0,wechat_beans_qty:0}
const sale={platform:'douyin',account_id:'a',business_date:'2026-12-22',net_new_leads:10,valid_consults:6,closed_deals:2}
test('两个授权计划分列来源，净客资只在作品计一次，缺失不补零',()=>{
 const m=summarize([first,next],[sale],[])
 assert.deepEqual([m.metrics.totalPlays,m.metrics.spendFen,m.metrics.addPeople,m.sales.total],[5160,28500,14,10])
 assert.equal(m.metrics.clickCount,null)
 assert.equal(m.ledgers.length,2)
 assert.deepEqual(m.ledgers.map(p=>[p.spendFen,p.netLeads]),[[25500,null],[3000,null]])
 assert.equal(summarize([first],[sale],[]).ledgers[0].netLeads,10)
 assert.equal(summarize([{...first,other_plans:1}],[sale],[]).ledgers[0].netLeads,null)
 assert.equal(summarize([first,next],[sale,{...sale,business_date:'2026-12-21'}],[]).sales.total,null)
 assert.throws(()=>summarize([first,first],[],[]))
 assert.throws(()=>summarize([first,{...next,total_plays:Number.MAX_SAFE_INTEGER}],[],[]))
 assert.equal(summarize([first,{...next,paid_plays:null}],[],[]).metrics.paidPlays,null)
})
test('重复、混用新旧字段、未批准范围全部拦截，自然流单列不重复统计',()=>{
 assert.throws(()=>normalizeSelection({snapshotId:'TEST-A',snapshotIds:['TEST-B']}))
 assert.throws(()=>normalizeSelection({snapshotIds:['TEST-A','TEST-A']}))
 const organic={businessDate:first.business_date,platform:first.platform,accountId:'a',organicPlays:888,play3sCount:401,playCompleteCount:222}
 assert.equal(summarize([],[],[organic]).metrics.organicPlays,888)
 assert.equal(summarize([first],[],[organic]).metrics.organicPlays,1360)
 assert.equal(summarize([],[],[organic]).metrics.completionPct,25)
})
