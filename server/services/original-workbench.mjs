import {navigationPolicy} from '../auth/object-policy.mjs'
import {relaunchHistory} from './relaunches.mjs'
import {selfLabel} from './person-labels.mjs'
import {crewOptions} from './crew.mjs'
import {workbenchList,workbenchDetail,workbenchScopes} from './workbench.mjs'
import {manuscripts} from './videos.mjs'
import {allowed,clean} from './workflow.mjs'
import {readManuscripts} from '../../shared/parsers/manuscript.mjs'
import {visibleLessons} from './original-lessons.mjs'

const channel={wechat_channels:'视频号',douyin:'抖音'}
const has=(record,action)=>record?.allowedActions?.includes(action)===true
const time=value=>Number.isSafeInteger(value)&&value>0?new Date(value+28800000).toISOString().slice(0,16):''
const slot=v=>v.scheduledDate && Number.isInteger(v.editWindowStartMin)?
  v.scheduledDate+'T'+[Math.floor(v.editWindowStartMin/60),v.editWindowStartMin%60].map(x=>String(x).padStart(2,'0')).join(':'):''
const short=id=>!id?'':id.length>12?id.slice(0,5)+'…'+id.slice(-4):id
const label=(record,id)=>record?.personLabels && Object.hasOwn(record.personLabels,id)?record.personLabels[id]:short(id)
const line=v=>['B','C'].includes(v.businessLine)?v.businessLine:({duanzong_b:'B',duanzong_c:'C',shanshi_b:'B'})[v.destinationId]??'unknown'
const emptyMedia=()=>Object.fromEntries(['organic','adAccounts','plans','creatives','snapshots','patrols','patrolRecords',
  'beans','links','leads','payments','breakdowns','retros','requests'].map(key=>[key,[]]))

// These rights drive legacy navigation only. Check workbench.allowedActions
// on each object; the business service always authorizes again on write.
function subject(me,hasCreation) {
  const role=name=>me.domainRoles.includes(name)
  const boss=role('boss'),manager=boss||role('ops')
  const rights=[]
  if(manager)rights.push('交稿','审稿')
  if(role('shooter'))rights.push('拍摄')
  if(role('editor'))rights.push('剪辑')
  if(me.navigation.includes('review'))rights.push('审片')
  if(me.navigation.includes('publishing'))rights.push('发布')
  if(manager && (boss || hasCreation))rights.push('管理')
  const capabilities=[]
  if(me.canViewFunds && me.navigation.includes('funds')){
    capabilities.push('运营复盘','资金查看')
    if(manager||role('media_buyer'))capabilities.push('投放操作')
  }
  return {id:me.personId,name:me.displayName||short(me.personId),rights,capabilities,boss}
}

function script(v,m) {
  const raw=m?.contentMarkdown??''
  const parsed=raw && readManuscripts(raw)[0]
  return {title:parsed?.title||v.topicTitle,body:parsed?.script||raw,ip:v.label??'',shots:(parsed?.shots??[]).map(s=>({
    duration:s.duration??'',visual:s.visual??'',speech:s.speech??''})),caption:parsed?.caption??'',
    coverTitle:parsed?.coverTitle??'',original:raw}
}

function clip(v,c,following) {
  const timing=v.production?.timeline?.find(t=>t.cutVersionId===c.cutVersionId)
  const notes=(c.notes??[]).map(note=>({
    id:note.noteId,cardId:v.videoId,clipId:c.cutVersionId,authorId:note.authorPersonId,
    who:label(note,note.authorPersonId),time:time(note.createdAt),created:time(note.createdAt),
    at:note.timecodeMs/1000,text:note.body,scope:'time',rev:c.cutNo,
    done:note.status==='resolved'||note.status==='waived',doneBy:note.resolvedByPersonId??undefined,
    doneAt:note.resolvedByPersonId?time(note.updatedAt):undefined,reply:note.waiverReason??undefined,
    category:({must_fix:'必改',suggestion:'建议',note:'备注'})[note.severity],workbench:note
  }))
  const approval=c.approval?.decision??c.approvalDecision
  const decision=c.stage==='rough_cut'?c.seenByMe?'已看':undefined:
    approval==='approved'?'通过':approval==='rejected'||c.status==='changes_requested'?'需修改':undefined
  return {id:c.cutVersionId,kind:c.stage==='rough_cut'?'初剪':'精剪',rev:c.cutNo,
    by:c.editorPersonId??'',when:time(timing?.submittedAt??c.submittedAt),notes,decision,reason:c.returnReason??undefined,
    reviewedAt:time(c.approval?.createdAt)||undefined,reviewedBy:c.approval?.reviewerId??undefined,
    supersededBy:following?.cutVersionId,source:'',link:'',file:'',playbackAllowed:has(c,'playback.issue'),workbench:c}
}

function publication(v,cuts) {
  const targets=[],publishTasks=[],receipts=[]
  for(const t of v.publishTasks??[]){
    const c=cuts.find(c=>c.approvalId===t.approvalId || c.approval?.approvalId===t.approvalId)
    if(!c || !t.approvalId || !Object.hasOwn(channel,t.platform))continue
    const linked=c.cutVersionId===v.latestCut?.cutVersionId && c.rawBindingStatus==='current' &&
      c.status==='approved' && c.approvalDecision==='approved' && ['pending','published'].includes(t.status)
    if(linked)targets.push(t.accountId)
    const receiptId=t.status==='published'?t.taskId+':'+t.revisionCount:undefined
    publishTasks.push({id:t.taskId,cardId:v.videoId,clipId:c.cutVersionId,accountId:t.accountId,receiptId,
      assigneeId:t.assignedPublisherId??'',ownerType:t.publishPolicyMode==='editor_publish'?'editor':
        t.publishPolicyMode==='ops_publish'?'ops':'account_rule',status:t.status==='cancelled'?'canceled':
          t.status==='frozen_revoked'?'blocked':t.status,policyVersion:t.version,createdAt:time(t.createdAt),
      updatedAt:time(t.updatedAt),rowVersion:t.version,workbench:t})
    if(!receiptId || !t.revisionCount || !t.actualPublisherId || !t.publishedAt)continue
    const revision=t.revisions?.at(-1)
    const postId=revision?.platformPostId??t.platformPostId
    receipts.push({id:receiptId,taskId:t.taskId,clipId:c.cutVersionId,account:t.accountId,platform:channel[t.platform],
      name:t.accountId,by:t.actualPublisherId,operator:t.recordedByPersonId??'',at:time(t.publishedAt),revision:c.cutNo,
      url:revision?.platformUrl??'',key:postId?channel[t.platform]+':'+postId:'',platformPostId:postId??null,
      title:v.topicTitle,contentSource:'card_fallback',availability:'unknown',source:'operator',workbenchReceipt:true,
      correctionCount:t.revisionCount-1,confirmedAt:time(revision?.createdAt)||undefined,
      correctedAt:t.revisionCount>1?time(revision?.createdAt):undefined,correctedBy:t.revisionCount>1?t.recordedByPersonId:undefined})
  }
  return {targets,publishTasks,receipts}
}

function card(v) {
  const handoff=v.handoff,latest=v.latestManuscript
  const all=(v.cuts??(v.latestCut?[v.latestCut]:[])).toSorted((a,b)=>a.cutNo-b.cutNo)
  const delivered=all.filter(c=>c.sourceBound && c.rawBindingStatus==='current')
  const clips=delivered.map(c=>clip(v,c,all[all.indexOf(c)+1]))
  const revisions=(v.manuscripts??(latest?[latest]:[])).toSorted((a,b)=>a.revisionNo-b.revisionNo)
  const scriptVersions=revisions.map(m=>({...script(v,m),revision:m.revisionNo,by:m.authorPersonId,
    at:time(m.createdAt),origin:m.revisionNo===1?'导入':'修订',feedback:m.returnReason??undefined}))
  const approved=!v.manuscriptRequired||latest?.reviewStatus==='approved'
  const raw=['accepted','submitted'].includes(handoff?.status)?'已交接':''
  const current=v.latestCut
  const final=current?.status==='approved' && current.rawBindingStatus==='current' && current.approvalDecision==='approved'
  const pub=publication(v,all)
  const grants=final?[{clipId:current.cutVersionId,
    publicAllowed:v.archiveStatus==='active' && (pub.targets.length>0 || has(v,'publish.create')),
    adAllowed:false,shareAllowed:false,allowRemix:false,recommendedForAds:false,privacyChecked:false}]:[]
  const history=[]
  const event=(when,what,actorId,record)=>{
    if(when)history.push({when,what,actorId,who:label(record,actorId)})
  }
  event(time(v.production?.createdAt),'建卡',v.creatorPersonId)
  for(const rev of scriptVersions)event(rev.at,'提交稿件 v'+rev.revision,rev.by)
  event(time(handoff?.createdAt),'交接原片 v'+handoff?.rawVersion,v.assignedShooterId)
  event(time(handoff?.acceptedAt),'接收原片',v.assignedEditorId)
  for(const item of clips){
    event(item.when,'提交'+item.kind+' v'+item.rev,item.by)
    event(item.reviewedAt,item.decision??'终审记录',item.reviewedBy,item.workbench.approval)
  }
  for(const r of pub.receipts)event(r.at,r.platform+'发布',r.by)
  history.sort((a,b)=>a.when.localeCompare(b.when))
  const content=scriptVersions.at(-1)??script(v)
  return {...content,title:v.topicTitle,id:v.videoId,serialNo:v.videoId,rowVersion:v.version,businessLine:line(v),
    previous:scriptVersions.at(-2),
    scriptVersions,revision:latest?.revisionNo??0,author:latest?.authorPersonId??v.creatorPersonId??'',
    writerId:latest?.authorPersonId,reviewer:v.assignedReviewerId??'',judge:current?.designatedReviewerId??v.assignedReviewerId??'',
    worker:v.assignedShooterId??'',editor:v.assignedEditorId??'',approved,feedback:latest?.returnReason??undefined,
    slot:v.shootAt??'',editSlot:slot(v),place:'',due:v.due??undefined,shootGroupId:v.production?.shootSession??undefined,
    raw,rawPending:handoff?.status==='rejected'||!handoff&&v.production?.existingFootage===true,
    rawOwnerId:v.assignedShooterId,rawProvidedBy:handoff?v.assignedShooterId:undefined,rawProvidedAt:time(handoff?.createdAt)||undefined,
    rawChangedAt:handoff?.rawVersion>1?time(handoff.createdAt):undefined,linkIssue:handoff?.returnReason??undefined,
    acceptedBy:handoff?.status==='accepted'?v.assignedEditorId:undefined,
    acceptedAt:handoff?.status==='accepted'?time(handoff.acceptedAt):undefined,
    parentId:v.parentVideoId??undefined,clips,...pub,grants,history,workbench:v,
    readOnly:v.archiveStatus!=='active',canceled:v.archiveStatus==='frozen_revoked'||v.archiveStatus==='archived',
    cancelReason:v.archiveStatus==='frozen_revoked'?'终审已撤销':v.archiveStatus==='archived'?'已归档':undefined}
}

// Input is the caller-specific workbench projection, never raw database rows.
// Optional crew lists come from each eligible, online-verified project's existing
// crew-options service. They must not grant write access to another project.
export function originalWorkbench(data) {
  const {me,scopes=[],allowedActions=[]}=data
  allowed(me?.personId && me.domainRoles?.length && me.navigation?.includes('videos'))
  const viewer=subject(me,allowedActions.includes('video.create'))
  const members=new Map([[viewer.id,viewer]]),accounts=new Map()
  function add(id,displayName,right) {
    if(!id||id===viewer.id)return
    if(!members.has(id))members.set(id,{id,name:displayName||short(id),rights:[]})
    const m=members.get(id)
    if(right&&!m.rights.includes(right))m.rights.push(right)
    if(displayName)m.name=displayName
  }
  function account(a) {
    if(!a.accountId||!Object.hasOwn(channel,a.platform))return
    accounts.set(a.accountId,{id:a.accountId,channel:channel[a.platform],name:a.accountId,handle:'',
      active:true,platform:a.platform})
  }
  for(const scope of scopes) {
    account(scope)
    if(has(scope,'video.create')&&scope.crew)
      for(const [field,right] of [['shooters','拍摄'],['editors','剪辑'],['reviewers','审片']])
        for(const candidate of scope.crew[field])add(candidate.personId,candidate.displayName,right)
  }
  for(const v of data.videos){
    for(const id of [v.assignedEditorId,v.assignedShooterId,v.assignedReviewerId])
      add(id,v.personLabels?.[id])
    add(v.latestManuscript?.authorPersonId)
    for(const c of v.cuts??(v.latestCut?[v.latestCut]:[]))add(c.designatedReviewerId,c.personLabels?.[c.designatedReviewerId])
    for(const task of v.publishTasks){
      account(task)
      add(task.assignedPublisherId,task.personLabels?.[task.assignedPublisherId])
    }
    for(const a of [...v.publishAccounts??[],...v.reviewAccounts??[]])account(a)
  }
  const db={members:[...members.values()],accounts:[...accounts.values()],cards:data.videos.map(card),media:emptyMedia(),
    defaults:{reviewer:'',editor:'',worker:'',judge:'',targets:[]},scopes,allowedActions}
  return {me,viewer,db,scopes,allowedActions}
}

function project(ctx,data) {
  const {db,actor}=ctx
  const grants=navigationPolicy(db,actor)
  const me={...actor,...grants,...selfLabel(db,actor),...(ctx.officeLinks?{officeLinks:ctx.officeLinks}:{})}
  if(me.canViewFunds && me.domainRoles.some(r=>['boss','ops'].includes(r)))me.dossierSyncEnabled=ctx.archiveEnabled===true
  const scopes=data.scopes.map(s=>has(s,'video.create')?{...s,crew:crewOptions(ctx,s)}:s)
  const {enabled,lessons,permitted}=visibleLessons(ctx,data.videos.map(v=>v.videoId))
  for(const v of data.videos)if(permitted.has(v.videoId)){
    v.allowedActions=[...v.allowedActions,'lesson.read',...v.archiveStatus==='active'?['lesson.write']:[]]
  }
  return {...originalWorkbench({...data,me,scopes}),lessons,lessonsEnabled:enabled}
}
export function originalList(ctx,params) {
  return project(ctx,workbenchList({...ctx,original:true},params))
}
export function originalDetail(ctx,params) {
  const video=workbenchDetail({...ctx,original:true},params)
  if(video.canViewFunds)video.relaunches=relaunchHistory(ctx,video.videoId)
  const revisions=manuscripts(ctx,params).revisions
  const contents=new Map(revisions.map(m=>[m.revisionNo,clean(m.contentMarkdown,64000)]))
  for(const m of video.manuscripts)m.contentMarkdown=contents.get(m.revisionNo)
  const scopes=workbenchScopes(ctx)
  return project(ctx,{videos:[video],scopes,allowedActions:[...new Set(scopes.flatMap(s=>s.allowedActions))]})
}
