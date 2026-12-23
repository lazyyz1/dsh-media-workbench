import { randomUUID } from 'node:crypto'
import { sha256 } from '../../shared/contracts/office-identity-v1.mjs'
import { audit } from '../auth/session-service.mjs'
import { approvePipeline, rules } from '../ai/approvals.mjs'
import { activeTranscript, currentCut } from '../ai/evidence.mjs'
import { UNLIMITED_BUDGET_FEN, budgetMonth } from '../ai/cost-ledger.mjs'
import { estimateRunBills } from '../ai/pricing-policy.mjs'
import { archiveState, options as archiveOptions } from './archive-options.mjs'
import { normalizeSelection, resolveSelection } from './archive-scope.mjs'
import { approvedDispatch } from './dossier-dispatch.mjs'
import { check, conflict, receipt, shape, version, video } from './workflow.mjs'

// One-click business action: auto-select verified scope, compute conservative
// server-side pricing against project monthly budget, approve and dispatch sync
// inside one atomic SQLite transaction.
export function startReviewRun(ctx, { videoId }, body = {}) {
  shape(body, ['version'], ['snapshotIds', 'salesSummaryIds', 'organicReportIds', 'includeCampaignReview'])
  const { db, actor, tenant, person, now } = ctx
  const card = video(ctx, videoId, 'dossier.sync')
  version(body.version, card.version)
  const st = archiveState(ctx, videoId)
  const opt = archiveOptions(ctx, { videoId })
  conflict(!st.approved, 'APPROVAL_PENDING')
  conflict(opt.active, 'BANNED_WORDS_UNAVAILABLE')
  conflict(!opt.needsReview, 'RECONCILIATION_REQUIRED')
  conflict(!opt.stale, 'RULES_CHANGED')

  const cutRow = db.prepare(`SELECT cut_version_id FROM cut_versions WHERE tenant_id=? AND video_id=?
    AND stage='fine_cut' AND status='approved' ORDER BY cut_no DESC LIMIT 1`).get(tenant, videoId)
  conflict(!!cutRow, 'APPROVAL_REQUIRED')
  const cutVersionId = cutRow.cut_version_id
  const cutInfo = currentCut(db, { tenantId: tenant, videoId, cutVersionId })
  const transcript = activeTranscript(db, { tenantId: tenant, videoId, cutVersionId })

  const snapshotIds = body.snapshotIds ?? opt.reports
  const salesSummaryIds = body.salesSummaryIds ?? opt.sales.map(s => s.summaryId)
  const organicReportIds = body.organicReportIds ?? opt.natural.map(r => r.reportId)

  const hasBusinessData = snapshotIds.length > 0 || salesSummaryIds.length > 0 || organicReportIds.length > 0
  const wantCampaignReview = body.includeCampaignReview === undefined ? hasBusinessData : body.includeCampaignReview === true
  check(typeof wantCampaignReview === 'boolean')

  const selection = normalizeSelection({ snapshotIds, salesSummaryIds, organicReportIds })
  const scope = resolveSelection(ctx, card, selection)

  const reuseWorkerJobId = st.reuse && transcript ? st.reuse : null
  const reusedContent = !!reuseWorkerJobId
  const reuseCampaignWorkerJobId = wantCampaignReview
    ? st.findReusableCampaign(scope.scopeHash, cutVersionId, transcript)
    : null
  const reusedCampaign = !!reuseCampaignWorkerJobId
  const taskNames = []
  if (!reusedContent) {
    taskNames.push('video_story_analysis', 'policy_risk_review')
    if (!transcript) taskNames.push('doubao_asr')
  }
  if (wantCampaignReview && !reusedCampaign) taskNames.push('campaign_review_v1')

  const { bills, estimatedTotalFen, approvedLimitTotalFen } = estimateRunBills(taskNames, {
    transcriptChars: transcript?.content_text?.length ?? 0,
    durationMs: cutInfo.source.duration_ms ?? 0,
    planCount: snapshotIds.length,
  })

  const month = budgetMonth(now)
  const unlimited = process.env.MEDIA_AI_UNLIMITED_BUDGET === 'true'
  if (bills.length > 0) {
    if (unlimited && !opt.budget) {
      db.prepare(`INSERT OR IGNORE INTO project_budgets(tenant_id,project_id,budget_month,budget_fen,
        reserved_fen,settled_fen,version,updated_by_person_id,updated_at) VALUES(?,?,?,?,0,0,1,?,?)`)
        .run(tenant, card.project_id, month, UNLIMITED_BUDGET_FEN, person, now)
    } else if (!unlimited) {
      conflict(!!opt.budget, 'BUDGET_REQUIRED')
      const available = opt.budget.budgetFen - opt.budget.reservedFen - opt.budget.settledFen
      conflict(approvedLimitTotalFen <= available, 'BUDGET_EXCEEDED')
    }
  }

  const approvalKey = ctx.key + ':approve'
  const approval = approvePipeline(
    { ...ctx, key: approvalKey },
    { videoId, cutVersionId },
    {
      videoVersion: card.version,
      cutVersion: cutInfo.cut.version,
      budgetMonth: month,
      tasks: bills,
      ...reuseWorkerJobId && { reuseWorkerJobId },
      ...reuseCampaignWorkerJobId && { reuseCampaignWorkerJobId },
      snapshotIds,
      salesSummaryIds,
      organicReportIds,
    },
  )

  const jobId = randomUUID()
  const rawPayload = JSON.stringify({ version: card.version, reviewRun: true })
  const status = approvedDispatch(db, actor, card, jobId, now)
  db.prepare(`INSERT INTO outbox_jobs(tenant_id,person_id,employment_epoch,grant_version,authz_version,
    job_id,video_id,video_version,action,idempotency_key,payload_sha256,status,created_at)
    VALUES(?,?,?,?,?,?,?,?,'dossier.sync',?,?,?,?)`)
    .run(tenant, person, actor.employmentEpoch, actor.grantVersion, actor.authzVersion,
      jobId, videoId, card.version, ctx.key + ':outbox', sha256(rawPayload), status, now)
  audit(db, actor, 'dossier.sync', jobId, status, now)

  return receipt(jobId, {
    jobId,
    workerJobId: approval.result.workerJobId,
    status,
    reusedContent,
    reusedCampaign,
    runsCampaignReview: wantCampaignReview,
    estimatedTotalFen,
    approvedLimitTotalFen,
    counts: { ads: snapshotIds.length, natural: organicReportIds.length, sales: salesSummaryIds.length },
  })
}
