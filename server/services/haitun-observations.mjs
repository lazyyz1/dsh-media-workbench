import {randomUUID} from 'node:crypto'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {sha256} from '../../shared/contracts/office-identity-v1.mjs'
import {normalizedHaitunReport} from '../../shared/parsers/haitun-page.mjs'
import {openDatabase,transaction} from '../db/connection.mjs'
import {checkSchema} from '../db/migrate.mjs'
import {deny} from '../auth/office-verifier.mjs'
import {allowed,check,conflict,found,ids,integer,permit,receipt,shape} from './workflow.mjs'
import {parsePage,published} from './haitun.mjs'
import {isolated,ownerHash,pageScope,persistPage,persistLink,archivedPage} from './haitun-local.mjs'
export {openHaitunArchive} from './haitun-local.mjs'

const tables={
  haitun_observations:"CREATE TABLE haitun_observations("+
    "tenant_id TEXT NOT NULL,person_id TEXT NOT NULL,employment_epoch INTEGER NOT NULL,"+
    "grant_version INTEGER NOT NULL,authz_version INTEGER NOT NULL,project_id TEXT NOT NULL,"+
    "business_line TEXT NOT NULL,account_id TEXT NOT NULL,observation_id TEXT NOT NULL,"+
    "business_date TEXT NOT NULL,report_kind TEXT NOT NULL,account_scope TEXT NOT NULL,"+
    "captured_at INTEGER NOT NULL,fingerprint TEXT NOT NULL CHECK(length(fingerprint)=64),"+
    "created_at INTEGER NOT NULL,PRIMARY KEY(tenant_id,observation_id),"+
    "FOREIGN KEY(tenant_id,person_id) REFERENCES media_principals(tenant_id,person_id),"+
    "FOREIGN KEY(tenant_id,account_id) REFERENCES media_platform_accounts(tenant_id,account_id)) STRICT",
  haitun_observation_values:"CREATE TABLE haitun_observation_values("+
    "tenant_id TEXT NOT NULL,observation_id TEXT NOT NULL,report_json TEXT NOT NULL CHECK(json_valid(report_json)),"+
    "PRIMARY KEY(tenant_id,observation_id),FOREIGN KEY(tenant_id,observation_id) REFERENCES haitun_observations(tenant_id,observation_id)) STRICT",
  haitun_observation_links:"CREATE TABLE haitun_observation_links("+
    "tenant_id TEXT NOT NULL,observation_id TEXT NOT NULL,position INTEGER NOT NULL,"+
    "plan_id TEXT NOT NULL,source_ref_hash TEXT NOT NULL,created_at INTEGER NOT NULL,"+
    "PRIMARY KEY(tenant_id,observation_id,position),UNIQUE(tenant_id,observation_id,plan_id),"+
    "FOREIGN KEY(tenant_id,observation_id) REFERENCES haitun_observations(tenant_id,observation_id)) STRICT",
}
function installed(db){
  return Object.entries(tables).every(([name,sql])=>db.prepare("SELECT sql FROM sqlite_schema WHERE type='table' AND name=?").get(name)?.sql===sql)
}
// Explicit setup only. Neither imports, API startup, GET nor POST create tables.
export function installObservationStore(db){
  checkSchema(db)
  return transaction(db,()=>{
    if(installed(db))return false
    for(const sql of Object.values(tables))db.exec(sql)
    if(!installed(db))throw Error('HAITUN_STORE_SCHEMA')
    return true
  })
}
const dimensions=['projectId','businessLine','accountId']
const scopeClause='tenant_id=? AND person_id=? AND employment_epoch=? AND grant_version=? AND authz_version=? '+
  'AND project_id=? AND business_line=? AND account_id=?'
function scope(ctx,input){
  const {projectId,businessLine,accountId}=input
  ids(projectId,businessLine,accountId)
  permit(ctx,{scope:'project',projectId,businessLine,accountId,platform:'wechat_channels'},'funds.write')
  const {tenantId,personId,employmentEpoch,grantVersion,authzVersion}=ctx.actor
  allowed(tenantId===ctx.tenant)
  return [tenantId,personId,employmentEpoch,grantVersion,authzVersion,projectId,businessLine,accountId]
}
export function saveObservation(ctx,params,input){
  shape(input,[...dimensions,'report'])
  const owner=scope(ctx,input)
  if(!installed(ctx.db))deny(503,'HAITUN_STORE_DISABLED')
  const page=parsePage(input.report)
  allowed((!page.accountId||page.accountId===input.accountId) &&
    page.rows.every(row=>!row.accountId||row.accountId===input.accountId))
  const report=normalizedHaitunReport(page)
  const verified=parsePage(report)
  check(page.sourceFingerprint===verified.sourceFingerprint,'HAITUN_CANONICAL_MISMATCH')
  const stamp=Date.parse(page.capturedAt)
  const {table,where,args}=pageScope(ctx.db,owner,scopeClause)
  const latest=ctx.db.prepare('SELECT observation_id id,captured_at at,fingerprint FROM '+table+' WHERE '+
    where+' AND business_date=? AND report_kind=? AND account_scope=? ORDER BY captured_at DESC,rowid DESC LIMIT 1')
    .get(...args,page.day,page.report,page.scope)
  if(latest && stamp<=latest.at && latest.fingerprint!==page.sourceFingerprint)conflict(false,'HAITUN_STALE_OBSERVATION')
  const duplicate=latest?.fingerprint===page.sourceFingerprint
  const observationId=duplicate ? latest.id : randomUUID()
  if(!duplicate){
    if(isolated(ctx.db)) persistPage(ctx.db,owner,observationId,page,JSON.stringify(report))
    else {
      ctx.db.prepare('INSERT INTO haitun_observations VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
        .run(...owner,observationId,page.day,page.report,page.scope,stamp,page.sourceFingerprint,ctx.now)
      ctx.db.prepare('INSERT INTO haitun_observation_values VALUES(?,?,?)').run(ctx.tenant,observationId,JSON.stringify(report))
    }
  }
  return receipt(observationId,{observationId,day:page.day,sourceFingerprint:page.sourceFingerprint,
    capturedAt:duplicate?new Date(latest.at).toISOString():page.capturedAt,duplicate})
}
function read(ctx,record,owner){
  const observationId=record.observation_id
  const cached=isolated(ctx.db)?archivedPage(ctx.db,record):null
  const serialized=cached?.serialized??found(ctx.db.prepare('SELECT report_json FROM haitun_observation_values WHERE tenant_id=? AND observation_id=?')
    .get(ctx.tenant,observationId)).report_json
  const report=JSON.parse(serialized)
  const page=parsePage(report)
  conflict(page.sourceFingerprint===record.fingerprint && page.day===record.business_date &&
    page.report===record.report_kind && page.scope===record.account_scope &&
    Date.parse(page.capturedAt)===record.captured_at,'HAITUN_STORED_REPORT_CHANGED')
  const links=cached?.links??ctx.db.prepare('SELECT position AS "index",plan_id planId,source_ref_hash sourceRefHash FROM haitun_observation_links '+
    'WHERE tenant_id=? AND observation_id=? ORDER BY position').all(ctx.tenant,observationId)
  if(page.report==='视频计划')decorate(ctx,owner,record,page,links)
  return {observationId,sourceFingerprint:record.fingerprint,day:page.day,capturedAt:page.capturedAt,
    report,summary:page.summary,rows:page.rows,links}
}
export function readObservations(ctx,params){
  const owner=scope(ctx,params)
  if(!installed(ctx.db))return {enabled:false,observations:[]}
  const {table,where,args}=pageScope(ctx.db,owner,scopeClause)
  const records=ctx.db.prepare('SELECT * FROM (SELECT *,row_number() OVER (PARTITION BY business_date,report_kind,account_scope '+
    'ORDER BY captured_at DESC,rowid DESC) ordinal FROM '+table+' WHERE '+where+
    ') WHERE ordinal=1 ORDER BY captured_at DESC LIMIT 21').all(...args)
  return {enabled:true,sourceOnly:isolated(ctx.db),observations:records.map(r=>read(ctx,r,owner))}
}
// originKey always points to one immutable observation row. A separate key
// groups captures only when the source carries a stable video identity.
const hash=(...input)=>sha256(JSON.stringify(input))
function decorate(ctx,owner,record,page,links){
  const partition=ownerHash(ctx.db,owner)
  const observation=record.observation_id.replaceAll('-','')
  const eligible=page.rows.some(r=>r.platformPostId && r.accountId)
    ?published(ctx,{projectId:owner[5],businessLine:owner[6],accountId:owner[7]},page.day):[]
  const count=new Map()
  for(const r of page.rows)for(const plan of r.planIds??[])count.set(plan,(count.get(plan)??0)+1)
  page.rows=page.rows.map((r,index)=>{
    const tag=hash('row',partition,record.observation_id,page.sourceFingerprint,index,r.sourceFingerprint)
    const originKey='ho1_'+observation+'_'+index.toString(16)+'_'+tag.slice(0,40)
    const proof=links.find(x=>x.index===index)
    const planIds=[...new Set([...(r.planIds??[]),r.planId,proof?.planId].filter(Boolean))]
    const mixed=r.attributionLevel==='mixed_unattributed'||planIds.some(id=>count.get(id)>1)
    const exact=r.accountId && r.platformPostId && !mixed && r.platformPostId!==r.haitunVideoId &&
      !planIds.includes(r.platformPostId) && r.platformPostId!==r.creativeId
    const sourceId=exact?['platform',r.accountId,r.platformPostId]:
      r.haitunVideoId&&!mixed?['haitun',r.accountId,r.haitunVideoId]:null
    const sourceVideoKey=sourceId?'hv1_'+hash('video',partition,page.source,sourceId).slice(0,48):originKey
    const matches=exact?eligible.filter(t=>t.platformPostId===r.platformPostId&&t.videoId!==r.platformPostId):[]
    const linkedVideoId=matches.length===1 ? matches[0].videoId : null
    const linkStatus=mixed?'mixed':!exact?'missing_id':matches.length>1?'ambiguous':linkedVideoId?'linked':'unmatched'
    return {...r,originKey,sourceVideoKey,linkedVideoId,linkStatus,planIds,haitunVideoId:r.haitunVideoId??null,
      sourcePlanIds:[...new Set([...(r.planIds??[]),r.planId].filter(Boolean))],manualPlanId:proof?.planId??null}
  })
}

function selectedOrigin(ctx,owner,originKey){
  if(!installed(ctx.db))deny(404,'NOT_FOUND')
  const match=/^ho1_([0-9a-f]{32})_([0-9a-f]{1,3})_[0-9a-f]{40}$/.exec(originKey)
  if(!match)deny(404,'NOT_FOUND')
  const key=match[1],uuid=[key.slice(0,8),key.slice(8,12),key.slice(12,16),key.slice(16,20),key.slice(20)].join('-')
  const {table,where,args}=pageScope(ctx.db,owner,scopeClause)
  const record=found(ctx.db.prepare('SELECT * FROM '+table+' WHERE '+where+' AND observation_id=? AND report_kind=?')
    .get(...args,uuid,'视频计划'))
  const page=read(ctx,record,owner)
  const index=Number.parseInt(match[2],16)
  const video=found(page.rows[index])
  if(video.originKey!==originKey)deny(404,'NOT_FOUND')
  return {page,video}
}

export function readOrigin(ctx,params){
  const owner=scope(ctx,params)
  const {page,video}=selectedOrigin(ctx,owner,params.originKey)
  const {observationId,day,capturedAt,report,summary,sourceFingerprint}=page
  const {table,where,args}=pageScope(ctx.db,owner,scopeClause)
  const {originKey,sourceVideoKey,linkedVideoId,linkStatus,planIds}=video
  const entry=(v,d,at)=>({originKey:v.originKey,day:d,capturedAt:at,planIds:v.planIds,video:v})
  const history=[entry(video,day,capturedAt)]
  if(sourceVideoKey!==originKey){
    const more=ctx.db.prepare('SELECT * FROM '+table+' WHERE '+where+' AND report_kind=? AND observation_id<>? ORDER BY captured_at DESC,rowid DESC')
    for(const other of more.iterate(...args,'视频计划',observationId)) {
      const page=read(ctx,other,owner)
      const same=page.rows.find(row=>row.sourceVideoKey===sourceVideoKey)
      if(same)history.push(entry(same,page.day,page.capturedAt))
    }
    history.sort((a,b)=>b.capturedAt.localeCompare(a.capturedAt))
  }
  return {originKey,sourceVideoKey,linkedVideoId,linkStatus,planIds,video,history,day,capturedAt,observationId,
    source:report.source,basis:report.basis,scope:report.scope,reportKind:report.report,sourceFingerprint,summary,
    sourceOnly:isolated(ctx.db)}
}


function attach(report,links,accountId){
  const plan=report.headers.indexOf('计划ID')
  const col=plan<0?report.headers.push('计划ID')-1:plan
  const acct=report.headers.indexOf('被投号ID')
  const target=acct<0?report.headers.push('被投号ID')-1:acct
  for(const row of report.rows){
    if(plan<0)row[col]=''
    if(acct<0)row[target]=''
  }
  for(const link of links){
    report.rows[link.index][col]=link.planId
    report.rows[link.index][target]=accountId
  }
  return report
}
export function associateObservation(ctx,params,input){
  shape(input,[...dimensions,'observationId','index','planId','sourceRef','singleCreative'])
  const owner=scope(ctx,input)
  if(!installed(ctx.db))deny(503,'HAITUN_STORE_DISABLED')
  const {observationId,index,planId,sourceRef,singleCreative}=input
  ids(observationId,planId,sourceRef)
  integer(index)
  check(singleCreative===true && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/.test(planId) && !/^\d+e[+-]?\d+$/i.test(planId)
    && !/^1[3-9]\d{9}$/.test(planId) && !/1[3-9]\d{9}/.test(sourceRef) && sourceRef.length>=3,'HAITUN_PROOF_REQUIRED')
  const {table,where,args}=pageScope(ctx.db,owner,scopeClause)
  const record=found(ctx.db.prepare('SELECT * FROM '+table+' WHERE '+where+' AND observation_id=?')
    .get(...args,observationId))
  const {report,rows,links}=read(ctx,record,owner)
  const row=found(rows[index])
  check(report.report==='视频计划' && row.windowKind==='daily' && row.attributionLevel==='unmatched' &&
    row.linkStatus!=='mixed' && (!row.sourcePlanIds.length || row.sourcePlanIds.length===1&&row.sourcePlanIds[0]===planId) &&
    row.cashSpendFen!==null && row.wechatBeansFen!==null,'HAITUN_OBSERVATION_ONLY')
  const sourceRefHash=sha256(sourceRef)
  const prior=links.find(l=>l.index===index)
  if(prior)conflict(prior.planId===planId && prior.sourceRefHash===sourceRefHash,'HAITUN_LINK_CONFLICT')
  else {
    conflict(!links.some(l=>l.planId===planId) && !rows.some((r,i)=>i!==index && r.planIds.includes(planId)),'HAITUN_LINK_CONFLICT')
    if(isolated(ctx.db))persistLink(ctx.db,owner,observationId,index,planId,sourceRefHash)
    else ctx.db.prepare('INSERT INTO haitun_observation_links VALUES(?,?,?,?,?,?)')
        .run(ctx.tenant,observationId,index,planId,sourceRefHash,ctx.now)
    links.push({index,planId})
  }
  attach(report,links,input.accountId)
  parsePage(report)
  return receipt(observationId,{observationId,index,sourceRefHash},{report})
}

if(process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  if(process.argv.length!==3 || process.argv[2]!=='--install' || !process.env.MEDIA_DB_PATH || process.env.MEDIA_DB_PATH===':memory:')
    throw Error('Explicit --install and MEDIA_DB_PATH required')
  const db=openDatabase(process.env.MEDIA_DB_PATH,{create:false,preflight:checkSchema})
  try {console.log(installObservationStore(db)?'Observation tables installed':'Observation tables already present')}
  finally {db.close()}
}
