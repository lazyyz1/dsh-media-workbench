import { creativeView } from '../services/creative-view.mjs'
import { createDeliveryVault,auditAccessRefusal } from '../security/credential-vault.mjs'
import * as crew from '../services/crew.mjs'
import * as desk from '../services/workbench.mjs'
import {originalList,originalDetail} from '../services/original-workbench.mjs'
import {readLessons,saveLesson} from '../services/original-lessons.mjs'
import {readBreakdown,saveBreakdown} from '../services/original-breakdowns.mjs'
import * as rules from '../services/rules.mjs'
import { identifier,sha256 } from '../../shared/contracts/office-identity-v1.mjs'
import { requireAuthorized,localSession,verifyActiveSession } from '../auth/authorization.mjs'
import { objectPolicy } from '../auth/object-policy.mjs'
import { deny,ServiceError } from '../auth/office-verifier.mjs'
import { check,clean,ids,parse,shape,writeOperation } from '../services/workflow.mjs'
import * as cards from '../services/videos.mjs'
import * as editing from '../services/editing.mjs'
import * as publishing from '../services/publishing.mjs'
import * as ads from '../services/performance.mjs'
import * as haitun from '../services/haitun.mjs'
import * as observations from '../services/haitun-observations.mjs'
import * as haitunMaterials from '../services/haitun-materials.mjs'
import * as adminGrants from '../services/admin-grants.mjs'
import { readRuntimeControl } from '../runtime/runtime-control.mjs'
import {saveRelaunch} from '../services/relaunches.mjs'
import * as derivatives from '../services/derivatives.mjs'
import { prepareImport } from '../services/ad-input.mjs'
import { parseTranscript } from '../../shared/parsers/transcript.mjs'
import { uploadWorkflow } from '../storage/upload-session.mjs'
import { preview,previewReader } from '../storage/frame-preview.mjs'
import { getProjectBudget,setProjectBudget } from '../ai/cost-ledger.mjs'
import * as archive from '../services/archive-options.mjs'
import { startReviewRun } from '../services/review-runs.mjs'
import { approvePipeline } from '../ai/approvals.mjs'

const v = '/videos/:videoId'
const cut = v+'/cuts/:cutVersionId'
const uploads = '/uploads/sessions'
const session = uploads+'/:sessionId'
const routes = [
  ['GET','/projects/:projectId/lines/:businessLine/accounts/:accountId/crew-options','video.create',crew.crewOptions],
  ['GET',cut+'/reviewer-options','cut.upload',crew.reviewerOptions],
  ['GET',cut+'/delegate-options','delegation.write',crew.delegateOptions],
  ['GET',v+'/manuscripts/:revisionNo','video.read',cards.manuscriptRevision],
  ['GET','/videos','video.list',desk.list],
  ['GET','/workbench/videos','video.list',desk.workbenchList],
  ['GET','/workbench/original','video.list',originalList],
  ['GET','/workbench/original/:videoId','video.read',originalDetail],
  ['GET','/workbench/lessons','lesson.read',readLessons],
  ['GET',v+'/lessons','lesson.read',readLessons],
  ['POST',v+'/lessons','lesson.write',saveLesson,16384],
  ['GET',cut+'/breakdown','breakdown.read',readBreakdown],
  ['POST',cut+'/breakdown','breakdown.write',saveBreakdown,262144],
  ['GET','/workbench'+v+'/detail','video.read',desk.workbenchDetail],
  ['GET',v+'/detail','video.read',desk.detail],
  ['GET','/imports/ad-candidates','funds.read',ads.candidates],
  ['GET','/rules/center','rules.read',rules.center],
  ['POST','/rules/:ruleKind/refresh','rules.refresh'],
  ['POST','/projects/:projectId/ai-budget','ai.budget',setProjectBudget],
  ['GET','/projects/:projectId/ai-budget/:businessLine/:accountId/:budgetMonth','ai.budget.read',getProjectBudget],
  ['GET',v+'/archive-options','archive.read',archive.options],
  ['POST',v+'/archive-cancel','archive.cancel',archive.cancel],
  ['POST',cut+'/archive-approvals','archive.approve',archive.approve,16384],
  ['POST',v+'/review-runs','review.run',startReviewRun,16384],
  ['POST',cut+'/ai-jobs','ai.approve',approvePipeline],
  ['POST',uploads,'upload.initiate'],
  ['POST',session+'/parts','upload.parts'],
  ['PUT',session+'/parts/:partNumber/:ticket','upload.put'],
  ['POST',session+'/complete','upload.complete'],
  ['POST',session+'/abort','upload.abort'],
  ['GET',session,'upload.progress'],
  ['POST',cut+'/playback','playback.issue'],
  ['GET',cut+'/creative','creative.read'],
  ['GET',cut+'/frames/:frameIndex','preview.read'],
  ['GET',cut+'/preview','preview.read'],
  ['GET','/playback/:handle','playback.stream'],
  ['HEAD','/playback/:handle','playback.stream'],
  ['POST','/videos','video.create',cards.createVideo,262144],
  ['GET',v+'/schedule','video.read',cards.readSchedule],
  ['PATCH',v+'/schedule','schedule.write',cards.schedule],
  ['PATCH',v+'/crew','crew.write',crew.reassign],
  ['PATCH',v+'/publish-policy','policy.write',cards.changePolicy],
  ['POST',v+'/manuscripts','manuscript.write',cards.manuscript,262144],
  ['POST',v+'/manuscripts/:revisionNo/review','manuscript.review',cards.reviewManuscript,16384],
  ['GET',v+'/manuscripts','video.read',cards.manuscripts],
  ['POST',v+'/handoffs','handoff.submit',cards.handoff,16384],
  ['POST','/handoffs/batch','handoff.batch',cards.handoff,524288],
  ['POST',v+'/handoffs/:handoffId/access','handoff.access',null,16384],
  ['POST',v+'/handoffs/:handoffId/accept','handoff.accept',cards.accept],
  ['POST',v+'/handoffs/:handoffId/reject','handoff.reject',cards.rejectHandoff,16384],
  ['POST',v+'/cut-reservations','cut.reserve',editing.reserve],
  ['POST',v+'/cuts','cut.upload',editing.finalize],
  ['POST',cut+'/transcript','transcript.upload',editing.uploadTranscript,2097152],
  ['GET',cut+'/transcript','video.read',editing.transcript],
  ['POST',cut+'/rough-seen','review.seen',editing.roughSeen,16384],
  ['POST',cut+'/review-notes','review.note',editing.note],
  ['PATCH',cut+'/review-notes/:noteId','review.resolve',editing.resolveNote],
  ['POST',cut+'/delegations','delegation.write',editing.delegate],
  ['DELETE',cut+'/delegations/:delegationId','delegation.revoke',editing.undelegate],
  ['POST',cut+'/approve','review.approve',editing.approve],
  ['POST',cut+'/request-changes','review.return',editing.requestChanges,16384],
  ['POST',cut+'/revoke-approval','approval.revoke',editing.revoke],
  ['POST',v+'/publish-tasks','publish.create',publishing.create],
  ['POST','/publish-tasks/:taskId/claim','publish.claim',publishing.claim],
  ['POST','/publish-tasks/:taskId/receipt','receipt.write',publishing.record],
  ['GET','/publish-tasks/:taskId/revisions','video.read',publishing.revisions],
  ['POST','/imports/haitun/preview','haitun.preview',haitun.preview,65536],
  ['POST','/imports/haitun/confirm','haitun.confirm',haitun.confirm,65536],
  ['POST','/imports/haitun/observations','haitun.observe',observations.saveObservation,65536],
  ['GET','/projects/:projectId/lines/:businessLine/accounts/:accountId/haitun-observations','haitun.read',observations.readObservations],
  ['GET','/projects/:projectId/lines/:businessLine/accounts/:accountId/haitun-observations/:originKey','haitun.read',observations.readOrigin],
  ['POST','/imports/haitun/associate','haitun.associate',observations.associateObservation,16384],
  ['GET','/imports/haitun/materials','haitun.materials.read',haitunMaterials.readMaterials],
  ['POST','/imports/haitun/materials/observations','haitun.materials.write',haitunMaterials.saveMaterialObservation,262144],
  ['POST','/imports/haitun/materials','haitun.materials.decision',haitunMaterials.saveMaterialDecision,16384],
  ['GET','/admin/grants','admin.grants.read',adminGrants.listDomainGrants],
  ['POST','/admin/grants','admin.grants.write',adminGrants.saveDomainGrants,16384],
  ['POST','/imports/ad-candidates','funds.write',ads.importCandidates,2097152],
  ['POST','/imports/ad-candidates/:snapshotId/confirm','funds.confirm',ads.confirm],
  ['POST','/imports/ad-candidates/:snapshotId/reject','funds.reject',ads.reject],
  ['GET',v+'/insights','insights.read',ads.insights],
  ['POST',v+'/relaunches','relaunch.save',saveRelaunch,16384],
  ['POST',v+'/organic-reports','organic.submit',ads.submitOrganic],
  ['POST',v+'/organic-reports/:reportId/:decision','organic.decide',ads.decideOrganic],
  ['POST',v+'/sales-reports','sales.aggregate',ads.salesReports],
  ['GET',v+'/performance','video.read',ads.performance],
  ['POST',v+'/short-links','tracking.write',ads.shortLink],
  ['POST','/sales-quality','sales.aggregate',ads.sales],
  ['POST',v+'/remakes','remake.submit',derivatives.submit],
  ['POST','/remakes/:remakeId/approve','remake.approve',derivatives.approveRemake],
  ['POST','/remakes/:remakeId/spawn','remake.spawn',derivatives.spawn,262144],
  ['POST',v+'/external-briefs/preview','brief.preview',derivatives.preview],
  ['POST','/external-briefs/:exportId/approve','brief.approve',derivatives.approveBrief],
  ['POST','/external-briefs/:exportId/export','brief.export',derivatives.exportBrief],
].map(([method,path,action,run,limit=16384]) => ({ method,action,run,limit,parts:path.split('/') }))

export function matchWorkflow(method,path) {
  const parts = path.slice('/media/api/v1'.length).split('/')
  for (const route of routes) {
    if (method!==route.method || parts.length!==route.parts.length) continue
    const params = {}
    if (route.parts.every((name,i) => {
      if (!name.startsWith(':')) return name===parts[i]
      params[name.slice(1)] = parts[i]
      return identifier(parts[i])
    })) return { ...route,params }
  }
}

// JSON.parse discards duplicate keys. Scan string tokens including escaped names
// so an ambiguous request cannot be validated or signed as two different objects.
function decode(raw) {
  const input = new TextDecoder('utf8',{ fatal:true }).decode(raw)
  const stack = []
  const tokens = /"(?:[^"\\]|\\.)*"|[{}\[\]]/g
  for (const match of input.matchAll(tokens)) {
    const token = match[0]
    if (token==='{' || token==='[') {
      check(stack.length<10)
      stack.push(new Set())
    } else if (token==='}' || token===']') stack.pop()
    else {
      let pos = match.index+token.length
      while (/\s/.test(input[pos])) pos++
      if (input[pos]!==':') continue
      const name = JSON.parse(token)
      check(!stack.at(-1)?.has(name))
      stack.at(-1).add(name)
    }
  }
  const data = JSON.parse(input)
  check(data && Object.getPrototypeOf(data)===Object.prototype)
  return data
}

function batch(env,route,key,body) {
  shape(body,['items'])
  const { items } = body
  check(Array.isArray(items) && items.length && items.length<=50)
  for (const item of items) ids(item?.videoId)
  check(new Set(items.map(i => i.videoId)).size===items.length,'DUPLICATE_VIDEO')
  const results = items.map(({ videoId,...b }) => {
    try {
      const item = { ...route,params:{ videoId } }
      const rowKey = [key,videoId]
      const result = writeOperation(env,item,rowKey,sha256(JSON.stringify(b)),b)
      return { ...result.body,ok:true,error:null }
    } catch (error) {
      return { videoId,ok:false,rawVersion:null,handoffId:null,
        error:error instanceof ServiceError ? error.message : 'SERVICE_UNAVAILABLE' }
    }
  })
  return { status:200,body:{ results } }
}

export async function workflow(env,route,readBytes) {
  try { return await dispatch(env,route,readBytes) }
  catch (error) {
    if (route.action!=='handoff.access' || env.refusalRecorded) throw error
    const known = auditAccessRefusal(env.db,env.req,route.params)
    if (known && error.status===401) deny(403,'FORBIDDEN')
    throw error
  } finally {
    if (env.ownsKeys) for (const key of env.credentialKeys?.values() ?? []) key.fill(0)
  }
}

async function dispatch(env,route,readBytes) {
  const { req,db,officeOrigin,authorityClient } = env
  const { action,method,params } = route
  const actor = localSession(req,db)
  const ctrl = readRuntimeControl()
  if (!ctrl.MEDIA_MASTER_ENABLED) deny(503,'MEDIA_DISABLED')
  if (action.startsWith('upload.') && !ctrl.MEDIA_UPLOAD_ENABLED) deny(503,'UPLOAD_DISABLED')
  if (['review.run','ai.approve'].includes(action) && !ctrl.MEDIA_AI_ENABLED) deny(503,'AI_DISABLED')
  if ((action.startsWith('haitun.') || action==='funds.write') && !ctrl.MEDIA_HAITUN_ENABLED) deny(503,'HAITUN_DISABLED')
  if (action==='video.list' && req.url.includes('?')) {
    const query = new URLSearchParams(req.url.slice(req.url.indexOf('?')+1))
    const id = query.get('destinationId')
    check(query.size===1 && Object.hasOwn(rules.labels,id),'INVALID_SCOPE')
    params.destinationId = id
  } else check(!req.url.includes('?'),'INVALID_SCOPE')
  if (['archive.read','archive.approve','review.run'].includes(action) && !env.archiveEnabled) deny(503,'ARCHIVE_DISABLED')
  if (action==='playback.stream') {
    await env.playback.stream(env,params.handle)
    return
  }
  if (action==='upload.progress') return { status:200,body:await uploadWorkflow(env,route,actor,{}) }
  if (action==='creative.read')return {status:200,body:await creativeView(env,params)}
  if (action==='preview.read') return {status:200,body:await preview(env,params)}
  if(route.run===originalList || route.run===originalDetail || route.run===readLessons || route.run===readBreakdown) {
    let officeLinks
    if ((route.run===originalList || route.run===originalDetail) && env.publicOrigin && typeof authorityClient?.checkSession === 'function') {
      const checked = await verifyActiveSession(req, { db, authorityClient, action: 'video.read' })
      officeLinks = {
        sales: checked.navigation.sales === true,
        boss: checked.navigation.boss === true,
        bossBoard: checked.navigation.boss === true,
      }
    }
    const current=await requireAuthorized(req,{db,action:'video.read',sensitive:true,authorityClient})
    return {status:200,body:route.run({db,actor:current,tenant:current.tenantId,person:current.personId,
      reader:previewReader(env),storage:env.storage,archiveEnabled:env.archiveEnabled,
      ...(officeLinks ? { officeLinks } : {})},params)}
  }
  if (action==='ai.budget.read' || action==='insights.read' || action==='haitun.read' || action==='funds.read' ||
      action==='haitun.materials.read' || action==='admin.grants.read' ||
      method==='GET' && route.parts.at(-1).endsWith('-options')) {
    const current = await requireAuthorized(req,{ db,action,sensitive:true,authorityClient })
    return { status:200,body:route.run({ db,actor:current,tenant:current.tenantId,person:current.personId },params) }
  }
  if (method==='GET') {
    const last = route.parts.at(-1)
    let activeActor = actor
    if ((last==='performance' || last==='detail') && params.videoId) {
      if (objectPolicy(db,actor,{ videoId:params.videoId }).canViewFunds) {
        activeActor = await requireAuthorized(req,{ db,action:'funds.read',sensitive:true,authorityClient })
      }
    }
    return { status:200,body:route.run({ db,actor:activeActor,tenant:activeActor.tenantId,person:activeActor.personId,
      ...route.parts[1]==='workbench' && {reader:previewReader(env)} },params) }
  }
  if (!officeOrigin || req.headers.origin!==officeOrigin || req.headers['x-csrf-token']!==sha256(req.headers.authorization))
    deny(403,'INVALID_SOURCE')
  const key = req.headers['idempotency-key']
  check(identifier(key),'INVALID_IDEMPOTENCY_KEY')
  if (action==='upload.put') return { status:200,body:await uploadWorkflow(env,route,actor,{ key,readBytes }) }
  if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(req.headers['content-type']) || req.headers['content-encoding'])
    deny(415,'JSON_REQUIRED')
  const raw = await readBytes(req,route.limit)
  const body = parse(() => decode(raw))
  if (action.startsWith('upload.')) return { status:200,
    body:await uploadWorkflow(env,route,actor,{ key,digest:sha256(raw),body }) }
  if (action==='playback.issue') return { status:200,body:await env.playback.issue(env,params,body,key) }
  // All office and other asynchronous work ends before taking a SQLite write lock.
  const refresh = action==='rules.refresh'
  await requireAuthorized(req,{ db,action:refresh ? rules.refreshAction(params.ruleKind) : action,sensitive:true,authorityClient })
  env.requireWritable?.()
  if (['handoff.access','handoff.submit','handoff.batch'].includes(action)) {
    try { Object.assign(env,env.getCredentials()) } catch { deny(503,'CREDENTIAL_UNAVAILABLE') }
  }
  if (action==='handoff.access') {
    shape(body,['rawVersion'])
    check(Number.isSafeInteger(body.rawVersion) && body.rawVersion>0)
    const vault = createDeliveryVault(env)
    let response
    vault.read({...params,rawVersion:body.rawVersion},key,(shareUrl,plaintext)=>{
      response = {shareUrl,...plaintext && {passcode:plaintext.toString('utf8')}}
    })
    return {status:200,body:response}
  }
  if (refresh) return {status:200,body:await rules.refresh(env,params,key,body)}
  if (action==='handoff.batch') return batch(env,route,key,body)
  if (action==='funds.write') env.rows = prepareImport(body)
  if (['manuscript.write','remake.spawn'].includes(action) || action==='video.create' && Object.hasOwn(body,'contentMarkdown'))
    env.manuscript = cards.parseManuscript(body.contentMarkdown)
  if (action==='transcript.upload') {
    clean(body.content,1048576)
    env.transcript = parse(() => parseTranscript(body.format,body.content),'INVALID_TRANSCRIPT')
  }
  env.selections = await crew.checkSelections({...env,actor,tenant:actor.tenantId,person:actor.personId},route,body)
  env.requireWritable?.()
  return writeOperation(env,route,key,sha256(raw),body)
}
