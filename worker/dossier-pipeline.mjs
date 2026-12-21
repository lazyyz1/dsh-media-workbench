import { actorOf,createCostLedger } from '../server/ai/cost-ledger.mjs'
import { approvedManuscript,rules } from '../server/ai/approvals.mjs'
import { activeTranscript,asset,currentCut,paidScope,readImage } from '../server/ai/evidence.mjs'
import { policyData,transcriptFor } from '../server/ai/tasks.mjs'
import { audit } from '../server/auth/session-service.mjs'
import { objectPolicy } from '../server/auth/object-policy.mjs'
import { directories,FULL,validateIsolation } from '../server/feishu/kb-targets.mjs'
import { syncDossierToFeishu as syncVideoDossier } from '../server/feishu/dossier-sync.mjs'
import { syncBitableRecord } from '../server/feishu/bitable-sync.mjs'
import { conflict,found,integer } from '../server/services/workflow.mjs'
import { framePng } from './ffmpeg-pipeline.mjs'
import { paidTask } from './paid-task.mjs'

function projection(db,job,input) {
  const { tenantId,videoId,snapshotId,salesSummaryId } = input
  const key = [tenantId,videoId,job.account_id]
  const card = found(db.prepare(`SELECT * FROM videos JOIN video_cards USING(tenant_id,video_id)
    WHERE tenant_id=? AND video_id=? AND account_id=? AND version=? AND archive_status='active'`)
    .get(...key,job.video_version))
  const p = snapshotId && found(db.prepare(`SELECT * FROM performance_snapshots WHERE tenant_id=? AND video_id=?
    AND account_id=? AND snapshot_id=? AND attribution_level='exact_video' AND staging_status='confirmed'
    AND window_kind='daily'`).get(...key,snapshotId))
  const rows = p ? db.prepare(`SELECT * FROM financial_metrics WHERE tenant_id=? AND video_id=?
    AND account_id=? AND snapshot_id=?`).all(...key,snapshotId) : []
  const f = rows[0]
  conflict(rows.length<=1 && (!f || f.staging_status==='confirmed' && f.direction==='debit' &&
    f.attribution_level==='exact_video'),'LEDGER_MISMATCH')
  const sales = salesSummaryId && found(db.prepare(`SELECT * FROM sales_quality_summaries JOIN short_links
    USING(tenant_id,video_id,short_link_id) WHERE tenant_id=? AND video_id=? AND account_id=? AND summary_id=?`)
    .get(...key,salesSummaryId))
  conflict(!sales || !p || sales.business_date===p.business_date,'SALES_WINDOW_MISMATCH')
  const singlePlan = p && !db.prepare(`SELECT 1 FROM performance_snapshots WHERE tenant_id=? AND video_id=?
    AND account_id=? AND business_date=? AND staging_status='confirmed' AND plan_id<>?`)
    .get(...key,p.business_date,p.plan_id)
  const published = db.prepare(`SELECT published_at FROM publish_tasks WHERE tenant_id=? AND video_id=? AND account_id=?
    AND status='published' AND source_asset_id=?`).get(...key,input.sourceAssetId)
  const publishDate = published && new Date(published.published_at+28800000).toISOString().slice(0,10)
  const metrics = { totalPlays:p ? p.total_plays : card.total_plays,paidPlays:p?.paid_plays,organicPlays:p?.organic_plays,
    clickPeople:p?.click_users,clickCount:p?.click_times,addPeople:p?.platform_add_users,addCount:p?.platform_add_times,
    cashFen:f?.cash_spend_fen,beansFen:f?.wechat_beans_fen,beansCount:f?.wechat_beans_qty,budgetFen:f?.budget_fen,
    idleSpendFen:f?.empty_spend_fen,spendFen:f?.cash_spend_fen!=null && f.wechat_beans_fen!=null
      ? integer(f.cash_spend_fen+f.wechat_beans_fen) : null }
  return { card,p,f,publishDate,metrics,netLeads:singlePlan ? sales?.net_new_leads : null,
    sales:{ total:sales?.net_new_leads,valid:sales?.valid_consults,won:sales?.closed_deals } }
}

async function makeDossier(ctx,analysis,review,projection) {
  const { db,input,checkpoint,storage,signal,workRoot,ffmpegBin } = ctx
  const { tenantId,videoId } = input
  const { card,p,metrics,sales,publishDate } = projection
  const { source } = currentCut(db,input)
  const verified = db.prepare(`SELECT status FROM media_audit_events WHERE tenant_id=? AND action='media.verified'
    AND json_valid(status) AND json_extract(status,'$.result.sourceAssetId')=?`).get(tenantId,source.asset_id)
  const times = verified && JSON.parse(verified.status).result.frames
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
  const acts = ideas.slice(0,5).map(h => {
    const index = input.frames.indexOf(h.evidence_id)
    return { visual:index<0 ? '文字稿线索' : '镜头 '+(index+1),startSec:frames[index]?.timeSec,
      purpose:'假设 · '+h.text,reuse:recommendations.find(r => r.evidence_id===h.evidence_id)?.action }
  })
  return { tenantId,videoId,version:card.version,businessDate:card.business_date,approvedTopic:card.topic_title,
    mode:p?'paid':'organic',ipAccount:card.account_id,lineProduct:card.business_line,planId:p?.plan_id,publishDate,
    metrics,sales,frames,manuscript,analysis:analysis.analysis,evidenceIds:analysis.evidenceIds,
    story:acts,reason:acts[0]?.purpose,advice:review.advice.map(a => a.suggestion),
    formula:{ highlight:analysis.analysis.verdict?.text,hook:acts[0]?.reuse,proof:acts[3]?.reuse,cta:acts[4]?.reuse },
    syncStatus:'复盘草稿 · 待人工复核',craft:{ durationSec:source.duration_ms/1000 },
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
    let stage = 'authorization'
    let initial
    function local() {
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
      if (scope.tenantId!==tenantId || scope.videoId!==videoId || scope.projectionPolicy!==FULL ||
        await assertAcl({ ...scope,actor })!==true) throw new Error('JOB_FORBIDDEN')
      await checkpoint()
      return true
    }
    try {
      await checkpoint()
      conflict(config?.capabilities?.ai && ai?.enabled && typeof readCharge==='function','AI_DISABLED')
      if (story) conflict(config.capabilities.feishu && client && schemas?.['03'] && (!input.snapshotId || schemas['06'])
        && typeof assertAcl==='function' && options.workRoot,'FEISHU_DISABLED')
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
      const { card,p,f,netLeads,metrics,publishDate } = initial
      stage = 'dossier'
      const dossier = await makeDossier(ctx,analysis,review,initial)
      const target = { tenantId,...isolation ? validateIsolation(isolation) : directories[card.destination_id] }
      const shared = { db,client,approvedOrigins,assertAuthorized:authorize }
      const result = await syncVideoDossier({ ...shared,dossier,target,isolation,rasterizer,actor:{ ...actor,canViewFunds:true } })
      record(stage,result.status)
      conflict(result.status==='synced','DOSSIER_INCOMPLETE')
      await checkpoint()
      const dossierUrl = await client.documentUrl(result.documentId)
      const common = { videoId,version:input.projectionVersion,dossierUrl }
      async function sync(targetId,fields) {
        stage = 'table'+targetId
        await checkpoint()
        const response = await syncBitableRecord({ ...shared,tenantId,targetId,schema:schemas[targetId],
          source:{ ...common,...fields } })
        record(stage,response.status)
        conflict(response.status==='confirmed','TABLE_INCOMPLETE')
      }
      await sync('03',{ businessDate:publishDate ?? card.business_date,publishDate:publishDate ?? null,
        lineAccount:card.business_line+' · '+card.account_id,
        topic:card.topic_title,traffic:p?'投流':'自然流',totalPlays:metrics.totalPlays,reviewStatus:dossier.syncStatus,
        verdict:analysis.analysis.verdict?.text })
      if (p) await sync('06',{ businessDate:p.business_date,accountId:p.account_id,platform:p.platform,planId:p.plan_id,
        ledgerScope:f?.ledger_scope ?? 'ad_plan',line:card.business_line,netLeads,...metrics })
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
