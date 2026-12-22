import test from 'node:test'
import assert from 'node:assert/strict'
import { classify,mine,progress } from '../web/core/workflow-stage.mjs'

const accepted={archiveStatus:'active',handoff:{status:'accepted'},assignedEditorId:'E',allowedActions:['cut.upload']}
const cut={stage:'fine_cut',status:'ready_for_review',sourceBound:true,rawBindingStatus:'current',designatedReviewerId:'R'}
const review={...accepted,latestCut:cut,allowedActions:['review.note']}
const done={...review,latestCut:{...cut,status:'approved',approvalDecision:'approved',approvalId:'A'}}
test('exhaustive exclusive stage precedence and orphaned states',()=>{
  const groups=[
    ['shoot',[{archiveStatus:'active'},{archiveStatus:'active',handoff:{status:'rejected'}}]],
    ['receive',[{...accepted,handoff:{status:'submitted'}}]],
    ['edit',[accepted,...['uploaded','processing','changes_requested'].map(status=>({...accepted,latestCut:{...cut,status,sourceBound:status!=='uploaded'}})),
      {...accepted,latestCut:{...cut,stage:'rough_cut',status:'uploaded'}}]],
    ['review',[review]],['release',[done]],['archive',[{...review,archiveStatus:'archived'}]],
    ['warning',[{...done,archiveStatus:'frozen_revoked'},{...accepted,handoff:{status:'superseded'}},
      ...['superseded','revoked_frozen','invalid','approved'].map(status=>({...review,latestCut:{...cut,status}})),
      ...['stale','unknown'].map(rawBindingStatus=>({...review,latestCut:{...cut,rawBindingStatus}}))]]
  ]
  const rows=groups.flatMap(([key,vs])=>vs.map(v=>{assert.equal(classify(v).key,key);return v}))
  assert.equal(groups.reduce((n,[key])=>n+rows.filter(v=>classify(v).key===key).length,0),rows.length)
  assert.equal(classify({...done,latestCut:{...done.latestCut,rawBindingStatus:'stale'}}).text,'原片已更新，待核对')
})
test('personal work needs both responsibility and executable action, current approval only',()=>{
  const shoot={archiveStatus:'active',assignedShooterId:'S',allowedActions:['handoff.submit','schedule.write']}
  assert.ok(mine(shoot,'S')&&!mine(shoot,'E')&&!mine({...shoot,allowedActions:['schedule.write']},'S'))
  assert.ok(mine(accepted,'E')&&!mine({...accepted,allowedActions:['handoff.repair']},'E'))
  assert.ok(mine({...accepted,handoff:{status:'submitted'},allowedActions:['handoff.accept']},'E'))
  assert.ok(mine(review,'R')&&!mine(review,'B')&&mine({...review,latestCut:{...cut,actingForReview:true}},'D'))
  const tasks=[{status:'published',approvalId:'OLD'},{status:'pending',approvalId:'A',allowedActions:['publish.claim']},
    {status:'cancelled',approvalId:'A'},{status:'frozen_revoked',approvalId:'A'}]
  assert.ok(mine({...done,publishTasks:tasks},'E'))
  assert.ok(!mine({...done,publishTasks:tasks.map(t=>({...t,assignedPublisherId:'B',allowedActions:['receipt.write']}))},'E'))
  assert.equal(progress({...done,publishTasks:tasks}),'可见账号 0/1 已发 · 历史已发')
  assert.equal(progress({...review,publishTasks:tasks}),'历史已发')
})
