import test from 'node:test'
import assert from 'node:assert/strict'
import { total,money,metrics } from '../web/core/metrics.mjs'

test('strict sums and exact safe cents',()=>{
  for (const x of [[],[null],[0,null],[100,null]]) assert.equal(total(x).value,null)
  assert.equal(total([100,null]).note,'已知部分 100，1 条缺失')
  assert.equal(total([0,null]).note,'已知部分 0，1 条缺失')
  assert.equal(total([0]).value,0)
  assert.equal(total([100,200]).value,300)
  for(const x of [[Number.MAX_SAFE_INTEGER,1],[-1],[0.2],['1']]) assert.equal(total(x).note,'数据异常')
  assert.equal(money(0),'¥0.00')
  assert.equal(money(null),'—')
  assert.equal(money(Number.MAX_SAFE_INTEGER),'¥90071992547409.91')
})
test('scope, date, daily exact only, directions, sales and attribution never blended',()=>{
  const businessDate='2026-12-22'
  const base={businessDate,windowKind:'daily',attributionLevel:'exact_video',stagingStatus:'confirmed',
    totalPlays:10,paidPlays:4,organicPlays:null,platformAddUsers:2,platformAddTimes:3,
    financial:{direction:'debit',cashSpendFen:90,wechatBeansQty:2,wechatBeansFen:30,budgetFen:200,emptySpendFen:0}}
  const rows=[base,...[{businessDate:'2026-12-21'},{windowKind:'cumulative'},{attributionLevel:'mixed_unattributed'},
    ...['candidate','conflict_halted','rejected'].map(stagingStatus=>({stagingStatus})),
    ...['credit','adjustment'].map(direction=>({financial:{...base.financial,direction}}))].map(x=>({...base,...x}))]
  const m=metrics(rows,[{businessDate,netNewLeads:7,platformAdds:12}],businessDate,businessDate)
  assert.deepEqual(m.debits,[base])
  assert.deepEqual([m.credits.length,m.adjustments.length,m.mixed.length,m.cumulative.length],[1,1,1,1])
  assert.deepEqual(['cashSpendFen','wechatBeansQty','wechatBeansFen','budgetFen','emptySpendFen','totalPlays',
    'paidPlays','organicPlays','platformAddUsers','platformAddTimes'].map(k=>m.values[k].value),[90,2,30,200,0,30,12,null,6,9])
  assert.equal(m.sales[0].netNewLeads,7)
  assert.deepEqual(m.counts,{candidate:1,confirmed:5,rejected:1,conflict_halted:1})
})
