import test from 'node:test'
import assert from 'node:assert/strict'
import {classify,mine} from '../web/core/workflow-stage.mjs'
import {nextStep,firstInStudio,roleHome,eventsFor} from '../web/core/tasks.mjs'
const me=(personId,role,nav=[])=>({personId,domainRoles:[role],navigation:['videos',...nav]})
const shoot=me('S','shooter',['handoffs']),boss=me('B','boss',['review','publishing']),edit=me('E','editor',['editing'])
const card={videoId:'TEST-01',assignedShooterId:'S',assignedEditorId:'E',archiveStatus:'active',allowedActions:['handoff.submit']}
test('script work stays out of camera tasks until approved, live capture remains available',()=>{
  const pending={...card,manuscriptRequired:true,latestManuscript:{reviewStatus:'submitted'},allowedActions:['manuscript.review']}
  assert.equal(classify(pending).key,'draft')
  assert.equal(mine({...pending,allowedActions:['video.read']},'S'),false)
  assert.equal(mine(pending,'B'),true)
  assert.equal(nextStep(pending,boss).tab,'manuscripts')
  assert.equal(classify({...pending,latestManuscript:{reviewStatus:'approved'}}).key,'shoot')
  assert.equal(nextStep(card,shoot).tab,'handoff')
  assert.equal(nextStep(card,shoot).href,undefined)
  assert.equal(roleHome(shoot).title,'我的拍摄')
  assert.equal(roleHome(edit).title,'我的剪辑')
})
test('assign review before unrelated work, return goes to the editor',()=>{
  const c={rawBindingStatus:'current',stage:'fine_cut',status:'ready_for_review',sourceBound:true,designatedReviewerId:'B'}
  const review={...card,videoId:'TEST-02',latestCut:c,handoff:{status:'accepted'},allowedActions:['review.note']}
  assert.equal(firstInStudio([card,review],boss),'TEST-02')
  assert.equal(nextStep(review,shoot).href,undefined)
  const back={...review,latestCut:{...c,status:'changes_requested'},allowedActions:['cut.upload']}
  assert.ok(mine(back,'E')&&!mine(back,'B'))
  assert.match(nextStep(back,edit).href,/studio#video=TEST-02/)
})
test('calendar separates shoot, edit and due dates and handles empty fields',()=>{
  const v={...card,shootAt:'2026-12-21T08:30',scheduledDate:'2026-12-22',due:'2026-12-24T15:00'}
  assert.deepEqual(eventsFor(v).map(x=>x.day),['2026-12-21','2026-12-22','2026-12-24'])
  assert.deepEqual(eventsFor(card),[])
})
