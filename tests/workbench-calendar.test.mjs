import test from 'node:test'
import assert from 'node:assert/strict'
import { today,week,clock,minutes,overlaps,slot } from '../web/core/calendar.mjs'

test('Beijing week and year rollover, empty pool and due-only',()=>{
  assert.equal(today(Date.parse('2026-12-27T16:00Z')),'2026-12-28')
  const days=week('2027-01-03')
  assert.equal(days[0],'2026-12-28')
  assert.equal(days[6],'2027-01-03')
  assert.equal(week(days[0],-1)[6],'2026-12-27')
  assert.equal(slot({due:'2027-01-01T03:00'}),'未排期')
  assert.equal(slot({scheduledDate:days[0]}),'时段待定')
  assert.equal(slot({scheduledDate:days[0],editWindowStartMin:0}),'时段异常')
})
test('half-open minutes and end-of-day round trip',()=>{
  assert.equal(clock(0),'00:00')
  assert.equal(clock(1440),'24:00')
  for(const m of [0,60,1439,1440,null]) assert.equal(minutes(clock(m)),m)
  assert.ok(!overlaps(600,660,660,720))
  assert.ok(overlaps(600,660,659,720))
})
