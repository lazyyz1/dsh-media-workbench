import test from 'node:test'
import assert from 'node:assert/strict'
import {HAITUN_SOURCE,parseHaitunPage} from '../shared/parsers/haitun-page.mjs'

const words='累计消耗金额 ￥12.50 消耗现金金额 ￥10.00 消耗微信豆金额 ￥2.50 浏览数 300 组件点击次数 11 组件点击人数 10 成功添加通讯录人数 2 成功添加通讯录成本 ￥6.25'
const base={source:HAITUN_SOURCE,basis:'同步时间',scope:'全部投放号',day:'2026-12-17',
  capturedAt:'2026-12-17T15:10:00+08:00',summary:words,report:'视频计划',totalRows:1,
  headers:['被投号ID','计划ID','平台作品ID','素材ID','消耗金额','消耗现金金额','消耗微信豆金额','微信豆数量','浏览数','组件点击次数','组件点击人数','成功添加通讯录人数','成功添加通讯录次数'],
  rows:[['TEST-account','1797868800_1000001','TEST-post','TEST-item','12.50','10.00','2.50','25','300','11','10','2','3']]}
const parse=(patch={})=>parseHaitunPage({...base,...patch},{now:Date.parse('2026-12-18T12:00:00Z')})
const error=(fn,code)=>assert.throws(fn,{code:'HAITUN_'+code,message:'HAITUN_'+code})
test('每日视频表只接受可核对的金额、人数与次数，微信豆数量独立，浏览不等于播放',()=>{
  const result=parse()
  const [row]=result.rows
  assert.equal(row.platform,'wechat_channels')
  assert.equal(row.planId,'1797868800_1000001')
  assert.deepEqual([row.cashSpendFen,row.wechatBeansFen,row.wechatBeansQty,row.spendFen],[1000,250,25,1250])
  assert.deepEqual([row.clickUsers,row.clickTimes,row.platformAddUsers,row.platformAddTimes],[10,11,2,3])
  assert.deepEqual([row.views,row.totalPlays,row.paidPlays,row.organicPlays],[300,null,null,null])
  assert.deepEqual([row.windowStart,row.windowEnd],[Date.parse('2026-12-16T16:00Z'),Date.parse('2026-12-17T16:00Z')])
  assert.equal(result.summary.wechatBeansQty,null)
  assert.match(result.sourceFingerprint,/^[a-f0-9]{64}$/)
  assert.equal(parse({capturedAt:'2026-12-17T09:00:00Z'}).sourceFingerprint,result.sourceFingerprint)
})
test('七行视频按可见作者和发布时间保留人工核对线索，缺失标识不自动映射',()=>{
  const summary={'累计消耗金额':'￥7.00','消耗现金金额':'7元','消耗微信豆金额':'0.00','浏览数':'1,400',
    '关注数':7,'点赞数':0,'转发数':7,'评论数':0,'组件点击次数':14,'组件点击人数':7,
    '成功添加通讯录次数':0,'成功添加通讯录人数':0,'成功添加通讯录成本':'--'}
  const table={summary,headers:['视频名称','发布时间','作者',...Object.keys(summary)],totalRows:7,
    rows:Array.from({length:7},(_,i)=>['同名测试作品','2026-12-16 11:00:0'+i,'演示被投号','￥1.00','1','0','200','1','0','1','0','2','1','0','0','￥0.00'])}
  const r=parse(table)
  assert.equal(r.summary.costFen,null)
  assert.equal(r.rows.length,7)
  assert.equal(new Set(r.rows.map(x=>x.sourceFingerprint)).size,7)
  assert.ok(r.rows.every(x=>x.attributionLevel==='unmatched' && x.accountId===null &&
    x.platformPostId===null && x.planId===null && x.ownerLabel==='演示被投号' && x.costFen===null))
  assert.equal(parse({...table,rows:[...table.rows].reverse()}).sourceFingerprint,r.sourceFingerprint)
  error(()=>parse({...table,totalRows:8}),'INCOMPLETE')
  error(()=>parse({...table,rows:[table.rows[0],...table.rows.slice(0,6)]}),'DUPLICATE')
  error(()=>parse({...table,summary:{...summary,浏览数:1399}}),'RECONCILE')
})
test('可见计划列表按历史累计展示，保留文本编号，投放号与被投号不可混用',()=>{
  const {rows,headers,totalRows,...data}=base
  const plan={...data,report:'计划列表',planCount:1,
    plansTSV:'计划ID\t视频标题\t投放号\t被投号\t状态\t消耗金额\t组件点击次数\t成功添加通讯录人数\t数据更新时间\n000000000000000012\t测试作品\t演示投放号 在线\t被投号甲\t加热中\t280.00\t90\t6\t2026-12-17 12:00'}
  const result=parseHaitunPage(plan)
  assert.equal(result.summary.spendFen,1250)
  assert.equal(result.rows[0].spendFen,28000)
  assert.equal(result.rows[0].accountLabel,'演示投放号')
  assert.equal(result.rows[0].accountId,null)
  assert.equal(result.rows[0].planId,'000000000000000012')
  assert.equal(result.rows[0].windowKind,'cumulative')
  assert.equal(result.rows[0].windowStart,null)
  error(()=>parseHaitunPage({...plan,planCount:2}),'INCOMPLETE')
  const summary=parseHaitunPage({...data,report:'加企微汇总'})
  assert.deepEqual(summary.rows,[])
  error(()=>parse({report:'加企微汇总'}),'INCOMPLETE')
})
test('非法时间、缺页、账号范围不明、不可解析字段、冒充日消耗和混投全部保守处理',()=>{
  for(const [key,value] of Object.entries({day:'2026-02-30',capturedAt:'2026-12-17T12:00:00'}))
    error(()=>parse({[key]:value}),'TIME')
  error(()=>parse({basis:'创建时间'}),'BASIS')
  error(()=>parse({scope:undefined}),'SCOPE')
  error(()=>parse({source:'wrong'}),'SOURCE')
  error(()=>parse({totalRows:0}),'INCOMPLETE')
  error(()=>parse({summary:words.replace('消耗现金金额 ￥10.00','')}),'SUMMARY')
  error(()=>parse({summary:words.replace('￥10.00','￥10.01')}),'RECONCILE')
  error(()=>parse({summary:words+' 组件点击人数 10'}),'DUPLICATE')
  error(()=>parse({summary:words+' 真实占用资金 11'}),'BASIS')
  const grow=(header,value)=>parse({headers:[...base.headers,header],rows:[[...base.rows[0],value]]})
  assert.equal(grow('素材数量','2').rows[0].attributionLevel,'mixed_unattributed')
  error(()=>grow('计划编号','TEST-other'),'DUPLICATE')
  error(()=>grow('私人备注','TEST'),'COLUMN')
  error(()=>grow('视频标题','https://example.invalid/test'),'UNSAFE')
  error(()=>grow('视频标题','TEST 13800000000'),'UNSAFE')
  error(()=>parse({rows:[['TEST-account','4e12',...base.rows[0].slice(2)]]}),'ID')
  error(()=>parse({rows:[['TEST-account',932,...base.rows[0].slice(2)]]}),'ID')
  error(()=>parse({accountId:'TEST-wrong-scope'}),'SCOPE')
  error(()=>parse({summary:'登录验证 '+words}),'UNSAFE')
  const input={...base}
  let read=false
  Object.defineProperty(input,'private',{get(){read=true}})
  error(()=>parseHaitunPage(input),'SCHEMA')
  assert.equal(read,false)
})

