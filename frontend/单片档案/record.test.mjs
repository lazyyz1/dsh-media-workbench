import {test} from 'node:test'
import assert from 'node:assert/strict'
import {historic,archiveUrl,derived,campaign,result,clips,id,exercises,asLesson,asMarkdown,asPacket,formattedScript,briefText} from './record.mjs'
import {frameSet} from './export.mjs'
import {start} from '../server.mjs'
test('原声内容按时序连续覆盖整片，10 段均有对应静帧，原稿不伪造',()=>{
 const images=frameSet()
 assert.equal(clips.length,10)
 assert.equal(historic.history.originalScript,null)
 assert.equal(historic.missing.validLeads,null)
 for(const [i,s] of clips.entries()){
   assert.equal(s.start,i?clips[i-1].end:0)
   assert.ok(s.start<=Number(s.frame)&&Number(s.frame)<s.end&&images[s.frame].startsWith('data:image/jpeg;'))
 }
 assert.equal(clips.at(-1).end,historic.original.seconds)
})
test('8 人按 41 人和 49 次分别复算，保留原档差异与缺失项',()=>{
 assert.deepEqual([result.costPerAddedYuan,result.addsPer10kPaid,result.clickedToAddedPercent,result.addsPer100Clicks],[40,1.98,19.5,16.3])
 assert.equal(campaign.reportedPer10k,2.00)
 assert.equal(result.pricePer1000Paid,7.90)
 assert.equal(result.visitorsPer10kPaid,10.12)
 assert.equal(derived({...campaign,added:0}).costPerAddedYuan,null)
 assert.equal(asPacket().snapshot.missing.organicPlays,null)
})
test('档案与外部参考都能追到母片，不误带内部金额；示范稿标注参考',()=>{
 assert.ok(asMarkdown().includes('每人 40 元'))
 assert.equal(asPacket().clips.length,10)
 assert.ok(formattedScript().includes('参考案例：'+id))
 for(const opt of exercises){
  const output=briefText(opt)
  assert.ok(output.includes('参考案例：'+id))
  assert.ok(!output.includes('¥')&&!output.includes('320 元')&&!output.includes('https:'))
 }
})
test('三种改稿方案依次存到隔离知识库，重试不重复，缺失留存时基线为空',async()=>{
 const {server,url}=await start({dbPath:':memory:'})
 try{
  const write=async lesson=>{
   const r=await fetch(url+'/knowledge/real',{method:'POST',headers:{'x-media-app':'studio',Origin:new URL(url).origin,'Content-Type':'application/json'},body:JSON.stringify(lesson)})
   const data=await r.json()
   assert.equal(r.status,200,JSON.stringify(data.error))
   return data
  }
  for(const [i,opt]of exercises.entries()){
   const lesson=asLesson(opt,'仅测试',[],i)
   const r=await write(lesson)
   assert.equal(r.revision,i+1);assert.equal(r.baseline,opt.id==='intro'?null:19.5)
   assert.equal((await write(lesson)).revision,i+1)
  }
 }finally{server.close();server.closeAllConnections()}
})
test('缺失值与 0 分开处理，不能把尚未核对的添加写成无人添加',()=>{
 assert.equal(derived({...campaign,added:null}).clickedToAddedPercent,null)
 assert.equal(derived({...campaign,added:0}).clickedToAddedPercent,0)
 assert.equal(derived({...campaign,spendFen:null}).costPerAddedYuan,null)
})
test('创作索引可定位到台词，拍剪清单和关联稿件按方案导出',()=>{
 const example={option:'intro',checkedByPlan:{close:[true],intro:[false,true]},relatedDrafts:[{id:'test-id',title:'测试稿'}]}
 const data=asPacket(example)
 assert.equal(data.creativeIndex.length,5)
 for(const c of data.creativeIndex)assert.equal(clips.filter(s=>s.start<=c.at&&s.end>c.at).length,1)
 for(const x of exercises)assert.equal(data.checklists[x.id].length,4)
 const body=asMarkdown(example)
 assert.ok(body.includes('- [ ] '+data.checklists.intro[0]))
 assert.ok(body.includes('- [x] '+data.checklists.intro[1]))
 assert.ok(!body.includes(data.checklists.close[0]))
 assert.ok(body.includes('测试稿（test-id）'))
})
test('单片导出只含本片投流数据，飞书复盘链接与历史凭证分开',()=>{
 const data=asPacket(),report=asMarkdown()
 assert.notEqual(archiveUrl,historic.feishu)
 assert.equal(data.archiveUrl,archiveUrl)
 assert.ok(report.includes(archiveUrl)&&report.includes(historic.feishu))
 assert.ok(!('sameBatchComparison' in data))
 assert.doesNotMatch(report+JSON.stringify(data),/DZ-261211-03|同批参照|95\.39/)
})