import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {openDatabase,transaction} from '../db/connection.mjs'
import {checkSchema} from '../db/migrate.mjs'
import {objectPolicy} from '../auth/object-policy.mjs'
import {deny} from '../auth/office-verifier.mjs'
import {sha256} from '../../shared/contracts/office-identity-v1.mjs'
import {allowed,check,conflict,integer,permit,receipt,shape,version,video} from './workflow.mjs'
import {returnReason} from './return-reason.mjs'

// An opt-in side table in the same tenant database. Each save appends a
// revision. The current version and its audit acknowledgement commit together.
const schema=`CREATE TABLE original_lessons(
  tenant_id TEXT NOT NULL,video_id TEXT NOT NULL,revision INTEGER NOT NULL CHECK(revision>0),
  video_version INTEGER NOT NULL CHECK(video_version>0),person_id TEXT NOT NULL,
  employment_epoch INTEGER NOT NULL,grant_version INTEGER NOT NULL,authz_version INTEGER NOT NULL,
  goal TEXT NOT NULL CHECK(goal IN ('paid','natural')),title TEXT NOT NULL,
  fact TEXT NOT NULL,action TEXT NOT NULL,created_at INTEGER NOT NULL,
  PRIMARY KEY(tenant_id,video_id,revision),
  FOREIGN KEY(tenant_id,video_id) REFERENCES videos(tenant_id,video_id),
  FOREIGN KEY(tenant_id,person_id) REFERENCES media_principals(tenant_id,person_id)) STRICT`

function installed(db) {
  return db.prepare("SELECT sql FROM sqlite_schema WHERE type='table' AND name='original_lessons'").get()?.sql===schema
}
export function installLessonStore(db) {
  checkSchema(db)
  return transaction(db,()=>{
    if(installed(db))return false
    db.exec(schema)
    if(!installed(db))throw Error('INVALID_LESSON_SCHEMA')
    return true
  })
}
const manager=grant=>grant.domainRoles.some(r=>['ops','boss','media_buyer'].includes(r))
const key=id=>'lesson-'+id
const eligible=(ctx,id)=> {
  const policy=objectPolicy(ctx.db,ctx.actor,{videoId:id})
  return policy.allowedActions.includes('video.read') && manager(policy)
}
function latest(ctx,videoId) {
  const row=ctx.db.prepare(`SELECT revision,video_version version,goal,title,fact,action,created_at createdAt
    FROM original_lessons WHERE tenant_id=? AND video_id=? ORDER BY revision DESC LIMIT 1`).get(ctx.tenant,videoId)
  if(!row)return null
  return {key:key(videoId),videoId,source:videoId,revision:row.revision,version:row.version,
    goal:row.goal,title:row.title,fact:row.fact,action:row.action,updatedAt:new Date(row.createdAt).toISOString()}
}

// Filter by object before looking up any lesson text. A role on another
// project must not make a read-only shooting assignment a knowledge grant.
export function visibleLessons(ctx,ids) {
  const enabled=installed(ctx.db) && manager(objectPolicy(ctx.db,ctx.actor,{scope:'center'}))
  const lessons=[],permitted=new Set()
  if(enabled)for (const id of ids) {
    if(!eligible(ctx,id))continue
    permitted.add(id)
    const item=latest(ctx,id)
    if(item)lessons.push(item)
  }
  lessons.sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt)||a.videoId.localeCompare(b.videoId))
  return {enabled,lessons,permitted}
}
export function readLessons(ctx,{videoId}) {
  allowed(manager(objectPolicy(ctx.db,ctx.actor,{scope:'center'})))
  if(videoId)allowed(manager(permit(ctx,{videoId},'video.read')))
  const ids=videoId?[videoId]:ctx.db.prepare('SELECT DISTINCT video_id FROM video_cards WHERE tenant_id=?').all(ctx.tenant)
    .map(v=>v.video_id)
  const {enabled,lessons}=visibleLessons(ctx,ids)
  return {enabled,lessons}
}

export function saveLesson(ctx,{videoId},body) {
  shape(body,['version','revision','goal','fact','action'],['title'])
  const card=video(ctx,videoId)
  allowed(eligible(ctx,videoId) && card.archive_status==='active')
  if(!installed(ctx.db))deny(503,'LESSON_STORE_DISABLED')
  version(body.version,card.version)
  const previous=latest(ctx,videoId)
  conflict(integer(body.revision)===(previous?.revision??0),'LESSON_VERSION_CONFLICT')
  check(['paid','natural'].includes(body.goal))
  // These notes are visible to operational roles that may lack funds access.
  // Accept short editorial observations only. Never persist pasted reports.
  const title=returnReason(body.title??card.topic_title)
  const fact=returnReason(body.fact),action=returnReason(body.action)
  check(title.length<=200)
  const revision=body.revision+1
  const {db,tenant,person,actor,now}=ctx
  db.prepare('INSERT INTO original_lessons VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)')
    .run(tenant,videoId,revision,card.version,person,actor.employmentEpoch,actor.grantVersion,actor.authzVersion,
      body.goal,title,fact,action,now)
  return receipt(videoId,{key:key(videoId),videoId,revision,version:card.version,
    contentSha256:sha256(JSON.stringify([body.goal,title,fact,action]))})
}

if(process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  if(process.argv.length!==3 || process.argv[2]!=='--install' || !process.env.MEDIA_DB_PATH || process.env.MEDIA_DB_PATH===':memory:')
    throw Error('Explicit --install and MEDIA_DB_PATH required')
  const db=openDatabase(process.env.MEDIA_DB_PATH,{create:false,preflight:checkSchema})
  try {console.log(installLessonStore(db)?'Lesson table installed':'Lesson table already present')}
  finally {db.close()}
}
