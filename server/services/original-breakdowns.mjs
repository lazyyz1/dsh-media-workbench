import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {sha256} from '../../shared/contracts/office-identity-v1.mjs'
import {openDatabase,transaction} from '../db/connection.mjs'
import {checkSchema} from '../db/migrate.mjs'
import {deny} from '../auth/office-verifier.mjs'
import {objectPolicy} from '../auth/object-policy.mjs'
import {resolveProxy} from '../storage/playback-access.mjs'
import {reservedRawVersion} from './production-state.mjs'
import {visibleLessons} from './original-lessons.mjs'
import {allowed,check,clean,conflict,integer,receipt,shape,version,video} from './workflow.mjs'

const schema=`CREATE TABLE original_breakdowns(
  tenant_id TEXT NOT NULL,video_id TEXT NOT NULL,cut_version_id TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK(revision>0),video_version INTEGER NOT NULL CHECK(video_version>0),
  cut_version INTEGER NOT NULL CHECK(cut_version>0),person_id TEXT NOT NULL,employment_epoch INTEGER NOT NULL,
  grant_version INTEGER NOT NULL,authz_version INTEGER NOT NULL,payload TEXT NOT NULL CHECK(json_valid(payload)),
  fingerprint TEXT NOT NULL CHECK(length(fingerprint)=64),created_at INTEGER NOT NULL,
  PRIMARY KEY(tenant_id,video_id,cut_version_id,revision),
  FOREIGN KEY(tenant_id,video_id,cut_version_id) REFERENCES cut_versions(tenant_id,video_id,cut_version_id),
  FOREIGN KEY(tenant_id,person_id) REFERENCES media_principals(tenant_id,person_id)) STRICT`
const installed=db=>db.prepare("SELECT sql FROM sqlite_schema WHERE type='table' AND name='original_breakdowns'").get()?.sql===schema
export function installBreakdownStore(db){
  checkSchema(db)
  return transaction(db,()=>{
    if(installed(db))return false
    db.exec(schema)
    if(!installed(db))throw Error('INVALID_BREAKDOWN_SCHEMA')
    return true
  })
}

function scope(ctx,{videoId,cutVersionId}){
  const {db,tenant}=ctx
  const card=video(ctx,videoId)
  allowed(card.archive_status==='active' && visibleLessons(ctx,[videoId]).permitted.has(videoId))
  if(!ctx.storage)deny(503,'STORAGE_UNAVAILABLE')
  const keys=[tenant,videoId,cutVersionId]
  resolveProxy(ctx,{videoId,cutVersionId})
  const clip=db.prepare(`SELECT c.version,s.duration_ms duration FROM cut_versions c
    JOIN media_assets s USING(tenant_id,video_id,cut_version_id)
    WHERE c.tenant_id=? AND c.video_id=? AND c.cut_version_id=? AND s.asset_id=c.source_asset_id
    AND s.asset_kind='source_video' AND s.lifecycle_status='verified' AND s.duration_ms>0`).get(...keys)
  const handoff=db.prepare(`SELECT raw_version rawVersion,status FROM shoot_handoffs WHERE tenant_id=? AND video_id=?
    ORDER BY raw_version DESC LIMIT 1`).get(tenant,videoId)
  conflict(clip && handoff?.status==='accepted' && reservedRawVersion(db,...keys)===handoff.rawVersion,'STALE_HANDOFF')
  return {keys,clip,version:card.version,cutVersion:clip.version,videoId,cutVersionId}
}

function text(input,max=500){
  if(typeof input==='string' && !input.trim())return ''
  const value=clean(input,max)
  const compact=value.normalize('NFKC').replace(/\s/gu,'')
  check(!/[@¥$]|\/\/|[a-z0-9-]+\.[a-z]{2,}\b|密钥|验证码|授权码|token|secret|cookies?|api[_-]?key|bearer|客户原话|联系人|手机号|预算|[0-9一二三四五六七八九十百千万两]+(?:元|块|豆)|\d{10,}/iu.test(compact),'SENSITIVE_TEXT')
  return value
}
const contentFields=['subject','role','progression','shot','speech','technique']
const copyFields=['transcript','subtitles','hook','argument','audience','cta']
function normalize(ctx,target,b,reading=false){
  const {db,tenant,actor}=ctx
  const {videoId,cutVersionId,clip}=target
  shape(b,['cardId','clipId','fourLines','segments','visualCraft','editCraft','missingNotes','copyCraft'],['lineEvidence'])
  check(b.cardId===videoId && b.clipId===cutVersionId,'BREAKDOWN_ID_MISMATCH')
  check(Array.isArray(b.fourLines) && b.fourLines.length===4)
  check(Array.isArray(b.segments) && b.segments.length<=100)
  const seen=new Set()
  const segments=b.segments.map(s=>{
    shape(s,['id','cardId','clipId','startMs','endMs','mark','factKind',...contentFields])
    check(s.cardId===videoId && s.clipId===cutVersionId && typeof s.id==='string' &&
      /^[A-Za-z0-9_-]{1,80}$/.test(s.id) && !seen.has(s.id) && !/^1[3-9]\d{9}$/.test(s.id),'BREAKDOWN_SEGMENT')
    seen.add(s.id)
    check(integer(s.startMs)<integer(s.endMs) && s.endMs<=clip.duration,'BREAKDOWN_TIME')
    check(['高光','筛人','踩坑','转化'].includes(s.mark) && ['fact','metric','judgment','hypothesis','verified'].includes(s.factKind))
    const item={...s}
    for(const field of contentFields)item[field]=text(s[field])
    check(item.subject)
    return item
  }).sort((a,b)=>a.startMs-b.startMs)
  const lineEvidence=b.lineEvidence??['','','','']
  check(Array.isArray(lineEvidence) && lineEvidence.length===4 && lineEvidence.every(id=>id===''||seen.has(id)),'BREAKDOWN_LINK')
  const copy=b.copyCraft
  shape(copy,['receiptIds',...copyFields],['originalRevision','shootingRevision'])
  check(Array.isArray(copy.receiptIds) && copy.receiptIds.length<=100 && new Set(copy.receiptIds).size===copy.receiptIds.length)
  const receiptIds=copy.receiptIds.filter(id=>{
    check(typeof id==='string' && id.length<=128)
    const task=db.prepare(`SELECT t.publish_task_id taskId,t.platform,t.account_id accountId FROM publish_tasks t
      JOIN publish_receipt_revisions r USING(tenant_id,publish_task_id)
      JOIN approvals a USING(tenant_id,video_id,approval_id)
      WHERE t.tenant_id=? AND t.video_id=? AND a.cut_version_id=? AND t.publish_task_id||':'||r.revision_no=?`)
      .get(tenant,videoId,cutVersionId,id)
    const ok=task && objectPolicy(db,actor,{videoId,accountId:task.accountId,platform:task.platform,publishTaskId:task.taskId})
      .allowedActions.includes('video.read')
    if(!reading)allowed(ok)
    return ok
  })
  const copyCraft={receiptIds}
  for(const field of copyFields)copyCraft[field]=text(copy[field],field==='subtitles'||field==='transcript'?12000:500)
  for(const field of ['originalRevision','shootingRevision'])if(copy[field]!==undefined){
    const n=integer(copy[field],1)
    check(db.prepare('SELECT 1 FROM manuscript_revisions WHERE tenant_id=? AND video_id=? AND revision_no=?').get(tenant,videoId,n))
    copyCraft[field]=n
  }
  return {cardId:videoId,clipId:cutVersionId,fourLines:b.fourLines.map(s=>text(s)),lineEvidence,segments,copyCraft,
    visualCraft:text(b.visualCraft,1200),editCraft:text(b.editCraft,1200),missingNotes:text(b.missingNotes,1200)}
}

const last=(ctx,target)=>ctx.db.prepare(`SELECT revision,payload,fingerprint FROM original_breakdowns
  WHERE tenant_id=? AND video_id=? AND cut_version_id=? ORDER BY revision DESC LIMIT 1`).get(...target.keys)
const digest=(keys,revision,body)=>sha256(JSON.stringify([...keys,revision,body]))

export function readBreakdown(ctx,params){
  const target=scope(ctx,params)
  const enabled=installed(ctx.db)
  const row=enabled&&last(ctx,target)
  if(row)conflict(row.fingerprint===digest(target.keys,row.revision,row.payload),'BREAKDOWN_CORRUPT')
  return {...params,enabled,version:target.version,cutVersion:target.cutVersion,revision:row?.revision??0,
    breakdown:row?normalize(ctx,target,JSON.parse(row.payload),true):null}
}

export function saveBreakdown(ctx,params,body){
  shape(body,['version','cutVersion','revision','breakdown'])
  const target=scope(ctx,params)
  if(!installed(ctx.db))deny(503,'BREAKDOWN_STORE_DISABLED')
  version(body.version,target.version)
  version(body.cutVersion,target.cutVersion)
  const current=last(ctx,target)
  const previous=integer(body.revision)
  conflict(previous===(current?.revision??0),'BREAKDOWN_VERSION_CONFLICT')
  if(current)conflict(current.fingerprint===digest(target.keys,current.revision,current.payload),'BREAKDOWN_CORRUPT')
  const payload=JSON.stringify(normalize(ctx,target,body.breakdown))
  const revision=previous+1
  const fingerprint=digest(target.keys,revision,payload)
  const {person,actor}=ctx
  ctx.db.prepare('INSERT INTO original_breakdowns VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)')
    .run(...target.keys,revision,body.version,body.cutVersion,person,actor.employmentEpoch,actor.grantVersion,
      actor.authzVersion,payload,fingerprint,ctx.now)
  return receipt(params.cutVersionId,{...params,revision,version:body.version,cutVersion:body.cutVersion,fingerprint})
}

if(process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  if(process.argv.length!==3 || process.argv[2]!=='--install' || !process.env.MEDIA_DB_PATH || process.env.MEDIA_DB_PATH===':memory:')
    throw Error('Explicit --install and MEDIA_DB_PATH required')
  const db=openDatabase(process.env.MEDIA_DB_PATH,{create:false,preflight:checkSchema})
  try {console.log(installBreakdownStore(db)?'Breakdown table installed':'Breakdown table already present')}
  finally {db.close()}
}
