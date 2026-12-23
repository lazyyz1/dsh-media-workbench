import { approvedLink } from './projection.mjs'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { calculateMetrics } from '../../shared/metrics/calculator.mjs'
import { digest } from './block-builder.mjs'
import { ensure } from './document-state.mjs'
import { createWriteScheduler,guardedWrites } from './feishu-client.mjs'
import { FULL,assertWritable,businessDay,resolveTableTarget,validId } from './kb-targets.mjs'
import { authorizeTable,textValue,validateFields,validateValue } from './bitable-schema.mjs'

const serialize = createWriteScheduler({ interval: 0,appInterval: 0 })
const where = 'tenant_id=? AND target_id=? AND business_key=?'
const reconcile = 'Bitable reconciliation required'

function count(n) {
  if (n == null) return null
  ensure(Number.isSafeInteger(n) && n >= 0,'Invalid ledger units')
  return n
}
function yuan(fen) {
  if (count(fen) == null) return null
  ensure(Math.round(fen/100*100) === fen,'Unsafe amount conversion')
  return fen/100
}
function link(value,origins) {
  if (value == null) return null
  const url = approvedLink(value,origins)
  ensure(url,'Unapproved link')
  return { link: url,text: '查看' }
}

export function businessKey(tenantId,targetId,source) {
  const { videoId,platform,accountId,planId,businessDate,ledgerScope } = source
  ensure(['03','06'].includes(targetId) && validId(tenantId) && validId(videoId),'Invalid ledger identity')
  if (targetId === '03') return JSON.stringify([tenantId,videoId])
  ensure([platform,accountId,planId,ledgerScope].every(validId),'Incomplete daily identity')
  return JSON.stringify([tenantId,platform,accountId,planId,businessDay(businessDate),ledgerScope])
}

function project(target,source,key,origins) {
  const date = Date.parse(businessDay(source.businessDate)+'T00:00:00+08:00')
  const video = textValue(source.videoId)
  const dossier = link(source.dossierUrl,origins)
  const text = name => Array.isArray(source[name]) ? source[name].map(textValue) : textValue(source[name])
  if (target.targetId === '03') return {
    '视频唯一编号': video,'发布日期': source.publishDate===null ? null : date,'出镜IP': text('ip'),'业务线与账号': text('lineAccount'),
    '视频主题': text('topic'),'流量方式': text('traffic'),'效果评级': text('rating'),
    '总播放量': count(source.totalPlays),'互动表现（关注/转发）': text('engagement'),
    '原视频链接': link(source.videoUrl,origins),'一视频一档链接': dossier,'原片云盘索引': link(source.assetIndex,origins),
    '核心复用标签': text('tags'),'复盘状态': text('reviewStatus'),'一句话复盘结论': text('verdict'),
  }
  ensure(source.attribution !== 'mixed_unattributed' && !source.isMultiCreative,'Unattributed ledger')
  const { spendFen,idleSpendFen,impressions,netLeads } = source
  const { costPerAddedFen } = calculateMetrics({ spendFen,addPeople: netLeads })
  // 06 uses impressions, never substitute paid plays for this denominator.
  const cpm = count(impressions) && count(spendFen) != null
    ? Number((BigInt(spendFen)*1000n+BigInt(impressions)/2n)/BigInt(impressions)) : null
  return {
    '记录名称': [source.businessDate,source.platform,source.accountId,source.planId,source.ledgerScope].join('｜'),
    '投放日期': date,'视频唯一编号': video,
    '出镜IP': text('ip'),'业务线': text('line'),'投放平台': text('platformLabel') ?? text('platform'),'投放状态': text('status'),
    '实际消耗（元）': yuan(spendFen),'空耗金额（元）': yuan(idleSpendFen),'付费播放': count(source.paidPlays),
    '组件点击人数': count(source.clickPeople),'净客资人数': count(netLeads),'单净客资成本（元）': yuan(costPerAddedFen),
    '千次展示成本CPM（元）': yuan(cpm),'完整投流档链接': dossier,
    // 投放复盘备注 belongs to human reviewers.
  }
}

export async function syncBitableRecord({ db,client,tenantId,targetId,source,schema,assertAuthorized,approvedOrigins,isolation }) {
  source = structuredClone(source)
  const key = businessKey(tenantId,targetId,source)
  const target = resolveTableTarget(targetId,isolation)
  const bindingKey = target.isolated ? `iso:${target.baseToken}:${target.tableId}:${key}` : key
  const keys = [tenantId,targetId,bindingKey]
  const version = source.version
  ensure(count(version) > 0,'Invalid source version')
  const authorize = async () => {
    await authorizeTable(assertAuthorized,{ tenantId,target,action: 'bitable.sync',businessKey: key,version,
      projectionPolicy: FULL,videoId: source.videoId })
    assertWritable(db,target.baseToken,target.tableId,source.videoId)
  }
  return serialize(target.tableId,async () => {
    await authorize()
    const { schemaHash,fields } = await validateFields(client,target,schema)
    const values = project(target,source,key,approvedOrigins)
    for (const field of fields) if (field.type === 4 && typeof values[field.name] === 'string') values[field.name] = [values[field.name]]
    for (const field of fields) validateValue(field,values[field.name])
    const fingerprint = row => digest(Object.keys(values).map(name => row[name] ?? null))
    const desired = fingerprint(values)
    const match = target.fields[0]
    const prior = db.prepare('SELECT * FROM bitable_record_bindings WHERE '+where).get(...keys)
    const token = prior?.client_token ?? randomUUID()
    function stop() {
      db.prepare(`INSERT INTO bitable_record_bindings VALUES(?,?,?,NULL,?,?,?,?,NULL,'RECONCILE')
        ON CONFLICT(tenant_id,target_id,business_key) DO UPDATE SET status='RECONCILE'
        WHERE client_token=excluded.client_token`).run(...keys,token,schemaHash,desired,version)
      throw new Error(reconcile)
    }
    async function lookup() {
      const rows = await client.listRecords(target)
      if (!Array.isArray(rows) || rows.some(r => !validId(r?.record_id) ||
        typeof r.fields?.[match] !== 'string' || !r.fields[match].trim())) stop()
      const matches = rows.filter(r => r.fields?.[match] === values[match])
      if (matches.length > 1) stop()
      return matches[0]
    }
    if (prior && (prior.status !== 'CONFIRMED' || prior.schema_hash !== schemaHash)) stop()
    ensure(!prior || version > prior.source_version || version === prior.source_version &&
      desired === prior.managed_fields_hash,'Source version conflict')
    const current = await lookup()
    if (prior) {
      assertWritable(db,prior.record_id)
      if (!current || current.record_id !== prior.record_id || current.fields['视频唯一编号'] !== source.videoId ||
        fingerprint(current.fields) !== prior.managed_fields_hash) stop()
      if (desired === prior.managed_fields_hash) {
        ensure(db.prepare(`UPDATE bitable_record_bindings SET source_version=?,last_confirmed_at=? WHERE ${where}
          AND source_version=? AND status='CONFIRMED' AND managed_fields_hash=?`)
          .run(version,Date.now(),...keys,prior.source_version,desired).changes,reconcile)
        return { recordId: prior.record_id,status: 'confirmed' }
      }
    } else if (current) stop()

    await authorize()
    if (prior) ensure(db.prepare(`UPDATE bitable_record_bindings SET status='PENDING',source_version=?,managed_fields_hash=?
      WHERE ${where} AND status='CONFIRMED' AND source_version=? AND managed_fields_hash=?`)
      .run(version,desired,...keys,prior.source_version,prior.managed_fields_hash).changes,reconcile)
    else db.prepare("INSERT INTO bitable_record_bindings VALUES(?,?,?,NULL,?,?,?,?,NULL,'PENDING')")
      .run(...keys,token,schemaHash,desired,version)

    for (let attempt=0;attempt<3;attempt++) {
      await authorize()
      let result, fault
      try {
        result = await guardedWrites(authorize,() => prior
          ? client.updateRecord(target,prior.record_id,values) : client.createRecord(target,values,token))
      } catch (error) { fault = error }
      const remote = await lookup()
      if (fault && (fault.code === 1254291 || fault.kind === 'rate_limit') && attempt < 2 &&
        (prior ? remote?.record_id === prior.record_id && fingerprint(remote.fields) === prior.managed_fields_hash : !remote)) {
        await delay(100*(attempt+1))
        continue
      }
      const id = prior?.record_id ?? result?.record_id
      if (!validId(id) || remote?.record_id !== id || fingerprint(remote.fields) !== desired) stop()
      assertWritable(db,id)
      ensure(db.prepare(`UPDATE bitable_record_bindings SET status='CONFIRMED',record_id=?,last_confirmed_at=?
        WHERE ${where} AND status='PENDING' AND client_token=?`).run(id,Date.now(),...keys,token).changes,reconcile)
      return { recordId: id,status: 'confirmed' }
    }
  })
}
