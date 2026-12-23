import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { promisify } from 'node:util'
import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { sha256 } from '../shared/contracts/office-identity-v1.mjs'
import { CAMPAIGN_REVIEW_SCHEMA, buildFourDimEvidencePack, validateCampaignReviewOutput } from '../shared/contracts/review-evidence-v1.mjs'
import { summarize } from '../server/services/archive-scope.mjs'
import { buildDossierV2Plan } from '../server/feishu/dossier-renderer.mjs'
import { assessSchedule } from '../worker/scheduler.mjs'
import { claimNextJob, runOnce } from '../worker/consumer.mjs'
import { createMediaProcessingHandler } from '../worker/ffmpeg-pipeline.mjs'
import { createMediaWorker } from '../worker/index.mjs'
import { refreshRules } from '../server/feishu/kb-rules-reader.mjs'
import { tables } from '../server/feishu/kb-targets.mjs'
import { mediaFixture, videoId, videos, sessions } from './support/media.mjs'
import { isolation, mockClient, rasterizer } from './support/feishu.mjs'

const day = '2026-12-21'
const windowStart = Date.parse(day + 'T00:00:00+08:00')
const windowEnd = windowStart + 86400000

async function setupPublishedVideo(t, extra = {}) {
  const env = await mediaFixture(t, extra)
  const { db, root, storage, worker, request, cut } = env
  db.exec(`UPDATE media_role_grants SET role='boss' WHERE person_id='review';
    UPDATE media_account_grants SET can_view_funds=1 WHERE person_id='review';
    INSERT OR IGNORE INTO media_platform_accounts VALUES('test-a','wechat_channels','wx-acc');
    INSERT OR IGNORE INTO media_account_grants VALUES('test-a','review',1,1,1,'project','line','wx-acc',1,NULL,NULL);`)
  const clipPath = join(root, 'sample-4d.mp4')
  await promisify(execFile)('ffmpeg', [
    '-v', 'error', '-nostdin', '-n',
    '-f', 'lavfi', '-i', 'testsrc2=size=180x320:rate=24:duration=2',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2',
    '-c:a', 'aac', '-threads', '2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', clipPath,
  ], { timeout: 30000, windowsHide: true })
  const { sessionId } = await env.enqueue(await readFile(clipPath))
  const handler = createMediaProcessingHandler({ db, storage, workRoot: root, dossierFrames: true })
  assert.equal(await runOnce({ ...worker, handlers: { 'media.process': handler } }), 'succeeded')
  const { sourceAssetId, proxyAssetId } = await request(sessions + '/' + sessionId)
  const finalized = await request(videos + '/cuts', {
    stage: 'fine_cut', cutVersionId: cut.cutVersionId, version: 1,
    sourceAssetId, proxyAssetId, designatedReviewerId: 'review',
  })
  const srt = await request(videos + '/cuts/' + cut.cutVersionId + '/transcript', {
    format: 'srt', version: finalized.version,
    content: '1\n00:00:00,000 --> 00:00:01,900\n这是四维联合复盘测试口播',
  })
  const { approvalId } = await request(videos + '/cuts/' + cut.cutVersionId + '/approve', { version: srt.version }, 200, 'review')
  const { taskId } = await request(videos + '/publish-tasks', { platform: 'wechat_channels', accountId: 'wx-acc', approvalId }, 200, 'review')
  const claimed = await request('/publish-tasks/' + taskId + '/claim', { version: 1 }, 200, 'review')
  const rec = await request('/publish-tasks/' + taskId + '/receipt', {
    version: claimed.version, actualPublisherId: 'review', platformPostId: 'POST-A',
    publishedAt: Date.parse(day + 'T08:00:00+08:00'), reason: '首次发布',
  }, 200, 'review')
  return { ...env, cutVersionId: cut.cutVersionId, cutVersion: srt.version, taskId, receiptVersion: rec.version }
}

test('N1: 发布回执改号自动作废旧投流候选，禁止错片入账', async t => {
  const { request, taskId, receiptVersion } = await setupPublishedVideo(t)
  const report = {
    source: 'ieh5:short-video:contacts:v1', basis: '同步时间', scope: '全部投放号',
    day, capturedAt: day + 'T23:55:00+08:00', report: '视频计划',
    summary: '累计消耗金额 ￥12.50 消耗现金金额 ￥10.00 消耗微信豆金额 ￥2.50 浏览数 200 组件点击次数 11 组件点击人数 10 成功添加通讯录人数 2 成功添加通讯录成本 ￥6.25',
    headers: ['被投号ID', '计划ID', '平台作品ID', '素材ID', '消耗金额', '消耗现金金额', '消耗微信豆金额', '微信豆数量', '浏览数', '组件点击次数', '组件点击人数', '成功添加通讯录人数', '成功添加通讯录次数'],
    rows: [['wx-acc', '199987654321098765', 'POST-A', 'CR-1', '12.50', '10.00', '2.50', '25', '200', '11', '10', '2', '2']],
    totalRows: 1,
  }
  const preview = await request('/imports/haitun/preview', { projectId: 'project', businessLine: 'line', accountId: 'wx-acc', report }, 200, 'review')
  assert.equal(preview.rows[0].status, 'matched')
  const staged = await request('/imports/haitun/confirm', {
    projectId: 'project', businessLine: 'line', accountId: 'wx-acc', report,
    previewId: preview.previewId, fingerprint: preview.fingerprint,
    selections: [{ index: 0, videoId }],
  }, 200, 'review')
  const snapId = staged.snapshots[0].snapshotId

  // Correct publish receipt from POST-A to POST-B
  await request('/publish-tasks/' + taskId + '/receipt', {
    version: receiptVersion, actualPublisherId: 'review', platformPostId: 'POST-B',
    publishedAt: Date.parse(day + 'T08:00:00+08:00'), reason: '更正平台作品号',
  }, 200, 'review')

  // Old candidate must already be invalidated and cannot confirm!
  const confirmAttempt = await request('/imports/ad-candidates/' + snapId + '/confirm', {}, 409, 'review')
  assert.equal(confirmAttempt.error, 'ALREADY_DECIDED')
})

test('N2: 同计划同日不同素材不能双双确认制造重复 06 账目键', async t => {
  const { request } = await setupPublishedVideo(t)
  const makeRow = creativeId => ({
    videoId, platform: 'wechat_channels', accountId: 'wx-acc', planId: 'PLAN-N2', creativeId,
    businessDate: day, attributionLevel: 'exact_video', windowKind: 'daily', windowStart, windowEnd,
    totalPlays: 500, paidPlays: 400, organicPlays: 100, clickUsers: 10, clickTimes: 12,
    platformAddUsers: 2, platformAddTimes: 2, cashSpendFen: 1000, wechatBeansFen: 0, wechatBeansQty: 0, emptySpendFen: 100,
  })
  const { snapshots } = await request('/imports/ad-candidates', {
    sourceKind: 'haitun_excel', rows: [makeRow('CR-A'), makeRow('CR-B')],
  }, 200, 'review')
  await request('/imports/ad-candidates/' + snapshots[0].snapshotId + '/confirm', {}, 200, 'review')
  const second = await request('/imports/ad-candidates/' + snapshots[1].snapshotId + '/confirm', {}, 409, 'review')
  assert.equal(second.error, 'SNAPSHOT_CONFLICT')
})

test('N3: 敏感财务 GET 接口在媒体服务内部强制实时权威复验', async t => {
  const { request, control } = await setupPublishedVideo(t)
  control.status = 'UNAVAILABLE'
  const before = control.checks
  assert.equal((await request('/imports/ad-candidates', undefined, 503, 'review')).error, 'SERVICE_UNAVAILABLE')
  assert.equal((await request(videos + '/performance', undefined, 503, 'review')).error, 'SERVICE_UNAVAILABLE')
  assert.equal((await request(videos + '/detail', undefined, 503, 'review')).error, 'SERVICE_UNAVAILABLE')
  assert.ok(control.checks >= before + 3)
  // Non-financial editor reading detail is unaffected by financial authority gate
  control.status = 'VALID'
})

test('N6 & N13: 自然流主指标与投流共存不丢失；保护窗与磁盘不足记录明确等待原因且不耗尽重试', async t => {
  const { db, root } = await mediaFixture(t)
  // N6
  const plans = [{
    platform: 'wechat_channels', account_id: 'wx-acc', plan_id: 'P1', business_date: day,
    ledger_scope: 'ad_plan', total_plays: 1000, paid_plays: 800, organic_plays: null,
    click_users: 20, click_times: 25, platform_add_users: 4, platform_add_times: 4,
    cash_spend_fen: 2000, wechat_beans_fen: 500, wechat_beans_qty: 50, budget_fen: 5000, empty_spend_fen: 300,
  }]
  const natural = [{ reportId: 'nat-1', businessDate: day, platform: 'wechat_channels', organicPlays: 132, play3sCount: 85, playCompleteCount: 22 }]
  const summary = summarize(plans, [], natural)
  assert.equal(summary.metrics.organicPlays, 132)
  assert.equal(summary.metrics.retentionPct, 64.4)
  assert.equal(summary.metrics.completionPct, 16.7)
  const doc = buildDossierV2Plan({
    videoId, mode: 'paid', status: '待复盘', metrics: summary.metrics, sales: {},
    frames: [null, null, null, null], story: [], actions: [{ role: 'ops', action: '检查开场' }],
  }, { projectionPolicy: 'company_internal_full_v1' })
  assert.ok(JSON.stringify(doc.descendants).includes('自然流播放（单列）'))
  assert.ok(JSON.stringify(doc.descendants).includes('132'))

  // N13
  const nightWindow = Date.parse('2026-12-21T21:30:00+08:00')
  const checkWin = db.transaction(() => assessSchedule(db, 'media.process', { sizeBytes: 1024 * 1024 }, nightWindow, { workRoot: root, actualFreeBytes: 20 * 1024 ** 3 }))
  assert.equal(checkWin.ok, false)
  assert.equal(checkWin.reason, 'PROTECTION_WINDOW')

  const input = JSON.stringify({ sizeBytes: 1024 * 1024, cutVersionId: 'c1', rawVersion: 1 })
  db.prepare(`INSERT INTO worker_jobs(tenant_id,worker_job_id,video_id,video_version,person_id,employment_epoch,grant_version,authz_version,idempotency_key,action,project_id,business_line,account_id,input_snapshot_json,input_sha256,status,disk_reserved_bytes,attempt_count,max_attempts,created_at,updated_at)
    VALUES('test-a','job-wait',?,1,'edit',1,1,1,'key-wait','media.process','project','line','account',?,?,'pending',0,0,3,1,1)`)
    .run(videoId, input, sha256(input))
  const claimed = claimNextJob(db, { handlers: { 'media.process': () => {} }, workRoot: root, now: nightWindow, actualFreeBytes: 20 * 1024 ** 3 })
  assert.equal(claimed, null)
  const row = db.prepare("SELECT status,attempt_count,last_error_code FROM worker_jobs WHERE worker_job_id='job-wait'").get()
  assert.equal(row.status, 'pending')
  assert.equal(row.attempt_count, 0)
  assert.equal(row.last_error_code, 'WAIT_PROTECTION_WINDOW')
})

test('Phase 4: 一键 review-runs + 四维证据送入 DeepSeek campaign_review_v1 + 重投改判自动重算', async t => {
  const captured = []
  const schemas = {
    '03': tables['03'].fields.map((field_name, i) => ({ field_name, type: [1,5,1,1,1,1,1,2,1,15,15,15,1,1,1][i] ?? 1 })),
    '06': tables['06'].fields.map((field_name, i) => ({ field_name, type: [1,5,1,1,1,1,1,2,2,2,2,2,2,2,15,1][i] ?? 1 })),
  }
  const bitableRows = { '03': [], '06': [] }
  const fakeClient = Object.assign(mockClient(), {
    async listFields(t) { return structuredClone(schemas[t.targetId]) },
    async listRecords(t) { return structuredClone(bitableRows[t.targetId]) },
    async createRecord(t, fields) { const r = { record_id: 'rec-' + t.targetId + '-' + bitableRows[t.targetId].length, fields }; bitableRows[t.targetId].push(r); return r },
    async updateRecord(t, id, fields) { const r = bitableRows[t.targetId].find(x => x.record_id === id); Object.assign(r.fields, fields); return r },
  })
  let activeWorker
  const env = await setupPublishedVideo(t, { dossierAvailable: () => activeWorker?.dossierAvailable() === true })
  const { db, root, storage, request, config } = env
  const ai = {
    enabled: true, model: 'deepseek-flash',
    async complete({ instruction, data, images }) {
      captured.push({ instruction, data, imageCount: images.length })
      if (data.schema === 'xsj.review-evidence.v1') {
        const planId = data.adAndSales.plans[0].evidence_id
        const relaunchId = data.relaunches[0].evidence_id
        return {
          model: 'deepseek-flash', providerResponseId: 'resp-' + captured.length, usage: {},
          output: {
            schema: CAMPAIGN_REVIEW_SCHEMA,
            verdict: { text: '晚间重投后点转加稳定，建议继续放大晚间时段测试', evidence_id: relaunchId },
            diagnosis: [
              { dimension: 'ads', finding: '原计划与新计划单添加成本持平，空耗处于可控范围', evidence_id: planId },
              { dimension: 'relaunch', finding: '已核对换时段留痕，需拉长相同窗口天数复查', evidence_id: relaunchId },
            ],
            relaunchAssessment: {
              summary: '全天改晚间 19-22 点后添加成本未恶化，具备继续验证价值',
              comparabilityCaveats: ['两条计划统计日期重叠，需拉齐独立观察窗口'],
              nextExperiment: '保持素材与出价不变，连续观察晚间时段 3 天',
              evidence_id: relaunchId,
            },
            recommendations: [
              { role: 'media_buyer', action: '保留晚间计划继续观察 48 小时', verifyMetric: '每位添加成本', evidence_id: relaunchId },
              { role: 'editor', action: '下一条前 3 秒强化痛点大字', verifyMetric: '3 秒留存率', evidence_id: data.content.frames[0].evidence_id },
            ],
          },
        }
      }
      if (data.banned) return { model: 'deepseek-flash', providerResponseId: 'resp-' + captured.length, usage: {}, output: { risks: [], advice: [] } }
      return {
        model: 'deepseek-flash', providerResponseId: 'resp-' + captured.length, usage: {},
        output: {
          schema: 'xsj.video-analysis.v2',
          verdict: { text: '开场直给问题，节奏清晰', evidence_id: data.evidence_id },
          hypotheses: [{ text: '镜头 1 字幕清晰，利于停顿阅读', evidence_id: data.frameEvidence[0].evidence_id }],
          recommendations: [{ role: 'editor', action: '压缩开头气口半秒', evidence_id: data.frameEvidence[0].evidence_id }],
        },
      }
    },
  }
  config.capabilities = { storage: false, asr: false, ai: true, feishu: true }
  const authorityClient = { checkAuthorization: () => ({ status: 'VALID' }) }
  activeWorker = createMediaWorker(config, {
    ...env.worker, clock: () => Date.now(), db, authorityClient, consumerEnabled: true, pollMs: 50,
    dossier: {
      ai, client: fakeClient, storage, workRoot: root, schemas, isolation,
      approvedOrigins: ['https://example.invalid'],
      assertAcl: async () => true,
      rasterizer,
      readCharge: async ({ requestId }) => ({ requestId, confirmed: true, outcome: 'SUCCEEDED', settledFen: 3 }),
    },
  })
  // Activate banned & pacing rules
  const bannedSchema = tables.banned_words.fields.map(field_name => ({ field_name, type: 1 }))
  const bannedFields = Object.fromEntries(tables.banned_words.fields.map((f, i) => [f, i === 0 ? '禁止绝对化' : f === '生效状态' ? '启用' : '人工核对']))
  await refreshRules({
    db, tenantId: 'test-a', ruleKind: 'banned_words', schema: bannedSchema, ttlMs: 600000,
    review: () => true, assertAuthorized: () => true,
    client: { listFields: () => bannedSchema, listRecords: () => [{ record_id: 'r1', fields: bannedFields }] },
  })
  const pacingSchema = tables.pacing_rules.fields.map(field_name => ({ field_name, type: 1 }))
  const pacingFields = Object.fromEntries(tables.pacing_rules.fields.map(f => [f, f === '生效状态' ? '启用' : '规则']))
  await refreshRules({
    db, tenantId: 'test-a', ruleKind: 'pacing_rules', schema: pacingSchema, ttlMs: 600000,
    review: () => true, assertAuthorized: () => true,
    client: { listFields: () => pacingSchema, listRecords: () => [{ record_id: 'p1', fields: pacingFields }] },
  })
  const month = new Date(Date.now() + 28800000).toISOString().slice(0, 7)
  await request('/projects/project/ai-budget', { businessLine: 'line', accountId: 'account', budgetMonth: month, budgetFen: 500, version: 0 }, 200, 'review')

  // Seed 2 ad plans + relaunch + natural + sales
  const adRow = (planId, dayStr, spend) => {
    const ws = Date.parse(dayStr + 'T00:00:00+08:00')
    return {
      videoId, platform: 'wechat_channels', accountId: 'wx-acc', planId, businessDate: dayStr,
      attributionLevel: 'exact_video', windowKind: 'daily', windowStart: ws, windowEnd: ws + 86400000,
      totalPlays: 800, paidPlays: 600, organicPlays: null, clickUsers: 12, clickTimes: 15,
      platformAddUsers: 2, platformAddTimes: 2, cashSpendFen: spend, wechatBeansFen: 250, wechatBeansQty: 25, emptySpendFen: 150,
    }
  }
  const { snapshots } = await request('/imports/ad-candidates', {
    sourceKind: 'haitun_excel', rows: [adRow('PLAN-OLD', day, 1000), adRow('PLAN-NEW', '2026-12-22', 1000)],
  }, 200, 'review')
  for (const s of snapshots) await request('/imports/ad-candidates/' + s.snapshotId + '/confirm', {}, 200, 'review')
  const nat = await request(videos + '/organic-reports', {
    platform: 'wechat_channels', accountId: 'wx-acc', businessDate: day, sourceRef: 'auto-nat-1',
    organicPlays: 132, play3sCount: 85, playCompleteCount: 22,
  }, 200, 'review')
  await request(videos + '/organic-reports/' + nat.reportId + '/confirm', {}, 200, 'review')
  const { shortLinkId } = await request(videos + '/short-links', { platform: 'wechat_channels', accountId: 'wx-acc', trackingCode: 'TRACK-4D' }, 200, 'review')
  await request('/sales-quality', { shortLinkId, businessDate: day, platformAdds: 2, netNewLeads: 3, validConsults: 2, closedDeals: 1, sourceRefHash: sha256('s1') }, 200, 'review')

  // Save relaunch plan OLD -> NEW with verdict observe
  const orig = await request('/workbench/original/' + videoId, undefined, 200, 'review')
  const rev0 = orig.db.cards[0].workbench.relaunches.revision
  const rel = await request(videos + '/relaunches', {
    action: 'prepare', revision: rev0, sourceId: snapshots[0].snapshotId, targetId: snapshots[1].snapshotId,
    reason: 'waste', change: 'window', note: '全天投放改为晚间 19 点到 22 点', goal: 'cost',
  }, 200, 'review')
  const rev1 = (await request('/workbench/original/' + videoId, undefined, 200, 'review')).db.cards[0].workbench.relaunches.revision
  await request(videos + '/relaunches', { action: 'assess', revision: rev1, id: rel.id, verdict: 'observe' }, 200, 'review')

  // Run 1: ONE-CLICK POST /videos/:id/review-runs
  activeWorker.start()
  t.after(() => activeWorker.stop())
  const detail1 = await request('/workbench/videos/' + videoId + '/detail', undefined, 200, 'review')
  const run1 = await request(videos + '/review-runs', { version: detail1.version }, 200, 'review')
  assert.equal(run1.runsCampaignReview, true)
  assert.equal(run1.reusedContent, false)
  for (let i = 0; i < 100; i++) {
    const st = db.prepare('SELECT status FROM outbox_jobs WHERE job_id=?').get(run1.jobId)?.status
    if (st === 'succeeded') break
    if (st === 'dead_letter') assert.fail(JSON.stringify({ wj: db.prepare('SELECT status,last_error_code FROM worker_jobs').all(), ev: db.prepare("SELECT action,status FROM media_audit_events WHERE action LIKE 'pipeline.%' OR action LIKE 'ai.%' OR action LIKE 'worker.%' ORDER BY rowid DESC LIMIT 12").all(), captured: captured.length }))
    await new Promise(r => setTimeout(r, 50))
  }
  assert.equal(db.prepare('SELECT status FROM outbox_jobs WHERE job_id=?').get(run1.jobId)?.status, 'succeeded',
    JSON.stringify({ wj: db.prepare('SELECT status,last_error_code FROM worker_jobs').all(), ev: db.prepare("SELECT action,status FROM media_audit_events WHERE action LIKE 'pipeline.%' OR action LIKE 'ai.%' ORDER BY rowid DESC LIMIT 10").all(), captured: captured.length }))
  // Verify 3 AI calls: policy, story, AND campaign_review_v1 with ALL 4 dimensions + 4 keyframes!
  assert.equal(captured.length, 3)
  const fourDimCall = captured.find(c => c.data.schema === 'xsj.review-evidence.v1')
  assert.ok(fourDimCall)
  assert.equal(fourDimCall.imageCount, 4)
  assert.equal(fourDimCall.data.adAndSales.planCount, 2)
  assert.equal(fourDimCall.data.videoMetrics.organicPlays, 132)
  assert.equal(fourDimCall.data.videoMetrics.retentionPct, 64.4)
  assert.equal(fourDimCall.data.videoMetrics.completionPct, 16.7)
  assert.equal(fourDimCall.data.adAndSales.salesSummary.netNewLeads, 3)
  assert.equal(fourDimCall.data.relaunches.length, 1)
  assert.ok(fourDimCall.data.relaunches[0].summary.includes('晚间'))

  // Run 2: Change relaunch verdict observe -> next, trigger one-click review-runs again
  // Content tasks MUST be reused (0 new calls), campaign_review_v1 MUST re-run fresh (total calls = 4)!
  const rev2 = (await request('/workbench/original/' + videoId, undefined, 200, 'review')).db.cards[0].workbench.relaunches.revision
  await request(videos + '/relaunches', { action: 'assess', revision: rev2, id: rel.id, verdict: 'next' }, 200, 'review')
  const detail2 = await request('/workbench/videos/' + videoId + '/detail', undefined, 200, 'review')
  const run2 = await request(videos + '/review-runs', { version: detail2.version }, 200, 'review')
  assert.equal(run2.reusedContent, true)
  assert.equal(run2.runsCampaignReview, true)
  for (let i = 0; i < 100; i++) {
    const st = db.prepare('SELECT status FROM outbox_jobs WHERE job_id=?').get(run2.jobId)?.status
    if (st === 'succeeded') break
    if (st === 'dead_letter') assert.fail(JSON.stringify({ wj: db.prepare('SELECT status,last_error_code FROM worker_jobs').all(), ev: db.prepare("SELECT action,status FROM media_audit_events WHERE action LIKE 'pipeline.%' OR action LIKE 'ai.%' OR action LIKE 'worker.%' ORDER BY rowid DESC LIMIT 12").all(), captured: captured.length }))
    await new Promise(r => setTimeout(r, 50))
  }
  assert.equal(db.prepare('SELECT status FROM outbox_jobs WHERE job_id=?').get(run2.jobId)?.status, 'succeeded')
  assert.equal(captured.length, 4)
  assert.equal(fakeClient.nodes.length, 1)
  const docText = JSON.stringify([...fakeClient.blocks.values()])
  assert.ok(docText.includes('AI 重投评估'))
  assert.ok(docText.includes('保留新方案'))
  assert.ok(docText.includes('自然流播放（单列）'))

  // P0-3: Run 3 with IDENTICAL evidence and brand-new idempotency key MUST reuse BOTH content AND campaign_review_v1 (0 new AI calls, 0 extra billing!)
  const settledBefore = db.prepare('SELECT settled_fen FROM project_budgets').get().settled_fen
  const detail3 = await request('/workbench/videos/' + videoId + '/detail', undefined, 200, 'review')
  const run3 = await request(videos + '/review-runs', { version: detail3.version }, 200, 'review')
  assert.equal(run3.reusedContent, true)
  assert.equal(run3.reusedCampaign, true)
  assert.equal(run3.estimatedTotalFen, 0)
  for (let i = 0; i < 100; i++) {
    const st = db.prepare('SELECT status FROM outbox_jobs WHERE job_id=?').get(run3.jobId)?.status
    if (st === 'succeeded') break
    if (st === 'dead_letter') assert.fail('run3 dead_letter')
    await new Promise(r => setTimeout(r, 50))
  }
  assert.equal(db.prepare('SELECT status FROM outbox_jobs WHERE job_id=?').get(run3.jobId)?.status, 'succeeded')
  assert.equal(captured.length, 4)
  assert.equal(db.prepare('SELECT settled_fen FROM project_budgets').get().settled_fen, settledBefore)
})

test('P0-1 / P0-2 / P1-A: 员工脱敏零泄露、嵌套违规字段全拒绝、跨账号计划证据不冲突', () => {
  // P1-A: distinct cross-account plan evidence IDs
  const pack = buildFourDimEvidencePack({
    videoId, cutVersionId: 'c1',
    frames: [{ id: 'f1', timeSec: 0 }],
    plans: [
      { platform: 'wechat_channels', account_id: 'acc-1', plan_id: 'SAME-PLAN', business_date: day, cash_spend_fen: 1000, wechat_beans_fen: 0 },
      { platform: 'wechat_channels', account_id: 'acc-2', plan_id: 'SAME-PLAN', business_date: day, cash_spend_fen: 2000, wechat_beans_fen: 0 },
    ],
    relaunchNotes: ['改晚间时段'],
  })
  assert.notEqual(pack.data.adAndSales.plans[0].evidence_id, pack.data.adAndSales.plans[1].evidence_id)
  const planEv = pack.data.adAndSales.plans[0].evidence_id
  const relEv = pack.data.relaunches[0].evidence_id
  const baseValid = {
    schema: CAMPAIGN_REVIEW_SCHEMA,
    verdict: { text: '投放支出 7400 分，建议观察', evidence_id: planEv },
    diagnosis: [{ dimension: 'ads', finding: '回款 8800 分，点转加正常', evidence_id: planEv }],
    relaunchAssessment: { summary: '晚间重投稳定', comparabilityCaveats: ['口径一致'], nextExperiment: '继续观察两天', evidence_id: relEv },
    recommendations: [{ role: 'media_buyer', action: '继续观察', verifyMetric: '每位添加成本', evidence_id: planEv }],
  }
  assert.ok(validateCampaignReviewOutput(structuredClone(baseValid), pack.evidenceIds))

  // P0-2: nested unexpected keys (including verified_facts) rejected at every level
  const bad1 = structuredClone(baseValid); bad1.verdict.verified_facts = ['x']
  const bad2 = structuredClone(baseValid); bad2.diagnosis[0].verified_facts = ['x']
  const bad3 = structuredClone(baseValid); bad3.recommendations[0].verified_facts = ['x']
  const bad4 = structuredClone(baseValid); bad4.relaunchAssessment.extraKey = 'x'
  for (const bad of [bad1, bad2, bad3, bad4]) {
    assert.throws(() => validateCampaignReviewOutput(bad, pack.evidenceIds), /INVALID_CAMPAIGN_REVIEW/)
  }

  // P0-1: employee_safe_v1 renders ZERO financial findings, ZERO campaign evidence IDs, ZERO money text
  const safeDoc = buildDossierV2Plan({
    videoId, mode: 'paid', status: '待复盘',
    metrics: { totalPlays: 1000, paidPlays: 800, organicPlays: 200, naturalOrganicPlays: 132, retentionPct: 64.4, completionPct: 16.7, spendFen: 7400 },
    sales: { total: 5, valid: 3, won: 1 },
    frames: [null, null, null, null],
    story: [{ visual: '镜头 1', startSec: 1, purpose: '开场明确痛点', reuse: '保持前 3 秒大字' }],
    reason: '开场明确痛点',
    formula: { highlight: '画面清晰节奏紧凑', hook: '前 3 秒直给问题' },
    analysis: {
      schema: 'xsj.video-analysis.v2',
      verdict: { text: '画面清晰节奏紧凑', evidence_id: 'f1' },
      hypotheses: [{ text: '镜头 1 字幕清楚', evidence_id: 'f1' }],
      recommendations: [{ role: 'editor', action: '保持前 3 秒大字', evidence_id: 'f1' }],
    },
    campaignReview: baseValid,
    evidenceIds: ['f1'],
    campaignEvidenceIds: [planEv, relEv],
  }, { projectionPolicy: 'employee_safe_v1' })
  const safeTexts = safeDoc.descendants
    .flatMap(b => Object.values(b).flatMap(v => v?.elements?.map(e => e.text_run?.content ?? '') ?? []))
    .join('\n')
  for (const leaked of ['7400', '8800', '¥74', '投放支出', '回款', planEv, relEv, 'AI 重投评估', '晚间重投稳定']) {
    assert.equal(safeTexts.includes(leaked), false, 'employee_safe_v1 must not leak: ' + leaked)
  }
  assert.ok(safeTexts.includes('画面清晰节奏紧凑'))
})

test('N1b: 海豚精准回执匹配支持一键 autoConfirm 直接入账', async t => {
  const { request } = await setupPublishedVideo(t)
  const report = {
    source: 'ieh5:short-video:contacts:v1', basis: '同步时间', scope: '全部投放号',
    day, capturedAt: day + 'T23:55:00+08:00', report: '视频计划',
    summary: '累计消耗金额 ￥12.50 消耗现金金额 ￥10.00 消耗微信豆金额 ￥2.50 浏览数 200 组件点击次数 11 组件点击人数 10 成功添加通讯录人数 2 成功添加通讯录成本 ￥6.25',
    headers: ['被投号ID', '计划ID', '平台作品ID', '素材ID', '消耗金额', '消耗现金金额', '消耗微信豆金额', '微信豆数量', '浏览数', '组件点击次数', '组件点击人数', '成功添加通讯录人数', '成功添加通讯录次数'],
    rows: [['wx-acc', '199987654321098766', 'POST-A', 'CR-AUTO', '12.50', '10.00', '2.50', '25', '200', '11', '10', '2', '2']],
    totalRows: 1,
  }
  const preview = await request('/imports/haitun/preview', { projectId: 'project', businessLine: 'line', accountId: 'wx-acc', report }, 200, 'review')
  assert.equal(preview.rows[0].status, 'matched')
  const res = await request('/imports/haitun/confirm', {
    projectId: 'project', businessLine: 'line', accountId: 'wx-acc', report,
    previewId: preview.previewId, fingerprint: preview.fingerprint,
    selections: [{ index: 0, videoId }], autoConfirm: true,
  }, 200, 'review')
  assert.equal(res.autoConfirmed, 1)
  assert.equal(res.needsReview, 0)
  assert.equal(res.snapshots[0].stagingStatus, 'confirmed')
})

test('Stage 2-4A: 服务端素材同步、域权限管理、动态止血、7字段心跳与三层飞书表隔离', async t => {
  const { request, db } = await setupPublishedVideo(t)
  const { writeFileSync, mkdtempSync, rmSync } = await import('node:fs')
  const { join } = await import('node:path')
  const { tmpdir } = await import('node:os')
  const { readRuntimeControl, clearRuntimeControlCache, CONTROL_FLAGS } = await import('../server/runtime/runtime-control.mjs')
  const { writeWorkerHeartbeat, readWorkerHeartbeat } = await import('../server/runtime/worker-heartbeat.mjs')
  const { resolveTableTarget, APPROVED_TEST_ARCHIVE_NODE } = await import('../server/feishu/kb-targets.mjs')
  const { syncBitableRecord } = await import('../server/feishu/bitable-sync.mjs')
  const { createCostLedger, UNLIMITED_BUDGET_FEN } = await import('../server/ai/cost-ledger.mjs')

  assert.equal(APPROVED_TEST_ARCHIVE_NODE, 'NFufwaN3RiBDfEkj7hpcdZm5nsc')
  assert.equal(UNLIMITED_BUDGET_FEN, 9007199254740991)

  // 1. Server-side Haitun materials read / observe / decision (exact ieh5:materials:v1 contract)
  const planA = '199987654321098766_1'
  const planB = '199987654321098766_2'
  const ws = Date.parse(day + 'T00:00:00+08:00')
  const adImport = await request('/imports/ad-candidates', {
    sourceKind: 'haitun_excel',
    rows: [
      { videoId, platform: 'wechat_channels', accountId: 'wx-acc', planId: planA, businessDate: day, attributionLevel: 'exact_video', windowKind: 'daily', windowStart: ws, windowEnd: ws + 86400000, totalPlays: 200, paidPlays: 150, organicPlays: null, clickUsers: 10, clickTimes: 11, platformAddUsers: 2, platformAddTimes: 2, cashSpendFen: 1000, wechatBeansFen: 0, wechatBeansQty: 0, emptySpendFen: 100 },
      { videoId, platform: 'wechat_channels', accountId: 'wx-acc', planId: planB, businessDate: day, attributionLevel: 'exact_video', windowKind: 'daily', windowStart: ws, windowEnd: ws + 86400000, totalPlays: 300, paidPlays: 220, organicPlays: null, clickUsers: 14, clickTimes: 16, platformAddUsers: 3, platformAddTimes: 3, cashSpendFen: 1200, wechatBeansFen: 0, wechatBeansQty: 0, emptySpendFen: 50 },
    ],
  }, 200, 'review')
  for (const s of adImport.snapshots) await request('/imports/ad-candidates/' + s.snapshotId + '/confirm', {}, 200, 'review')

  const matReport = {
    source: 'ieh5:materials:v1',
    basis: '创建时间',
    day: '2026-12-20',
    through: '2026-12-22',
    capturedAt: '2026-12-22T12:00:00.000Z',
    rows: [{
      info: '示例视频标题 2026-12-20 10:00:00',
      publishedAt: '2026-12-20 10:00:00',
      spendFen: 2200, idleFen: 150, views: 500, clicks: 27, people: 24, shares: 5, planCount: 2,
      plans: [
        { planId: planA, spendFen: 1000, idleFen: 100, people: 10, clicks: 11, adds: 2, addTimes: 2, created: '2026-12-21 10:00', start: '2026-12-21 10:05', end: '2026-12-21 18:00' },
        { planId: planB, spendFen: 1200, idleFen: 50, people: 14, clicks: 16, adds: 3, addTimes: 3, created: '2026-12-22 10:00', start: '2026-12-22 10:05', end: null },
      ],
    }],
  }
  const obsRes = await request('/imports/haitun/materials/observations', { report: matReport }, 200, 'review')
  assert.equal(obsRes.duplicate, false)
  const readRes = await request('/imports/haitun/materials', undefined, 200, 'review')
  assert.equal(readRes.rows.length, 1)
  assert.equal(readRes.items.length, 1)
  const decRes = await request('/imports/haitun/materials', {
    idOfVideo: videoId, action: 'prepare', revision: readRes.items[0].history.revision,
    sourceId: planA, targetId: planB, reason: 'waste', change: 'window', note: '晚间重投测试', goal: 'cost',
  }, 200, 'review')
  assert.equal(decRes.action, 'prepare')
  // Shooter cannot read materials
  await request('/imports/haitun/materials', undefined, 403, 'shoot')

  // 2. Admin grants CRUD & shooter/editor financial conflict guard
  const grantsList = await request('/admin/grants', undefined, 200, 'review')
  assert.ok(grantsList.principals.length >= 1)
  const shootPrincipal = grantsList.principals.find(p => p.personId === 'shoot')
  assert.ok(shootPrincipal)
  // Non-boss (shoot) rejected
  await request('/admin/grants', undefined, 403, 'shoot')
  // Conflicting shooter + canViewFunds rejected with 409 FUNDS_ROLE_CONFLICT
  await request('/admin/grants', {
    personId: 'shoot', employmentEpoch: shootPrincipal.employmentEpoch, grantVersion: shootPrincipal.grantVersion,
    roles: [{ projectId: 'project', businessLine: 'line', role: 'shooter' }],
    accounts: [{ projectId: 'project', businessLine: 'line', accountId: 'account', canViewFunds: true }],
  }, 409, 'review')
  // Valid grant update succeeds and bumps authz_version
  const beforeAuthz = shootPrincipal.authzVersion
  const savedGrant = await request('/admin/grants', {
    personId: 'shoot', employmentEpoch: shootPrincipal.employmentEpoch, grantVersion: shootPrincipal.grantVersion,
    roles: [{ projectId: 'project', businessLine: 'line', role: 'shooter' }, { projectId: 'project', businessLine: 'line', role: 'editor' }],
    accounts: [{ projectId: 'project', businessLine: 'line', accountId: 'account', canViewFunds: false }],
  }, 200, 'review')
  assert.equal(savedGrant.authzVersion, beforeAuthz + 1)

  // 3. Worker 7-field heartbeat & TTL expiration
  const tmp = mkdtempSync(join(tmpdir(), 'media-stage4-'))
  t.after(() => rmSync(tmp, { recursive: true, force: true }))
  writeWorkerHeartbeat(tmp, {
    updatedAt: 1000,
    registeredHandlers: ['media.process', 'dossier.sync'],
    workerVersion: '0.2.0',
    adapters: { cos: false, ai: true, feishu: true, asr: false },
    billingReady: true,
    recoveryHold: false,
  })
  assert.equal(readWorkerHeartbeat(tmp, { now: 5000 }).dossierReady, true)
  const staleHb = readWorkerHeartbeat(tmp, { now: 25000 })
  assert.equal(staleHb.alive, false)
  assert.equal(staleHb.reason, 'STALE')

  // 4. Dynamic kill-switch MEDIA_CONTROL_FILE (including fail-closed on malformed JSON)
  const ctrlFile = join(tmp, 'control.json')
  const prevCtrlEnv = process.env.MEDIA_CONTROL_FILE
  process.env.MEDIA_CONTROL_FILE = ctrlFile
  t.after(() => {
    if (prevCtrlEnv === undefined) delete process.env.MEDIA_CONTROL_FILE
    else process.env.MEDIA_CONTROL_FILE = prevCtrlEnv
    clearRuntimeControlCache()
  })
  writeFileSync(ctrlFile, JSON.stringify({ MEDIA_MASTER_ENABLED: false }))
  clearRuntimeControlCache()
  assert.equal(readRuntimeControl(ctrlFile, 0).MEDIA_MASTER_ENABLED, false)
  await request('/admin/grants', undefined, 503, 'review')
  writeFileSync(ctrlFile, '{bad-json')
  clearRuntimeControlCache()
  assert.equal(readRuntimeControl(ctrlFile, 0).MEDIA_MASTER_ENABLED, false)
  writeFileSync(ctrlFile, JSON.stringify(Object.fromEntries(CONTROL_FLAGS.map(k => [k, true]))))
  clearRuntimeControlCache()
  await request('/admin/grants', undefined, 200, 'review')

  // 5. Feishu 3-layer bitable isolation (refuses production tokens inside isolation, isolates DB bindings)
  assert.throws(() => resolveTableTarget('03', { tables: { '03': { baseToken: 'VRc0bL9p2aUNwks906xc85uPnoc', tableId: 'tblIso1' } } }), /Protected/)
  assert.throws(() => resolveTableTarget('03', { strictTables: true }), /Protected/)
  const isoSpec = resolveTableTarget('03', { tables: { '03': { baseToken: 'baseIsoTest03', tableId: 'tblIsoTest03' } } })
  assert.equal(isoSpec.isolated, true)
  const typeOf = name => name === '发布日期' ? 5 : name === '总播放量' ? 2 : name.includes('链接') || name.includes('索引') ? 15 : 1
  const schema03 = isoSpec.fields.map(field_name => ({ field_name, type: typeOf(field_name) }))
  const rows = []
  const fakeBitable = {
    listFields: async () => schema03,
    listRecords: async () => rows,
    createRecord: async (_t, fields) => {
      const rec = { record_id: 'rec_iso_1', fields: structuredClone(fields) }
      rows.push(rec)
      return rec
    },
    updateRecord: async (_t, id, fields) => {
      const rec = rows.find(r => r.record_id === id)
      rec.fields = structuredClone(fields)
      return rec
    },
  }
  const synced = await syncBitableRecord({
    db, client: fakeBitable, tenantId: 'test-a', targetId: '03', schema: schema03,
    assertAuthorized: () => true, approvedOrigins: ['https://example.invalid'],
    isolation: { tables: { '03': { baseToken: 'baseIsoTest03', tableId: 'tblIsoTest03' } } },
    source: {
      videoId, version: 1, businessDate: day, publishDate: null,
      ip: '段总', lineAccount: 'line · account', topic: '测试', traffic: '自然流',
      rating: 'A', totalPlays: 10, engagement: '1/1', videoUrl: null,
      dossierUrl: 'https://example.invalid/doc', assetIndex: null, tags: '测试',
      reviewStatus: '待复核', verdict: '清晰',
    },
  })
  assert.equal(synced.recordId, 'rec_iso_1')
  const binding = db.prepare("SELECT business_key FROM bitable_record_bindings WHERE record_id='rec_iso_1'").get()
  assert.ok(binding.business_key.startsWith('iso:baseIsoTest03:tblIsoTest03:'))

  // 6. Cross-month expired reservation release
  const monthOld = '2026-11'
  const clockNov = () => Date.parse('2026-11-30T23:59:00+08:00')
  const clockDec = () => Date.parse('2026-12-01T00:01:00+08:00')
  db.prepare("INSERT OR IGNORE INTO project_budgets VALUES('test-a','project',?,1000,0,0,1,1,1)").run(monthOld)
  const actor = db.prepare("SELECT person_id,employment_epoch,grant_version,authz_version FROM media_principals WHERE person_id='review'").get()
  const vRow = db.prepare("SELECT version FROM videos WHERE video_id=?").get(videoId)
  db.prepare(`INSERT INTO ai_jobs(tenant_id,ai_job_id,project_id,budget_month,video_id,person_id,employment_epoch,
    grant_version,authz_version,video_version,idempotency_key,job_kind,provider,model_version,approved_by_person_id,
    approved_at,estimated_fen,approved_limit_fen,input_sha256,status,version,created_at,updated_at)
    VALUES('test-a','ai-exp-1','project',?,?,?, ?,?,?,?,'k-exp','ai','deepseek','deepseek-flash',?,1,120,120,?,'APPROVED',1,1,1)`)
    .run(monthOld, videoId, actor.person_id, actor.employment_epoch, actor.grant_version, actor.authz_version, vRow.version, actor.person_id, sha256('exp'))
  const ledgerNov = createCostLedger(db, 'test-a', clockNov)
  ledgerNov.reserve('ai-exp-1')
  assert.equal(db.prepare('SELECT reserved_fen FROM project_budgets WHERE budget_month=?').get(monthOld).reserved_fen, 120)
  const ledgerDec = createCostLedger(db, 'test-a', clockDec)
  const released = ledgerDec.releaseExpiredMonth('ai-exp-1')
  assert.equal(released.status, 'SETTLED')
  assert.equal(db.prepare('SELECT reserved_fen FROM project_budgets WHERE budget_month=?').get(monthOld).reserved_fen, 0)
})

test('Subdomain SSO (media.ipcontenthub.com) + 新媒体主部门首登免403默认拍剪岗位 + 超管自动老板全权', async t => {
  const { generateKeyPairSync, sign } = await import('node:crypto')
  const { openDatabase } = await import('../server/db/connection.mjs')
  const { migrateDatabase } = await import('../server/db/migrate.mjs')
  const { createMediaApiServer } = await import('../server/api.mjs')
  const { loadConfig } = await import('../server/config.mjs')

  const db = openDatabase(':memory:')
  migrateDatabase(db)
  t.after(() => db.close())
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  const { publicKey: eventPub } = generateKeyPairSync('ed25519')
  const pubPem = publicKey.export({ format: 'pem', type: 'spki' })
  const eventPubPem = eventPub.export({ format: 'pem', type: 'spki' })
  const publicOrigin = 'https://media.ipcontenthub.com'
  const baseCfg = loadConfig({
    MEDIA_PORT: '0',
    MEDIA_OFFICE_ORIGIN: 'https://office.ipcontenthub.com',
    MEDIA_PUBLIC_ORIGIN: publicOrigin,
    MEDIA_AUTO_PROVISION_DEFAULTS: 'true',
    MEDIA_DEFAULT_PROJECT_ID: 'proj-default',
    MEDIA_DEFAULT_BUSINESS_LINE: 'line-main',
    MEDIA_DEFAULT_ACCOUNT_ID: 'acc-default',
    MEDIA_TRUSTED_EXCHANGE_KEYS_JSON: JSON.stringify({ 'exchange-01': pubPem }),
    MEDIA_TRUSTED_EVENT_KEYS_JSON: JSON.stringify({ 'event-01': eventPubPem }),
  })
  const server = createMediaApiServer(baseCfg, {
    db,
    authorityClient: { checkAuthorization: async () => ({ status: 'VALID' }) },
  })
  await new Promise(r => server.start().once('listening', r))
  t.after(() => new Promise(r => server.close(r)))
  const baseUrl = 'http://127.0.0.1:' + server.address().port

  const encode = obj => Buffer.from(JSON.stringify(obj)).toString('base64url')
  const exchange = async (personId, pluginRoles) => {
    const nowSec = Math.floor(Date.now() / 1000)
    const body = JSON.stringify({
      schemaVersion: 1, tenantId: 'test-t1', personId, employmentEpoch: 0,
      employmentStatus: 'active', pluginId: 'media', grantVersion: 1, pluginRoles,
      sessionId: 'sess-' + personId, sessionVersion: 1, issuedAt: nowSec, expiresAt: nowSec + 60,
      requestId: 'req-' + personId + '-' + nowSec,
    })
    const input = encode({ alg: 'EdDSA', kid: 'exchange-01' }) + '.' + encode({
      iss: 'dsh-office-platform', aud: 'dsh-media-api', pluginId: 'media',
      tenantId: 'test-t1', sub: personId, employmentEpoch: 0, jti: 'jti-' + personId + '-' + Math.random(),
      iat: nowSec, exp: nowSec + 30, method: 'POST', path: '/internal/media/v1/session-exchange',
      bodySha256: sha256(body), sessionId: 'sess-' + personId, sessionVersion: 1, pluginRoles, grantVersion: 1,
    })
    const jws = input + '.' + sign(null, Buffer.from(input), privateKey).toString('base64url')
    const res = await fetch(baseUrl + '/internal/media/v1/session-exchange', {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-office-assertion': jws }, body,
    })
    assert.equal(res.status, 200)
    return res.json()
  }

  // 1. Unauthenticated GET /media on subdomain redirects to officeOrigin/media for SSO
  const anon = await fetch(baseUrl + '/media', { redirect: 'manual' })
  assert.equal(anon.status, 302)
  assert.equal(anon.headers.get('location'), 'https://office.ipcontenthub.com/media')

  // 2. Brand-new New Media department employee (NO prior manual grants) logs in via single-use SSO ticket
  const memberEx = await exchange('P-media-new', ['member'])
  assert.ok(memberEx.ssoTicket)
  const consume = await fetch(baseUrl + '/media/sso/consume?ticket=' + encodeURIComponent(memberEx.ssoTicket), { redirect: 'manual' })
  assert.equal(consume.status, 302)
  assert.equal(consume.headers.get('location'), '/media')
  const setCookie = consume.headers.get('set-cookie')
  assert.match(setCookie, /^media_session=[A-Za-z0-9_-]{43};.*HttpOnly; SameSite=Lax;.*Secure/)
  const memberCookie = setCookie.split(';')[0]
  // Single-use: replaying the same ticket fails
  const replay = await fetch(baseUrl + '/media/sso/consume?ticket=' + encodeURIComponent(memberEx.ssoTicket), { redirect: 'manual' })
  assert.equal(replay.status, 302)
  assert.equal(replay.headers.get('location'), 'https://office.ipcontenthub.com/media')

  // 3. HTML shell injects CSRF token and office-origin meta; /media/api/v1/me returns 200 (NOT 403!) with non-financial roles
  const htmlRes = await fetch(baseUrl + '/media', { headers: { cookie: memberCookie } })
  assert.equal(htmlRes.status, 200)
  const html = await htmlRes.text()
  assert.ok(!html.includes('__MEDIA_CSRF_TOKEN__'))
  assert.ok(html.includes('<meta name="office-origin" content="https://office.ipcontenthub.com">'))
  const meRes = await fetch(baseUrl + '/media/api/v1/me', { headers: { cookie: memberCookie } })
  assert.equal(meRes.status, 200)
  const me = await meRes.json()
  assert.deepEqual(me.domainRoles, ['editor', 'shooter'])
  assert.equal(me.canViewFunds, false)
  assert.equal(me.desktopCapabilities.haitun, false)
  // Financial & admin endpoints strictly forbidden for default media member
  assert.equal((await fetch(baseUrl + '/media/api/v1/imports/ad-candidates', { headers: { cookie: memberCookie } })).status, 403)
  assert.equal((await fetch(baseUrl + '/media/api/v1/admin/grants', { headers: { cookie: memberCookie } })).status, 403)

  // 4. Brand-new Sales Super Admin (access_admin) auto-bootstraps as boss with full fund/admin rights
  const bossEx = await exchange('P-sales-super', ['member', 'access_admin'])
  const bossConsume = await fetch(baseUrl + '/media/sso/consume?ticket=' + encodeURIComponent(bossEx.ssoTicket), { redirect: 'manual' })
  const bossCookie = bossConsume.headers.get('set-cookie').split(';')[0]
  const bossMeRes = await fetch(baseUrl + '/media/api/v1/me', { headers: { cookie: bossCookie } })
  assert.equal(bossMeRes.status, 200)
  const bossCsrf = bossMeRes.headers.get('x-csrf-token')
  const bossMe = await bossMeRes.json()
  assert.deepEqual(bossMe.domainRoles, ['boss'])
  assert.equal(bossMe.canViewFunds, true)
  const grantsRes = await fetch(baseUrl + '/media/api/v1/admin/grants', { headers: { cookie: bossCookie } })
  assert.equal(grantsRes.status, 200)
  // Cross-origin write from office.ipcontenthub.com rejected on media subdomain!
  const badOriginWrite = await fetch(baseUrl + '/media/api/v1/admin/grants', {
    method: 'POST',
    headers: {
      cookie: bossCookie, origin: 'https://office.ipcontenthub.com',
      'content-type': 'application/json', 'x-csrf-token': bossCsrf, 'idempotency-key': 'k-bad-origin',
    },
    body: JSON.stringify({ personId: 'P-media-new', employmentEpoch: 0, grantVersion: 1, roles: [], accounts: [] }),
  })
  assert.equal(badOriginWrite.status, 403)
  // Same-origin write from https://media.ipcontenthub.com succeeds!
  const okOriginWrite = await fetch(baseUrl + '/media/api/v1/admin/grants', {
    method: 'POST',
    headers: {
      cookie: bossCookie, origin: publicOrigin,
      'content-type': 'application/json', 'x-csrf-token': bossCsrf, 'idempotency-key': 'k-ok-origin',
    },
    body: JSON.stringify({
      personId: 'P-media-new', employmentEpoch: 0, grantVersion: 1,
      roles: [{ projectId: 'proj-default', businessLine: 'line-main', role: 'ops' }],
      accounts: [{ projectId: 'proj-default', businessLine: 'line-main', accountId: 'acc-default', canViewFunds: true }],
    }),
  })
  assert.equal(okOriginWrite.status, 200)

  // 5. Logout revokes subdomain session immediately
  const logoutRes = await fetch(baseUrl + '/media/api/v1/logout', { method: 'POST', headers: { cookie: memberCookie } })
  assert.equal(logoutRes.status, 200)
  assert.equal((await fetch(baseUrl + '/media/api/v1/me', { headers: { cookie: memberCookie } })).status, 401)
})

test('N1 统一退出 + N2 总开关阻断且不丢离职撤权 + N3 默认零业务权限与按办公端返回导航 + N4 产物清单校验', async t => {
  const { generateKeyPairSync, sign } = await import('node:crypto')
  const { mkdtempSync, rmSync, writeFileSync } = await import('node:fs')
  const { join } = await import('node:path')
  const { tmpdir } = await import('node:os')
  const { openDatabase } = await import('../server/db/connection.mjs')
  const { migrateDatabase } = await import('../server/db/migrate.mjs')
  const { createMediaApiServer } = await import('../server/api.mjs')
  const { loadConfig } = await import('../server/config.mjs')
  const { clearRuntimeControlCache, CONTROL_FLAGS } = await import('../server/runtime/runtime-control.mjs')
  const { verifyLiveAssets, REQUIRED_LIVE_ASSETS } = await import('../server/web-assets.mjs')

  // N4: verifyLiveAssets passes with built release-manifest.json
  assert.equal(verifyLiveAssets().ok, true)

  const tmp = mkdtempSync(join(tmpdir(), 'media-n1234-'))
  t.after(() => rmSync(tmp, { recursive: true, force: true }))
  const ctrlFile = join(tmp, 'runtime-control.json')
  writeFileSync(ctrlFile, JSON.stringify(Object.fromEntries(CONTROL_FLAGS.map(k => [k, true]))))
  const prevCtrl = process.env.MEDIA_CONTROL_FILE
  process.env.MEDIA_CONTROL_FILE = ctrlFile
  clearRuntimeControlCache()
  t.after(() => {
    if (prevCtrl === undefined) delete process.env.MEDIA_CONTROL_FILE
    else process.env.MEDIA_CONTROL_FILE = prevCtrl
    clearRuntimeControlCache()
  })

  const db = openDatabase(':memory:')
  migrateDatabase(db)
  t.after(() => db.close())
  const { privateKey: exKey, publicKey: exPub } = generateKeyPairSync('ed25519')
  const { privateKey: evKey, publicKey: evPub } = generateKeyPairSync('ed25519')
  const publicOrigin = 'https://media.ipcontenthub.com'
  const cfg = loadConfig({
    MEDIA_PORT: '0',
    MEDIA_OFFICE_ORIGIN: 'https://office.ipcontenthub.com',
    MEDIA_PUBLIC_ORIGIN: publicOrigin,
    MEDIA_AUTO_PROVISION_DEFAULTS: 'false',
    MEDIA_TRUSTED_EXCHANGE_KEYS_JSON: JSON.stringify({ 'exchange-01': exPub.export({ format: 'pem', type: 'spki' }) }),
    MEDIA_TRUSTED_EVENT_KEYS_JSON: JSON.stringify({ 'event-01': evPub.export({ format: 'pem', type: 'spki' }) }),
  })
  const sessionStates = new Map()
  const server = createMediaApiServer(cfg, {
    db,
    authorityClient: {
      checkAuthorization: async () => ({ status: 'VALID' }),
      checkSession: async query => sessionStates.get(query.sessionId) ?? { status: 'INVALID' },
    },
  })
  await new Promise(r => server.start().once('listening', r))
  t.after(() => new Promise(r => server.close(r)))
  const baseUrl = 'http://127.0.0.1:' + server.address().port
  const encode = obj => Buffer.from(JSON.stringify(obj)).toString('base64url')

  const signAndPost = async (path, aud, kid, privKey, bodyObj, extraClaims = {}) => {
    const nowSec = Math.floor(Date.now() / 1000)
    const body = JSON.stringify(bodyObj)
    const input = encode({ alg: 'EdDSA', kid }) + '.' + encode({
      iss: 'dsh-office-platform', aud, pluginId: 'media',
      tenantId: bodyObj.tenantId, sub: bodyObj.personId, employmentEpoch: bodyObj.employmentEpoch,
      jti: 'jti-' + Math.random(), iat: nowSec, exp: nowSec + 30, method: 'POST', path,
      bodySha256: sha256(body), ...extraClaims,
    })
    const jws = input + '.' + sign(null, Buffer.from(input), privKey).toString('base64url')
    return fetch(baseUrl + path, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-office-assertion': jws }, body,
    })
  }
  const loginSubdomain = async (personId, pluginRoles, nav, deviceTag = 'dev1', sessionVersion = 1) => {
    const nowSec = Math.floor(Date.now() / 1000)
    const sessionId = sha256('session:' + personId + ':' + deviceTag + ':' + sessionVersion)
    sessionStates.set(sessionId, { status: 'VALID', navigation: nav })
    const payload = {
      schemaVersion: 1, tenantId: 't-n', personId, employmentEpoch: 0,
      employmentStatus: 'active', pluginId: 'media', grantVersion: 1, pluginRoles,
      sessionId, sessionVersion,
      issuedAt: nowSec, expiresAt: nowSec + 60, requestId: 'req-' + personId + '-' + deviceTag + '-' + sessionVersion,
    }
    const res = await signAndPost('/internal/media/v1/session-exchange', 'dsh-media-api', 'exchange-01', exKey, payload, {
      sessionId: payload.sessionId, sessionVersion, pluginRoles, grantVersion: 1,
    })
    assert.equal(res.status, 200)
    const { ssoTicket } = await res.json()
    const c = await fetch(baseUrl + '/media/sso/consume?ticket=' + encodeURIComponent(ssoTicket), { redirect: 'manual' })
    assert.equal(c.status, 302)
    return { cookie: c.headers.get('set-cookie').split(';')[0], sessionId }
  }

  // N3: Default AUTO_PROVISION=false -> pure media member gets entry ONLY (0 business/fund roles, sales & boss hidden via session-check)
  const dev1 = await loginSubdomain('P-pure-media', ['member'], { sales: false, boss: false }, 'dev1', 1)
  const dev2 = await loginSubdomain('P-pure-media', ['member'], { sales: false, boss: false }, 'dev2', 1)
  const mePureRes = await fetch(baseUrl + '/media/api/v1/me', { headers: { cookie: dev1.cookie } })
  assert.equal(mePureRes.status, 200)
  const mePure = await mePureRes.json()
  assert.equal(mePure.onboardingPending, true)
  assert.deepEqual(mePure.domainRoles, [])
  assert.equal(mePure.canViewFunds, false)
  assert.equal(mePure.canManageGrants, false)
  assert.deepEqual(mePure.officeLinks, { sales: false, boss: false, bossBoard: false })
  // All 4 static assets return 200 (N4)
  for (const name of REQUIRED_LIVE_ASSETS) {
    const r = await fetch(baseUrl + '/media/assets/original/' + name, { headers: { cookie: dev1.cookie } })
    assert.equal(r.status, 200)
  }
  // Business endpoints strictly 403 without explicit business grant
  assert.equal((await fetch(baseUrl + '/media/api/v1/workbench/original', { headers: { cookie: dev1.cookie } })).status, 403)
  assert.equal((await fetch(baseUrl + '/media/api/v1/imports/ad-candidates', { headers: { cookie: dev1.cookie } })).status, 403)

  // N3: Sales Super Admin gets entry + canManageGrants + live officeLinks from Office session-check, STILL zero unearned boss/funds role!
  const superSess = await loginSubdomain('P-super', ['member', 'access_admin'], { sales: true, boss: true }, 'dev1', 1)
  const meSuper = await (await fetch(baseUrl + '/media/api/v1/me', { headers: { cookie: superSess.cookie } })).json()
  assert.equal(meSuper.onboardingPending, true)
  assert.deepEqual(meSuper.domainRoles, [])
  assert.equal(meSuper.canViewFunds, false)
  assert.equal(meSuper.canManageGrants, true)
  assert.deepEqual(meSuper.officeLinks, { sales: true, boss: true, bossBoard: true })
  assert.equal((await fetch(baseUrl + '/media/api/v1/admin/grants', { headers: { cookie: superSess.cookie } })).status, 200)

  // N1: Office unified logout pushes office.session-revoked for dev1 ONLY -> dev1 immediately revoked, dev2 stays logged in!
  const logoutBody = {
    schemaVersion: 1, eventType: 'office.session-revoked', eventId: 'ev-logout-1',
    tenantId: 't-n', personId: 'P-pure-media', employmentEpoch: 0,
    occurredAt: new Date().toISOString(), pluginId: 'media',
    sessionId: dev1.sessionId, sessionVersion: 1,
  }
  const logoutEv = await signAndPost('/internal/media/v1/session-revocations', 'dsh-media-events', 'event-01', evKey, logoutBody)
  assert.equal(logoutEv.status, 200)
  const logoutReceipt = await logoutEv.json()
  assert.equal(logoutReceipt.eventId, 'ev-logout-1')
  assert.equal(logoutReceipt.employmentEpoch, 0)
  assert.equal(logoutReceipt.status, 'applied')
  // Idempotent replay with same eventId returns exact same receipt
  const replayEv = await signAndPost('/internal/media/v1/session-revocations', 'dsh-media-events', 'event-01', evKey, logoutBody)
  assert.equal(replayEv.status, 200)
  assert.deepEqual(await replayEv.json(), logoutReceipt)
  // dev1 revoked immediately, dev2 untouched!
  assert.equal((await fetch(baseUrl + '/media', { headers: { cookie: dev1.cookie }, redirect: 'manual' })).status, 302)
  assert.equal((await fetch(baseUrl + '/media/api/v1/me', { headers: { cookie: dev1.cookie } })).status, 401)
  assert.equal((await fetch(baseUrl + '/media/api/v1/me', { headers: { cookie: dev2.cookie } })).status, 200)
  // Even without async event, session-check INVALID immediately revokes dev2 locally and rejects with 401!
  sessionStates.set(dev2.sessionId, { status: 'INVALID' })
  assert.equal((await fetch(baseUrl + '/media/api/v1/me', { headers: { cookie: dev2.cookie } })).status, 401)
  // Re-login after logout succeeds cleanly!
  const relog = await loginSubdomain('P-pure-media', ['member'], { sales: false, boss: false }, 'dev3', 1)
  assert.equal((await fetch(baseUrl + '/media/api/v1/me', { headers: { cookie: relog.cookie } })).status, 200)

  // N2: Flip MEDIA_MASTER_ENABLED=false while process is STILL RUNNING -> ALL browser/API routes return 503!
  writeFileSync(ctrlFile, JSON.stringify({ MEDIA_MASTER_ENABLED: false }))
  clearRuntimeControlCache()
  assert.equal((await fetch(baseUrl + '/healthz')).status, 200)
  assert.equal((await fetch(baseUrl + '/media', { headers: { cookie: relog.cookie }, redirect: 'manual' })).status, 503)
  assert.equal((await fetch(baseUrl + '/media/assets/original/workbench.js', { headers: { cookie: relog.cookie } })).status, 503)
  assert.equal((await fetch(baseUrl + '/media/api/v1/me', { headers: { cookie: relog.cookie } })).status, 503)
  assert.equal((await fetch(baseUrl + '/media/api/v1/admin/grants', { headers: { cookie: superSess.cookie } })).status, 503)
  // Internal offboarding revocation STILL accepted during shutdown (never dropped!)
  const departEv = await signAndPost('/internal/media/v1/employment-revocations', 'dsh-media-events', 'event-01', evKey, {
    schemaVersion: 1, eventId: 'ev-dep-1', tenantId: 't-n', personId: 'P-pure-media',
    employmentEpoch: 0, eventType: 'office.employment-revoked',
    detectedAt: new Date().toISOString(), occurredAt: new Date().toISOString(), reason: 'employment_ended',
  })
  assert.equal(departEv.status, 200)
  // Re-enable MEDIA_MASTER_ENABLED=true -> departed user stays 401 (NEVER resurrected!), active user recovers 200!
  writeFileSync(ctrlFile, JSON.stringify(Object.fromEntries(CONTROL_FLAGS.map(k => [k, true]))))
  clearRuntimeControlCache()
  assert.equal((await fetch(baseUrl + '/media/api/v1/me', { headers: { cookie: relog.cookie } })).status, 401)
  assert.equal((await fetch(baseUrl + '/media/api/v1/me', { headers: { cookie: superSess.cookie } })).status, 200)
})
