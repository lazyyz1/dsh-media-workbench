import {randomUUID} from 'node:crypto'
import {sha256} from '../../shared/contracts/office-identity-v1.mjs'
import {parseHaitunPage} from '../../shared/parsers/haitun-page.mjs'
import {objectPolicy} from '../auth/object-policy.mjs'
import {allowed,check,conflict,date,ids,integer,permit,receipt,shape} from './workflow.mjs'
import {activity,funds,prepareImport} from './ad-input.mjs'
import {importCandidates,confirm as confirmSnapshot} from './performance.mjs'
import {isolated} from './haitun-local.mjs'

const platform='wechat_channels'
const lifetime=15*60*1000
const fields=['projectId','businessLine','accountId','report']
const digest=data=>sha256(JSON.stringify(data))
const validHash=s=>typeof s==='string' && /^[a-f0-9]{64}$/.test(s)
const dayEnd=day=>Date.parse(day+'T00:00:00+08:00')+86400000

// A report is a closed, local data structure. Never issue a request to a
// supplied URL or retain raw page contents, browser headers or session state.
export function parsePage(input) {
  shape(input,['source','basis','day','capturedAt','scope','summary','report'],
    ['headers','rows','totalRows','plansTSV','planCount','accountId'])
  const raw=JSON.stringify(input).normalize('NFKC')
  check(!/(?:cookie|authorization|bearer\s|session[_-]?id|access[_-]?token|token[=:]|password|提取码|密码|口令|手机号|微信号|(?:https?|ftp|file|data|javascript):|\/\/|www\.)/i.test(raw),
    'HAITUN_SENSITIVE_INPUT')
  let page
  try {page=parseHaitunPage(input)}
  catch (error) {check(false,/^HAITUN_[A-Z_]{1,60}$/.test(error?.code)?error.code:'HAITUN_INVALID_REPORT')}
  check(page.source==='ieh5:short-video:contacts:v1' && page.basis==='同步时间' && Number.isFinite(Date.parse(page.capturedAt)) &&
    Array.isArray(page.rows) && page.rows.length<=500,'HAITUN_INVALID_REPORT')
  date(page.day)
  return page
}

export function published(ctx,scope,day) {
  if(isolated(ctx.db))return []
  const {db,tenant,actor,now=Date.now()}=ctx
  const tasks=db.prepare(`SELECT t.publish_task_id taskId,t.version,t.video_id videoId,c.topic_title topicTitle,
    t.platform_post_id platformPostId,t.published_at publishedAt,t.approval_id approvalId
    FROM publish_tasks t JOIN videos v USING(tenant_id,video_id) JOIN video_cards c USING(tenant_id,video_id)
    WHERE t.tenant_id=? AND t.platform=? AND t.account_id=? AND v.project_id=? AND v.business_line=?
      AND c.archive_status='active' AND t.status='published' AND t.published_at<=? AND t.published_at<?
      AND EXISTS(SELECT 1 FROM publish_receipt_revisions r WHERE r.tenant_id=t.tenant_id AND r.publish_task_id=t.publish_task_id
        AND r.revision_no=(SELECT max(revision_no) FROM publish_receipt_revisions WHERE tenant_id=t.tenant_id
          AND publish_task_id=t.publish_task_id) AND r.platform_post_id IS t.platform_post_id
        AND r.platform_url IS t.platform_url AND r.actual_publisher_id=t.actual_publisher_id)
    ORDER BY t.video_id`).all(tenant,platform,scope.accountId,scope.projectId,scope.businessLine,now,dayEnd(day))
  return tasks.filter(t=>{
    const primary=objectPolicy(db,actor,{videoId:t.videoId})
    return primary.allowedActions.includes('video.read') && primary.canViewFunds &&
      objectPolicy(db,actor,{platform,accountId:scope.accountId,videoId:t.videoId,publishTaskId:t.taskId}).allowedActions.includes('funds.write')
  })
}

// Re-reading the same business row at a later time must not create another
// snapshot. Capture timestamps and the human selection are deliberately not
// part of this identity. Both remain bound to the preview/confirmation audit.
const values=row=>Object.fromEntries([...activity,...funds].map(k=>[k,row[k]??null]))
const rowHash=(page,row)=>digest([page.source,page.basis,page.day,platform,row.accountId,row.planId,
  row.platformPostId,row.creativeId,row.windowKind,row.windowStart,row.windowEnd,row.attributionLevel,
  row.views,row.spendFen,values(row)])
const block=(row,reason,status='blocked')=>({...row,status,reason,videoId:null})
const keyFor=row=>JSON.stringify([row.planId,row.creativeId??null])
function assess(ctx,scope,page,options) {
  const counts=new Map()
  for(const row of page.rows) {
    const key=keyFor(row)
    counts.set(key,(counts.get(key)??0)+1)
  }
  const prior=ctx.db.prepare(`SELECT plan_id planId,creative_id creativeId,video_id videoId,
    attribution_level attribution,window_start start,window_end end,source_fingerprint fingerprint,staging_status status
    FROM performance_snapshots WHERE tenant_id=? AND platform=? AND account_id=?
      AND plan_id IN (SELECT value FROM json_each(?))`)
    .all(ctx.tenant,platform,scope.accountId,JSON.stringify(page.rows.map(r=>r.planId).filter(Boolean)))
  return page.rows.map((raw,index)=>{
    const accountId=raw.accountId??scope.report.accountId??null
    allowed(!accountId || accountId===scope.accountId)
    check(raw.platform===platform && raw.businessDate===page.day,'HAITUN_INVALID_REPORT')
    const needsSplit=raw.spendFen!=null && (raw.cashSpendFen==null||raw.wechatBeansFen==null)
    const row={...raw,index,accountId,needsSplit,needsPlanId:!raw.planId,videoId:null,reason:null,
      sourceFingerprint:rowHash(page,{...raw,accountId})}
    if(page.report!=='视频计划' || raw.windowKind!=='daily')return block(row,'HAITUN_NOT_DAILY')
    if(isolated(ctx.db) || !accountId || !row.planId || needsSplit || row.planIds?.length>1)
      return block(row,'HAITUN_OBSERVATION_ONLY')
    if(row.windowEnd!==dayEnd(page.day)||row.windowStart!==row.windowEnd-86400000)return block(row,'HAITUN_INVALID_WINDOW')
    if(row.spendFen!=null && row.cashSpendFen+row.wechatBeansFen!==row.spendFen)return block(row,'UNRECONCILED_SPEND')
    const mixed=row.attributionLevel==='mixed_unattributed'
    if(counts.get(keyFor(row))>1)return block(row,'HAITUN_REPEATED_PLAN','conflict')
    const stored=prior.filter(p=>p.planId===row.planId)
    if(stored.some(p=>p.fingerprint===row.sourceFingerprint))return block(row,'DUPLICATE_SNAPSHOT','duplicate')
    const related=stored.filter(p=>p.status!=='rejected')
    if(related.some(p=>(p.attribution==='mixed_unattributed')!==mixed))return block(row,'MIXED_ATTRIBUTION','conflict')
    if(related.some(p=>p.end>row.windowStart && p.start<row.windowEnd &&
      (!p.creativeId || !row.creativeId || row.creativeId===p.creativeId)))return block(row,'SNAPSHOT_CONFLICT','conflict')
    if(mixed)return {...row,status:'mixed'}
    const exact=row.platformPostId?options.filter(o=>o.platformPostId===row.platformPostId):[]
    if(exact.length>1)return block(row,'HAITUN_RECEIPT_CONFLICT','conflict')
    if(exact.length===1) {
      if(related.some(p=>p.creativeId===row.creativeId && p.videoId!==exact[0].videoId))
        return block(row,'SNAPSHOT_CONFLICT','conflict')
      return {...row,status:'matched',videoId:exact[0].videoId}
    }
    // A manual choice can fill an unknown ID, not contradict two known IDs.
    if(!options.some(t=>!t.platformPostId||!row.platformPostId))return block(row,'PUBLISHED_RECEIPT_REQUIRED')
    return {...row,status:'manual',reason:'HAITUN_MANUAL_MATCH'}
  })
}

function resolve(ctx,input) {
  const {projectId,businessLine,accountId,report}=input
  ids(projectId,businessLine,accountId)
  permit(ctx,{scope:'project',projectId,businessLine,accountId,platform},'funds.write')
  const page=parsePage(report)
  allowed(!report.accountId || report.accountId===accountId)
  check(page.day<=new Date(ctx.now+28800000).toISOString().slice(0,10),'INVALID_REPORT_DAY')
  const tasks=published(ctx,input,page.day)
  const rows=assess(ctx,input,page,tasks)
  const options=tasks.map(({videoId,topicTitle,platformPostId})=>({videoId,topicTitle,platformPostId}))
  const fingerprint=digest([ctx.actor,projectId,businessLine,accountId,platform,
    Object.keys(report).sort().map(k=>[k,report[k]]),tasks])
  return {page,options,rows,fingerprint}
}

export function preview(ctx,params,input) {
  shape(input,fields)
  const {page,options,rows,fingerprint}=resolve(ctx,input)
  const previewId=randomUUID()
  // Keep raw metrics outside the generic request receipt. A retry of the same
  // idempotency key returns only its receipt, never cached report data.
  return receipt(previewId,{previewId,fingerprint,expiresAt:ctx.now+lifetime},{
    source:page.source,basis:page.basis,day:page.day,capturedAt:page.capturedAt,
    summary:page.summary,options,rows
  })
}

export function confirm(ctx,params,input) {
  allowed(!isolated(ctx.db))
  shape(input,[...fields,'previewId','fingerprint','selections'],['autoConfirm'])
  const {previewId,fingerprint,selections,autoConfirm=false}=input
  check(typeof autoConfirm==='boolean')
  ids(previewId)
  check(validHash(fingerprint))
  const {page,options,rows,fingerprint:actual}=resolve(ctx,input)
  const record=ctx.db.prepare(`SELECT status,created_at at FROM media_audit_events WHERE tenant_id=? AND person_id=?
    AND action='haitun.preview' AND object_id=? ORDER BY rowid DESC LIMIT 1`).get(ctx.tenant,ctx.person,previewId)
  const original=record&&JSON.parse(record.status).result
  conflict(original?.previewId===previewId && actual===fingerprint && original.fingerprint===fingerprint &&
    original.expiresAt===record.at+lifetime && record.at<=ctx.now && original.expiresAt>ctx.now,'HAITUN_STALE_PREVIEW')
  check(Array.isArray(selections) && selections.length>0 && selections.length<=rows.length)
  const seen=new Set()
  const autoIndices=new Set()
  const prepared=selections.map((item,pos)=>{
    shape(item,['index','videoId'])
    const index=integer(item.index)
    check(index<rows.length && !seen.has(index),'INVALID_SELECTION')
    seen.add(index)
    const row=rows[index]
    conflict(['matched','manual','mixed'].includes(row.status),row.reason??'INVALID_SELECTION')
    const mixed=row.status==='mixed'
    const {projectId,businessLine,accountId}=input
    const {videoId}=item
    if(mixed)check(videoId===null)
    else {
      ids(videoId)
      if(row.status==='matched')conflict(videoId===row.videoId,'HAITUN_RECEIPT_CONFLICT')
      const task=options.find(t=>t.videoId===videoId)
      allowed(task)
      conflict(!row.platformPostId || !task.platformPostId || row.platformPostId===task.platformPostId,'HAITUN_RECEIPT_CONFLICT')
      permit(ctx,{videoId},'video.read')
      permit(ctx,{projectId,businessLine,platform,accountId,videoId},'funds.write')
      if(autoConfirm && row.status==='matched' && row.platformPostId && task.platformPostId===row.platformPostId)
        autoIndices.add(pos)
    }
    const [candidate]=prepareImport({sourceKind:'manual_verified',intake:{mode:'published'},rows:[{
      platform,accountId,videoId,planId:row.planId,creativeId:mixed?null:row.creativeId??null,
      ...mixed && {projectId,businessLine},attributionLevel:mixed?'mixed_unattributed':'exact_video',
      windowKind:'daily',businessDate:page.day,windowStart:row.windowStart,windowEnd:row.windowEnd,
      sourceFingerprint:row.sourceFingerprint,...values(row),spendFen:row.spendFen??null
    }]})
    candidate.intake={...candidate.intake,source:page.source,basis:page.basis,capturedAt:page.capturedAt,
      sourceRefHash:row.sourceFingerprint,platformPostId:row.platformPostId??null,match:row.status,previewId,index}
    return candidate
  })
  const staged=importCandidates({...ctx,rows:prepared})
  if(!autoConfirm || !autoIndices.size) return staged
  let autoConfirmed=0
  const updated=staged.result.snapshots.map((snap,pos)=>{
    if(!autoIndices.has(pos)) return snap
    const res=confirmSnapshot(ctx,{snapshotId:snap.snapshotId},{})
    if(res.result?.stagingStatus==='confirmed') {
      autoConfirmed++
      return {snapshotId:snap.snapshotId,stagingStatus:'confirmed'}
    }
    return {snapshotId:snap.snapshotId,stagingStatus:'conflict_halted'}
  })
  return receipt(updated[0].snapshotId,{snapshots:updated,autoConfirmed,needsReview:updated.length-autoConfirmed})
}
