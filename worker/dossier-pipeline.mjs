import { actorOf,createCostLedger } from '../server/ai/cost-ledger.mjs'
import { approvedManuscript,rules } from '../server/ai/approvals.mjs'
import { activeTranscript,asset,currentCut,paidScope,readImage } from '../server/ai/evidence.mjs'
import { policyData,transcriptFor } from '../server/ai/tasks.mjs'
import { audit } from '../server/auth/session-service.mjs'
import { objectPolicy } from '../server/auth/object-policy.mjs'
import { directories,FULL,resolveTableTarget,validateIsolation } from '../server/feishu/kb-targets.mjs'
import { syncDossierToFeishu as syncVideoDossier } from '../server/feishu/dossier-sync.mjs'
import { syncBitableRecord } from '../server/feishu/bitable-sync.mjs'
import { conflict,found,integer } from '../server/services/workflow.mjs'
import { activeDispatch } from '../server/services/dossier-dispatch.mjs'
import { createDossierJobGuard } from './dossier-authorization.mjs'
import { framePng } from './ffmpeg-pipeline.mjs'
import { paidTask } from './paid-task.mjs'

import {validateFields,authorizeTable} from '../server/feishu/bitable-schema.mjs'
import {resolveSelection,normalizeSelection} from '../server/services/archive-scope.mjs'
import {productionHistory} from '../server/services/production-history.mjs'
import {labels} from '../server/services/rules.mjs'
import {approvedLink} from '../server/feishu/projection.mjs'

const platformName=id=>id==='wechat_channels'?'视频号':id==='douyin'?'抖音':id
function projection(db,job,input) {
  const {tenantId,videoId}=input
  const card=found(db.prepare(`SELECT * FROM videos JOIN video_cards USING(tenant_id,video_id)
    WHERE tenant_id=? AND video_id=? AND account_id=? AND version=? AND archive_status='active'`)
    .get(tenantId,videoId,job.account_id,job.video_version))
  const actor=actorOf(job)
  const source=resolveSelection({db,actor,tenant:tenantId},card,input)
  const {plans,salesRows,metrics}=source
  if(!input.snapshotIds)conflict(!salesRows.length || !plans.length ||
    salesRows[0].business_date===plans[0].business_date,'SALES_WINDOW_MISMATCH')
  if(!plans.length && !source.natural.length) metrics.totalPlays=card.total_plays
  const published=db.prepare(`SELECT platform,account_id accountId,published_at publishedAt,platform_post_id postId,
    platform_url url,actual_publisher_id actual,recorded_by_person_id recorder
    FROM publish_tasks WHERE tenant_id=? AND video_id=? AND status='published' AND source_asset_id=?
    ORDER BY published_at,rowid`).all(tenantId,videoId,input.sourceAssetId)
    .filter(t=>objectPolicy(db,actor,{videoId,accountId:t.accountId,platform:t.platform}).allowedActions.includes('video.read'))
  const publishDate=published.length?new Date(published[0].publishedAt+28800000).toISOString().slice(0,10):null
  return {...source,card,published,publishDate}
}

async function makeDossier(ctx,analysis,review,projection,campaignReview=null) {
  const { db,input,checkpoint,storage,signal,workRoot,ffmpegBin } = ctx
  const { tenantId,videoId } = input
  const { card,plans,metrics,sales,publishDate,published,ledgers,natural,salesRows } = projection
  const { source } = currentCut(db,input)
  const verified = db.prepare(`SELECT status FROM media_audit_events WHERE tenant_id=? AND action='media.verified'
    AND json_valid(status) AND json_extract(status,'$.result.sourceAssetId')=?`).get(tenantId,source.asset_id)
  const verifiedData=verified && JSON.parse(verified.status).result
  const times=verifiedData?.frames
  const frames = []
  for (const id of input.frames) {
    await checkpoint()
    const image = await readImage(storage,asset(db,input,id,'keyframe'),signal)
    const png = image.mime==='image/png' ? image.bytes : await framePng(image.bytes,{ signal,workRoot,ffmpegBin })
    frames.push({ png,timeSec:times?.find(f => f.id===id)?.timeSec })
  }
  const t = transcriptFor(db,input)
  const manuscript = approvedManuscript(db,input)?.content_markdown
  const { hypotheses:ideas=[],recommendations } = analysis.analysis
  const segments=JSON.parse(t.segments_json)
  const acts = ideas.slice(0,5).map((h,i) => {
    const index = input.frames.indexOf(h.evidence_id)
    const start=frames[index]?.timeSec
    const match=start!=null?segments.find(seg=>seg.startMs!=null && seg.startMs<=start*1000 && seg.endMs>start*1000):null
    return { visual:index<0 ? '文字稿线索' : '镜头 '+(index+1),startSec:start,quote:match?.text?.slice(0,120),
      purpose:'假设 · '+h.text,reuse:recommendations.find(r => r.evidence_id===h.evidence_id)?.action }
  })
  const history=productionHistory({db,tenant:tenantId,actor:actorOf(ctx.job)},videoId,true)
  const ip=labels[card.destination_id]
  const videoUrl=published.map(x=>approvedLink(x.url,ctx.approvedOrigins)).find(Boolean)
  const revisions=history.timeline.map(v=>'v'+v.cutNo+' '+(v.stage==='fine_cut'?'精剪':'初剪')+
    (v.decisions.some(x=>x.decision==='rejected')?'（退改）':v.decisions.some(x=>x.decision==='approved')?'（通过）':''))
  const planNotes=ledgers.map(r=>[r.businessDate,platformName(r.platform),r.accountId,r.planId,
    '播放 '+(r.totalPlays??'待核'),'添加 '+(r.addPeople??'待核')].join(' · '))
  const naturalNotes=natural.map(r=>r.businessDate+' · '+platformName(r.platform)+' · 自然播放 '+r.organicPlays+' · 播完 '+(r.playCompleteCount??'待核'))
  const salesNotes=salesRows.map(r=>r.business_date+' · '+platformName(r.platform)+' · 净客资 '+(r.net_new_leads??'待核')+
    ' · 有效咨询 '+(r.valid_consults??'待核')+' · 成交 '+(r.closed_deals??'待核'))
  const records=published.map(x=>[platformName(x.platform),x.accountId,'作品编号 '+(x.postId??'未提供'),
    new Date(x.publishedAt+28800000).toISOString().slice(0,16).replace('T',' '),x.actual===x.recorder?'本人登记':'代填'].join(' · '))
  const selected=plans.length>1 ? '按计划日报累计，跨日与跨计划未去重。自然流独立观察，销售净客资不分摊。' : ''
  const cr = campaignReview?.campaignReview ?? null
  const tags=[...new Set(recommendations.map(x=>({editor:'剪辑',shooter:'拍摄',ops:'选题',boss:'决策'})[x.role]).filter(Boolean))]
  return { tenantId,videoId,version:card.version,businessDate:card.business_date,approvedTopic:card.topic_title,
    videoUrl,ip,videoEntry:records.length?'见发布记录':'待发布',reuseTags:tags.join(' / '),
    derivatives:history.relations.filter(x=>x.kind==='child').map(x=>x.videoId),
    provenance:{revisions,records,planNotes,naturalNotes,salesNotes,selected,
      relaunchNotes:input.scopeHash?projection.relaunchNotes:[]},
    mode:plans.length?'paid':'organic',ipAccount:ip+' · '+card.account_id,lineProduct:card.business_line,
    planId:plans.length>1?plans.length+' 份日报':plans[0]?.plan_id,publishDate,
    metrics,sales,frames,manuscript,analysis:analysis.analysis,
    campaignReview:cr,campaignEvidenceIds:campaignReview?.evidenceIds ?? [],evidenceIds:analysis.evidenceIds,
    story:acts,reason:acts[0]?.purpose,advice:review.advice.map(a => a.suggestion),
    formula:{ highlight:analysis.analysis.verdict?.text,hook:acts[0]?.reuse,proof:acts[3]?.reuse,cta:acts[4]?.reuse },
    syncStatus:'复盘草稿 · 待人工复核',craft:{ durationSec:source.duration_ms/1000,...verifiedData?.craft },
    specification:source.width+'×'+source.height+' · '+source.duration_ms/1000+'s',avOverview:'声画流与解码已验证',
    ...analysis.asrSkipped ? { videoCard:{ tenantId,videoId,version:card.version,assignedEditorId:card.assigned_editor_id,
      transcript:{ uploadedBy:t.uploader_person_id,text:t.content_text } } } : { doubaoTranscript:t.content_text } }
}

export function createDossierPipeline(options) {
  const { db,config,ai,asr,client,schemas,assertAcl,approvedOrigins,isolation,rasterizer,readCharge } = options
  return async ({ job,input,signal,checkpoint:verify }) => {
    const { tenantId,videoId,jobs } = input
    const ledger = createCostLedger(db,tenantId)
    const actor = actorOf(job)
    const record = (step,status) => audit(db,actor,'pipeline.'+step,job.worker_job_id,status,Date.now())
    const story = !!jobs.video_story_analysis
    const linked = story && options.requireDispatch
    const jobId = linked && activeDispatch(db,job)
    const guard = linked && createDossierJobGuard({db,tenantId,jobId,config,assertAcl,isolation,
      authorityClient:options.authorityClient})
    let stage = 'authorization'
    let initial
    function local() {
      if (linked && (!jobId || activeDispatch(db,job)!==jobId)) throw new Error('JOB_FORBIDDEN')
      if (job.action!=='dossier.sync' || tenantId!==job.tenant_id || videoId!==job.video_id ||
        !objectPolicy(db,actor,{ videoId,cutVersionId:input.cutVersionId }).allowedActions.includes('funds.write'))
        throw new Error('JOB_FORBIDDEN')
      for (const [task,id] of Object.entries(jobs)) paidScope(db,ledger.get(id),task,job.worker_job_id)
      if (story) {
        conflict(!db.prepare(`SELECT 1 FROM worker_jobs WHERE tenant_id=? AND video_id=? AND action='dossier.sync'
          AND status='succeeded' AND json_extract(input_snapshot_json,'$.jobs.video_story_analysis') IS NOT NULL
          AND json_extract(input_snapshot_json,'$.projectionVersion')>?`).get(tenantId,videoId,input.projectionVersion),
        'STALE_PROJECTION')
        const { banned,pacing } = rules(db,tenantId)
        if (!banned.snapshotId || banned.snapshotId!==input.bannedId ||
          !banned.rules.some(r => ['启用','生效','active'].includes(r.values['生效状态'])))
          throw new Error('BANNED_WORDS_UNAVAILABLE')
        conflict((pacing.snapshotId ?? null)===input.pacingId,'PACING_RULES_CHANGED')
        for (const id of input.frames) asset(db,input,id,'keyframe')
        if (input.transcriptHash || activeTranscript(db,input)) transcriptFor(db,input)
        conflict((approvedManuscript(db,input)?.content_sha256 ?? null)===input.manuscriptHash,'STALE_MANUSCRIPT')
      }
      if (input.ad) asset(db,input,input.ad.assetId,'ad_screenshot')
      if (initial) conflict(JSON.stringify(initial)===JSON.stringify(projection(db,job,input)),'PROJECTION_CHANGED')
    }
    async function checkpoint() {
      await verify()
      local()
    }
    const ctx = { ...options,job,input,checkpoint,signal }
    async function authorize(scope) {
      await checkpoint()
      if (scope.tenantId!==tenantId || scope.videoId!==videoId || scope.projectionPolicy!==FULL)
        throw new Error('JOB_FORBIDDEN')
      const verifyScope = guard && scope.action==='dossier.sync' ? guard : assertAcl
      if (await verifyScope({ ...scope,actor })!==true) throw new Error('JOB_FORBIDDEN')
      await checkpoint()
      return true
    }
    try {
      await checkpoint()
      conflict(config?.capabilities?.ai && ai?.enabled && typeof readCharge==='function','AI_DISABLED')
      if (story) conflict(config.capabilities.feishu && client && schemas?.['03'] && (!normalizeSelection(input).snapshotIds.length || schemas['06'])
        && typeof assertAcl==='function' && options.workRoot,'FEISHU_DISABLED')
      if (linked) {
        const {card,ledgers} = projection(db,job,input)
        for(const targetId of ledgers.length ? ['03','06'] : ['03']){
          const target=resolveTableTarget(targetId,isolation)
          await authorizeTable(authorize,{tenantId,videoId,target,action:'bitable.sync',version:input.projectionVersion,projectionPolicy:FULL})
          await validateFields(client,target,schemas[targetId])
        }
        const target = {tenantId,...isolation ? validateIsolation(isolation) : directories[card.destination_id]}
        const binding = db.prepare('SELECT * FROM dossier_bindings_v2 WHERE tenant_id=? AND video_id=?')
          .get(tenantId,videoId)
        await authorize({tenantId,videoId,version:job.video_version,dossierKind:'canonical',target,binding,
          projectionPolicy:FULL,action:'dossier.sync'})
      }
      if (story) {
        stage = 'transcript'
        if (!activeTranscript(db,input)) {
          conflict(config.capabilities.asr && asr?.enabled && jobs.doubao_asr,'ASR_DISABLED')
          await asr.run(ctx)
        }
        await checkpoint()
        record(stage,transcriptFor(db,input).source)
        policyData(db,input)
      }
      if (jobs.ad_snapshot_extract) {
        stage = 'ad_snapshot_extract'
        await paidTask(ctx,stage)
        record(stage,'candidate')
      }
      if (!story) return
      stage = 'policy_risk_review'
      const review = await paidTask(ctx,stage)
      record(stage,review.blockedReason ?? 'advisory_only')
      if (!review.compliancePass) throw new Error(review.blockedReason)
      stage = 'video_story_analysis'
      const analysis = await paidTask(ctx,stage)
      record(stage,'validated')
      await checkpoint()
      initial = projection(db,job,input)
      let campaignReview = null
      if (jobs.campaign_review_v1) {
        stage = 'campaign_review_v1'
        campaignReview = await paidTask({ ...ctx,projection:initial },stage)
        record(stage,'validated')
        await checkpoint()
      }
      const {card,plans,ledgers,metrics,publishDate} = initial
      stage = 'dossier'
      const dossier = await makeDossier(ctx,analysis,review,initial,campaignReview)
      const target = { tenantId,...isolation ? validateIsolation(isolation) : directories[card.destination_id] }
      const shared = { db,client,approvedOrigins,assertAuthorized:authorize }
      const result = await syncVideoDossier({ ...shared,dossier,target,isolation,rasterizer,actor:{ ...actor,canViewFunds:true } })
      record(stage,result.status)
      conflict(result.status==='synced','DOSSIER_INCOMPLETE')
      await checkpoint()
      const dossierUrl = await client.documentUrl(result.documentId)
      const common = { videoId,version:input.projectionVersion,dossierUrl,ip:dossier.ip }
      async function sync(targetId,fields) {
        stage = 'table'+targetId
        await checkpoint()
        const response = await syncBitableRecord({ ...shared,tenantId,targetId,schema:schemas[targetId],
          isolation,source:{ ...common,...fields } })
        record(stage,response.status)
        conflict(response.status==='confirmed','TABLE_INCOMPLETE')
      }
      await sync('03',{ businessDate:publishDate ?? card.business_date,publishDate:publishDate ?? null,
        lineAccount:card.business_line+' · '+card.account_id,
        topic:card.topic_title,traffic:plans.length?'投流':'自然流',totalPlays:metrics.totalPlays,reviewStatus:dossier.syncStatus,
        tags:dossier.reuseTags,videoUrl:dossier.videoUrl,
        verdict:analysis.analysis.verdict?.text })
      for (const item of ledgers) {
        // Localized display values are schema-bound. Keep the immutable platform
        // code in the business key so relabeling cannot create a new ledger.
        const field=schemas['06'].find(f=>f.field_name==='投放平台')
        const candidates=field?.property?.options?.map(o=>o.name)??[]
        const short=platformName(item.platform)
        const full=item.platform==='wechat_channels'?'视频号（海豚智投）':item.platform==='douyin'?'抖音（巨量/千川）':null
        const platformLabel=full && candidates.includes(full) && !candidates.includes(short)?full:short
        await sync('06',{...item,platformLabel,line:card.business_line})
      }
      await checkpoint()
      return () => { local(); record('complete','synced') }
    } catch (error) {
      const reason = ['BANNED_WORDS_UNAVAILABLE','PACING_RULES_CHANGED','JOB_FORBIDDEN','SUBMIT_UNKNOWN',
        'ASR_PENDING','BUDGET_EXCEEDED','POLICY_RISK','RECONCILIATION_REQUIRED'].includes(error.message)
        ? error.message : 'STOPPED'
      record(stage,reason)
      throw new Error(reason)
    }
  }
}
