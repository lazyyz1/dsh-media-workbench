import test from 'node:test'
import assert from 'node:assert/strict'
import {needsDecision,needsMetrics,followUp} from './followUp.mjs'
const a={cardId:'A',id:1,pending:true}, b={cardId:'A',id:2,purpose:'natural'},c={cardId:'A',id:3,purpose:'paid'}
test('同一条成片的多次发布，分别交接并按来源补数',()=>{
 const obs=[{id:2,type:'organic'},{id:3,type:'all'}]
 assert.deepEqual([a,b,c].filter(v=>followUp(v,obs)),[a,c])
 assert.deepEqual([a,b,c].filter(needsDecision),[a])
 assert.deepEqual([a,b,c].filter(v=>needsMetrics(v,obs)),[c])
 assert.equal(followUp(c,[...obs,{id:3,type:'ad'}]),false)
})
test('历史素材、示例和待判断作品不计入待补指标',()=>{
 assert.equal(followUp({id:7,totals:{spend:100}},[]),false)
 assert.equal(followUp({...a,modeDemo:true},[]),false)
 assert.equal(needsMetrics(a,[]),false)
})