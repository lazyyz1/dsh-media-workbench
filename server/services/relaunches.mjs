import {randomUUID} from 'node:crypto'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {openDatabase,transaction} from '../db/connection.mjs'
import {checkSchema} from '../db/migrate.mjs'
import {deny} from '../auth/office-verifier.mjs'
import {sha256} from '../../shared/contracts/office-identity-v1.mjs'
import {groupPlans,canPair,changes,reasons,goals,verdicts} from '../../shared/plan-runs.mjs'
import {video,check,clean,conflict,permit,receipt,shape} from './workflow.mjs'
import {performance} from './performance.mjs'
import {recordedReviews} from '../../shared/metrics/material-review.mjs'

const schema=`CREATE TABLE campaign_relaunch_events(
  tenant_id TEXT NOT NULL,video_id TEXT NOT NULL,record_id TEXT NOT NULL,
  event TEXT NOT NULL CHECK(event IN ('prepare','attach','withdraw','assess')),
  source_id TEXT NOT NULL,target_id TEXT,reason TEXT NOT NULL,change_key TEXT NOT NULL,
  note TEXT NOT NULL,goal TEXT NOT NULL,person_id TEXT NOT NULL,employment_epoch INTEGER NOT NULL,
  created_at INTEGER NOT NULL,verdict TEXT CHECK(verdict IN ('original','next','observe')),
  event_id INTEGER PRIMARY KEY,
  FOREIGN KEY(tenant_id,video_id) REFERENCES videos(tenant_id,video_id),
  FOREIGN KEY(tenant_id,person_id) REFERENCES media_principals(tenant_id,person_id)) STRICT`
function installed(db){
  return db.prepare("SELECT sql FROM sqlite_schema WHERE type='table' AND name='campaign_relaunch_events'").get()?.sql===schema
}
export function installRelaunchStore(db){
  checkSchema(db)
  return transaction(db,()=>{
    if(installed(db))return false
    db.exec(schema)
    if(!installed(db))throw Error('RELAUNCH_SCHEMA')
    return true
  })
}

// Read from confirmed, permission-filtered financial rows. A client cannot
// supply a title, amount or platform id to manufacture an association.
function load(ctx,videoId){
  const {version,snapshots}=performance(ctx,{videoId})
  const plans=groupPlans(snapshots)
  const records=visibleRecords(ctx,videoId,plans)
  const revision=sha256(JSON.stringify([version,plans.map(p=>p.list.map(r=>r.snapshotId)),records]))
  return {plans,records,revision}
}
function visibleRecords(ctx,videoId,plans){
  const bySnapshot=new Map(plans.flatMap(p=>p.list.map(r=>[r.snapshotId,p])))
  const latest=new Map()
  const events=ctx.db.prepare(`SELECT event_id seq,record_id id,event,verdict,source_id sourceId,target_id targetId,
    reason,change_key AS change,note,goal,created_at createdAt FROM campaign_relaunch_events
    WHERE tenant_id=? AND video_id=? ORDER BY rowid`).all(ctx.tenant,videoId)
  for(const e of events)latest.set(e.id,e)
  const records=[]
  for(const r of latest.values()){
    const a=bySnapshot.get(r.sourceId),b=bySnapshot.get(r.targetId)
    if(!a||r.targetId&&!b)continue
    records.push({id:r.id,seq:r.seq,sourceId:a.id,targetId:b?.id??null,withdrawn:r.event==='withdraw',verdict:r.verdict,
      reason:r.reason,change:r.change,note:r.note,goal:r.goal,createdAt:r.createdAt})
  }
  return records
}
// Never expand the archive selection. A linked comparison needs both
// source and destination receipts in the financial scope being approved.
export function archiveReviews(ctx,videoId,selected){
  if(!selected.length||!installed(ctx.db))return []
  const plans=groupPlans(selected.map(r=>({
    videoId:r.video_id,platform:r.platform,accountId:r.account_id,planId:r.plan_id,
    snapshotId:r.snapshot_id,windowKind:r.window_kind,windowStart:r.window_start,windowEnd:r.window_end,
    businessDate:r.business_date,stagingStatus:r.staging_status,attributionLevel:r.attribution_level,
    direction:r.direction,cashSpendFen:r.cash_spend_fen,wechatBeansFen:r.wechat_beans_fen,
    platformAddUsers:r.platform_add_users,emptySpendFen:r.empty_spend_fen,clickUsers:r.click_users
  })).filter(r=>r.videoId===videoId))
  return recordedReviews(plans,visibleRecords(ctx,videoId,plans))
}
export function relaunchHistory(ctx,videoId){
  if(!installed(ctx.db))return
  permit(ctx,{videoId},'funds.read')
  const {records,revision}=load(ctx,videoId)
  return {records,revision}
}
export function validateRelaunch({plans,records,revision},body,authorize){
  conflict(body.revision===revision,'RELAUNCH_CHANGED')
  const {action}=body
  let item
  if(action==='prepare'){
    shape(body,['revision','action','sourceId','reason','change','note','goal'],['targetId'])
    const {reason,change,goal,sourceId,targetId=null}=body
    for(const [dict,value] of [[reasons,reason],[changes,change],[goals,goal]])
      check(typeof value==='string'&&Object.hasOwn(dict,value))
    const note=clean(body.note,160)
    check(!/[\p{Cf}\p{Cc}@]|(?:secret|token|api[_-]?key|验证码|[a-z0-9-]+\.[a-z]{2,}\b)/iu.test(note.normalize('NFKC')),'SENSITIVE_TEXT')
    item={id:randomUUID(),sourceId,targetId,reason,change,note,goal}
  }else{
    check(action==='withdraw'||action==='attach'||action==='assess')
    shape(body,['action','id','revision',...action==='attach'?['targetId']:action==='assess'?['verdict']:[]])
    const prior=records.find(r=>r.id===body.id)
    conflict(prior&&!prior.withdrawn,'RELAUNCH_CHANGED')
    item={...prior}
    if(action==='attach'){
      conflict(!item.targetId,'RELAUNCH_CHANGED')
      check(typeof body.targetId==='string'&&body.targetId.length>0)
      item.targetId=body.targetId
    }
    if(action==='assess'){
      check(typeof body.verdict==='string'&&Object.hasOwn(verdicts,body.verdict))
      conflict(item.targetId&&item.verdict!==body.verdict,'INVALID_RELAUNCH')
      item.verdict=body.verdict
    }
  }
  const access=id=>{
    const p=plans.find(x=>x.id===id)
    check(p,'INVALID_SELECTION')
    authorize(p)
    return p
  }
  const source=access(item.sourceId)
  const target=item.targetId===null?null:access(item.targetId)
  if(action==='assess'){
    conflict(!source.ambiguous&&!target.ambiguous,'INVALID_RELAUNCH')
  }else if(action!=='withdraw'){
    conflict(!source.ambiguous&&(!target||canPair(source,target,records)),'INVALID_RELAUNCH')
    if(!target)conflict(!records.some(r=>!r.withdrawn&&!r.targetId&&r.sourceId===source.id&&
      r.change===item.change&&r.note===item.note&&r.goal===item.goal&&r.reason===item.reason),'RELAUNCH_CHANGED')
  }
  return {item,action}
}
export function saveRelaunch(ctx,{videoId},body){
  const card=video(ctx,videoId,'funds.write')
  if(!installed(ctx.db))deny(503,'RELAUNCH_DISABLED')
  const {plans,records,revision}=load(ctx,videoId)
  const {item,action}=validateRelaunch({plans,records,revision},body,p=>{
    permit(ctx,{videoId,accountId:p.accountId,...p.accountId!==card.account_id&&{platform:p.platform}},'funds.write')
  })
  ctx.db.prepare('INSERT INTO campaign_relaunch_events VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,NULL)')
    .run(ctx.tenant,videoId,item.id,action,item.sourceId,item.targetId,item.reason,item.change,item.note,
      item.goal,ctx.person,ctx.actor.employmentEpoch,ctx.now,item.verdict??null)
  return receipt(item.id,{id:item.id,videoId,action})
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  const path=process.env.MEDIA_DB_PATH
  if(process.argv.length!==3||process.argv[2]!=='--install'||!path||path===':memory:')throw Error('Explicit --install required')
  const db=openDatabase(path,{create:false,preflight:checkSchema})
  try{console.log(installRelaunchStore(db)?'Relaunch store installed':'Already installed')}
  finally{db.close()}
}
