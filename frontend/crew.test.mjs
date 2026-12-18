import {test} from 'node:test'
import assert from 'node:assert/strict'
import {buildSync} from 'esbuild'
import {fileURLToPath} from 'node:url'
const home=fileURLToPath(new URL('.',import.meta.url))
const {outputFiles}=buildSync({stdin:{contents:`
 export * from './拍剪联调/core/model'
 export * from './拍剪联调/productionSchedule'
 export * from './拍剪联调/creativeFacts'
 export {canDeliver, canShoot, responsibilities} from './拍剪联调/permissions'
 export {provideRaw, receiveFootage,deliverBatch} from './拍剪联调/scheduling'
 export {readManuscripts} from './拍剪联调/mdReader'
 export {demo} from './拍剪联调/core/seed'
 export {normalizeDB} from './拍剪联调/core/storage'
 export {projectedCard} from './拍剪联调/core/projection'
`,resolveDir:home},platform:'node',bundle:true,write:false,format:'esm'})
const u=await import('data:text/javascript;base64,'+Buffer.from(outputFiles[0].contents).toString('base64'))
const newDemo=()=>{
 const d=u.normalizeDB(u.demo())
 const [boss,ops,camera,editor,other]=d.members
 return {d,boss,ops,camera,editor,other,c:d.cards[2]}
}
const text='原片 https://drive.example.invalid/newmovie 提取码：a3b8'
test('默认分工独立，所有样片均指向不同的拍摄人和剪辑人',()=>{
 const {d,camera,editor,c}=newDemo()
 assert.equal(d.defaults.worker,camera.id)
 assert.equal(d.defaults.editor,editor.id)
 assert.ok(d.cards.every(v=>v.worker!==u.editor(v)))
 assert.equal(u.editor({...c,editor:''}),'')
 assert.ok(!camera.rights.includes('剪辑')&&!camera.rights.includes('发布'))
 assert.ok(!editor.rights.includes('拍摄'))
 assert.ok(u.responsibilities(d,{...c,editor:camera.id}).length>0)
})
test('拍摄交给指定剪辑，其他拍摄、剪辑、老板均不能冒领交片',()=>{
 const {d,camera,editor,other,c,boss}=newDemo()
 for(const m of [editor,other,boss])assert.throws(()=>u.provideRaw(c,m,text))
 assert.throws(()=>u.provideRaw(c,camera,'http://drive.example.invalid'))
 assert.throws(()=>u.provideRaw(c,camera,text+' '+text))
 u.provideRaw(c,camera,text,'第二遍最好')
 assert.equal(c.rawNote,'a3b8');assert.equal(c.footageMemo,'第二遍最好')
 assert.equal(u.mine(d,c,camera),false);assert.equal(u.mine(d,c,editor),true)
 assert.equal(u.canDeliver(c,editor),false)
 assert.throws(()=>u.receiveFootage(c,{...editor,id:'other'}))
 u.receiveFootage(c,editor)
 assert.equal(u.canDeliver(c,camera),false);assert.equal(u.canDeliver(c,editor),true)
 assert.throws(()=>u.receiveFootage(c,editor))
 assert.equal(u.projectedCard(c).acceptedBy,editor.id)
 assert.equal(u.projectedCard(c).footageMemo,'第二遍最好')
})
test('退回补链、重新接收、拍摄改链后原接收结果失效',()=>{
 const {d,camera,editor,c}=newDemo()
 u.provideRaw(c,camera,text,'用第3遍')
 u.receiveFootage(c,editor,'权限不足')
 assert.equal(c.raw,'');assert.ok(u.mine(d,c,camera));assert.ok(!u.mine(d,c,editor))
 assert.equal(c.linkIssue,'权限不足');assert.throws(()=>u.receiveFootage(c,editor))
 u.provideRaw(c,camera,text.replace('newmovie','updated'))
 assert.equal(c.linkIssue,undefined);assert.equal(c.footageMemo,'用第3遍')
 u.receiveFootage(c,editor);assert.ok(u.canDeliver(c,editor))
 u.provideRaw(c,camera,text)
 assert.ok(!u.canDeliver(c,editor))
 assert.ok(u.awaitingCut(c))
})
test('同场两条原片分别接收，互不覆盖',()=>{
 const {d,camera,editor,c}=newDemo()
 c.shootGroupId='g';c.slot='2026-12-18T11:00'
 const c2={...structuredClone(c),id:'second'}
 u.deliverBatch([c,c2],camera,text);u.receiveFootage(c,editor)
 assert.ok(u.canDeliver(c,editor));assert.ok(!u.canDeliver(c2,editor))
})
test('外部 Agent 返稿按篇识别参考编号，口播不携带编号',()=>{
 const cards=u.readManuscripts('# 第一篇\n参考案例：DZ-261211-01\n口播：开场先说家长关心什么。\n\n# 第二篇\n参考案例：review-natural-123\n口播：第二篇是课堂演示。','test.md',false)
 assert.equal(cards.length,2)
 assert.equal(cards[0].ref,'DZ-261211-01')
 assert.equal(cards[1].ref,'review-natural-123')
 assert.ok(cards.every(c=>!c.script.includes('参考案例')))
})

test('团队看板按主责分配，审批中、已完成、取消的片不进在制队列',()=>{
 const {d,camera,editor,other,boss,c}=newDemo()
 const ids=m=>u.teamRows(d,m).map(x=>x.id)
 assert.deepEqual(ids(camera),ids(editor))
 assert.deepEqual(ids(camera),ids(boss))
 assert.ok(!ids(camera).includes(d.cards[0].id))
 assert.ok(!ids(camera).includes(d.cards[7].id))
 assert.ok(u.teamRows(d,camera,'mine').includes(c))
 assert.ok(!u.teamRows(d,editor,'mine').includes(c))
 assert.ok(u.teamRows(d,editor,'related').includes(c))
 assert.equal(u.canSeeFull(d,c,other),false)
 assert.equal(u.canSeeFull(d,c,editor),true)
 c.canceled=true
 assert.ok(!ids(camera).includes(c.id))
})
test('交片和退回补链实时切换主责，补链回摄影且进入需跟进',()=>{
 const {d,camera,editor,c}=newDemo()
 u.provideRaw(c,camera,text)
 assert.equal(u.step(c),'receive')
 assert.ok(u.teamRows(d,editor,'mine').includes(c))
 assert.ok(!u.teamRows(d,camera,'mine').includes(c))
 assert.ok(u.teamRows(d,camera,'related').includes(c))
 u.receiveFootage(c,editor,'链接没有权限')
 assert.equal(u.step(c),'shoot')
 assert.ok(u.teamRows(d,camera,'mine').includes(c))
 assert.ok(u.teamRows(d,camera,'follow').includes(c))
 assert.ok(!u.teamRows(d,editor,'mine').includes(c))
 u.provideRaw(c,camera,text)
 u.receiveFootage(c,editor)
 assert.equal(u.step(c),'edit')
})
test('初剪可看不会重复成为老板的必办，审片和发布随状态交接',()=>{
 const {d,boss,editor}=newDemo()
 assert.ok(u.mine(d,d.cards[4],boss))
 assert.ok(!u.mineOnTeam(d,d.cards[4],boss))
 assert.ok(u.mineOnTeam(d,d.cards[4],editor))
 assert.ok(u.mineOnTeam(d,d.cards[5],boss))
 assert.ok(u.mineOnTeam(d,d.cards[6],editor))
 assert.equal(u.step(d.cards[7]),'done')
})
test('剪辑排期校验分工、交期和同一剪辑时间冲突',()=>{
 const {d,c,camera,editor,boss,other}=newDemo()
 const slot='2034-07-02T10:00',cut='2034-07-02T12:00',due='2034-07-03T18:00'
 c.slot=slot
 assert.throws(()=>u.scheduleEdit(d,c,camera,cut,due))
 assert.throws(()=>u.scheduleEdit(d,c,other,cut,due))
 assert.throws(()=>u.scheduleEdit(d,c,editor,cut,due))
 assert.throws(()=>u.scheduleEdit(d,c,boss,cut,slot))
 assert.throws(()=>u.scheduleEdit(d,c,boss,'2034-07-02T09:45',due))
 u.scheduleEdit(d,c,boss,cut,due)
 assert.throws(()=>u.scheduleEdit(d,d.cards[3],boss,cut,due),/另选开剪/)
 u.scheduleEdit(d,c,editor,'2034-07-02T12:40',due)
 assert.equal(u.projectedCard(c).editSlot,'2034-07-02T12:40')
 assert.equal(u.normalizeDB(d).cards[2].due,due)
 assert.equal(c.history[0].actorId,editor.id)
 assert.equal(u.attention(c,'2034-07-03T18:01'),'成片逾期')
})
test('周排期跨年和周日边界、已发双端、无时间任务均按原记录展示',()=>{
 assert.deepEqual(u.weekOf('2027-01-03'),['2026-12-28','2026-12-29','2026-12-30','2026-12-31','2027-01-01','2027-01-02','2027-01-03'])
 assert.equal(u.weekOf('2027-01-03',1)[0],'2027-01-04')
 const {d,c,boss}=newDemo()
 assert.deepEqual(u.milestones(c),[])
 u.scheduleEdit(d,c,boss,'2031-01-02T09:00','2031-01-03T17:00')
 assert.deepEqual(u.milestones(c).map(e=>e.kind),['edit','due'])
 assert.equal(u.milestones(d.cards[7]).filter(e=>e.kind==='post').length,1)
})

test('未来拍摄优先看稿，拍摄到点才提示交原片，已交后不再提示',()=>{
 const {c,camera}=newDemo()
 c.slot='2030-11-23T12:00'
 assert.equal(u.currentTask(c,'2030-11-23T11:59'),'看拍摄稿')
 assert.equal(u.currentTask(c,c.slot),'拍摄并交原片')
 assert.equal(u.attention(c,c.slot),'拍摄到点')
 u.provideRaw(c,camera,text)
 assert.equal(u.currentTask(c,c.slot),'确认接收原片')
 assert.equal(u.attention(c,c.slot),'')
})
test('排期与周视图的交期跟随审片人，初剪与成片分别标记',()=>{
 const {d,boss,editor}=newDemo()
 const cutting=d.cards[4],checking=d.cards[5]
 assert.equal(u.milestones(cutting).find(e=>e.kind==='edit').done,true)
 assert.equal(u.milestones(cutting).find(e=>e.kind==='due').by,editor.id)
 assert.equal(u.milestones(checking).find(e=>e.kind==='due').by,boss.id)
 assert.equal(u.milestones(checking).find(e=>e.kind==='due').done,false)
})

test('库存按可首发成片计数，缺发布基准不估算天数，撤权和平台审核排除',()=>{
 const {d}=newDemo(),film=d.cards[6]
 assert.equal(u.reserve([film])[0].stock.length,1)
 assert.equal(u.reserve([film])[0].remaining,undefined)
 film.publishTasks[0].status='platform_review'
 assert.equal(u.reserve([film])[0].stock.length,0)
 film.publishTasks[0].status='pending'
 film.grants[0].revokedAt=new Date().toISOString()
 assert.equal(u.reserve([film])[0].stock.length,0)
})
test('首发时间取最早回执，多平台只计一条，样片按出镜人分组',()=>{
 const {d}=newDemo(),a=d.cards[7],b=d.cards[6]
 const r=a.receipts[0]
 const newId='check-second-acc'
 a.targets.push('dy')
 a.publishTasks.push({...a.publishTasks[0],accountId:'dy',id:newId,receiptId:'second-post'})
 a.receipts.push({...r,id:'second-post',url:'https://v.douyin.com/DouyinTrial1218/',account:'dy',taskId:newId,platform:'抖音',key:'抖音:short-DouyinTrial1218'})
 assert.equal(u.receiptsFor(a).length,2)
 assert.equal(u.reserve([a,b])[0].releases.length,1)
 assert.equal(u.reserve([a,b])[0].remaining,14)
})
test('制作按中位数统计，缺失时间不补零，倒序时间不算总时长',()=>{
 const {d}=newDemo()
 assert.equal(u.median([20,30,300,undefined]),30)
 assert.equal(u.median([500,0]),250)
 const c=d.cards[7],r=c.receipts[0]
 c.rawProvidedAt=undefined;c.acceptedAt=undefined
 const x=u.durationReport(c)
 assert.ok(x.total>=0);assert.equal(x.parts[1],undefined)
 r.at='2023-01-02T12:00'
 assert.equal(u.durationReport(c).total,undefined)
})
test('返修区分实际退回、普通建议和撤回；明确分类优先',()=>{
 const {d}=newDemo()
 const c=d.cards[5],v=c.clips.at(-1)
 v.notes=[{id:'x',text:'请核对错别字',at:0},{id:'y',text:'配乐调小一点',at:3,category:'节奏'},{id:'z',text:'构图',withdrawnAt:'2026-12-01'}]
 const notes=u.notesFor([c])
 assert.equal(notes.length,2)
 assert.equal(notes[0].tag,'字幕');assert.equal(notes[1].tag,'节奏')
 assert.equal(notes[0].returned,false)
 v.decision='需修改'
 assert.equal(u.notesFor([c]).filter(r=>r.open).length,2)
 v.notes[0].done=true
 assert.equal(u.notesFor([c]).filter(r=>r.open).length,1)
 assert.equal(u.inferTag('背景音乐太响'),'声音')
})
test('工作日报使用人员 ID 和操作日，不能用相同名字认领别人的工作',()=>{
 const {d,c,camera,editor}=newDemo()
 u.provideRaw(c,camera,text)
 u.receiveFootage(c,editor)
 const db={...d,cards:[u.projectedCard(c)]}
 assert.equal(u.dailyFacts(db,camera).events.length,1)
 assert.equal(u.dailyFacts(db,editor).events.length,1)
 assert.equal(u.dailyFacts(db,{...camera,id:'another'}).events.length,0)
 assert.equal(u.dailyFacts(db,camera,'2020-01-01').events.length,0)
 assert.ok(!u.dailyFacts(db,camera).text.includes('example.invalid'))
})
test('创作关系用母片和已知来源编号去重；排除自引用、同名误连、示例与未知编号',()=>{
 const {d}=newDemo()
 const a=d.cards[2],b=d.cards[3],c=d.cards[4]
 b.title=a.title
 const refs=new Map([[100,{key:a.id,card:a,title:a.title}]])
 assert.equal(u.creativeLinks([a,b,c],[],refs).length,0)
 b.parentId=a.id
 const links=u.creativeLinks([a,b,c],[{cardId:b.id,from:100},{cardId:c.id,refs:[{source:100},{source:100},{source:900}]},{cardId:a.id,from:100}],refs)
 assert.equal(links.length,2)
 assert.equal(u.creativeLinks([a,c],[{cardId:c.id,from:100,example:true}],refs).length,0)
})


test('日报保留初剪后的精剪待办，老板可选查看初剪不当成必办',()=>{
 const {d,boss,editor}=newDemo()
 assert.ok(u.dailyFacts(d,editor).tasks.some(x=>x.c.id===d.cards[4].id))
 assert.equal(u.dailyFacts(d,boss).tasks.some(x=>x.c.id===d.cards[4].id),false)
})
test('创作图只显示单素材的独立金额，混投及拍摄、剪辑不返回金额',()=>{
 const {d,boss,camera,editor}=newDemo()
 const get=m=>u.receiptAd(d,m,'case-0','post-0')
 assert.equal(get(boss).spend,60000)
 assert.equal(get(boss).adds,24)
 assert.equal(get(boss).excluded,1)
 assert.equal(get(boss).spend / get(boss).adds,2500)
 assert.equal(get(camera),undefined);assert.equal(get(editor),undefined)
 d.media.plans.find(p=>p.id==='plan-0').isMultiCreative=true
 assert.equal(get(boss),undefined)
})
test('创作图只在同账号、同统计窗口、同来源时展示首日差值',()=>{
 const {d}=newDemo()
 const a=d.cards.find(c=>c.id==='case-0'), b=d.cards.find(c=>c.id==='case-1')
 assert.equal(u.compareDayOne(d,a,b).finish,-7)
 d.media.organic.find(r=>r.receiptId==='post-1'&&r.window==='24h').source='另一个口径'
 assert.equal(u.compareDayOne(d,a,b),undefined)
})
