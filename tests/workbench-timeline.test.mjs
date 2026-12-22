import test from 'node:test'
import assert from 'node:assert/strict'
import { position,seek,groups } from '../web/studio/timeline.mjs'

test('media duration seconds, note milliseconds, invalid and out of range rejected',()=>{
  assert.equal(position(625,2),0.3125)
  assert.equal(position(0,2),0)
  for(const duration of [NaN,0,Infinity,-1]) assert.equal(position(625,duration),null)
  const video={duration:2,currentTime:0}
  seek(video,625)
  assert.equal(video.currentTime,0.625)
  for (const ms of [-1,null,2001,NaN]) {seek(video,ms);assert.equal(video.currentTime,0.625)}
})
test('group by visual distance, retain each exact millisecond and reset for new version',()=>{
  const notes=[625,0,625,635,1999,3999].map(timecodeMs=>({timecodeMs}))
  assert.deepEqual(groups(notes,2,500).map(g=>g.notes.map(n=>n.timecodeMs)),[[0],[625,625,635],[1999]])
  assert.deepEqual(groups([],2,500),[])
})
