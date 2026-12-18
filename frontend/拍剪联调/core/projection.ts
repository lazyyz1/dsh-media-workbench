import { emptyMedia, type DB, type Card, type Member, type Script, type Evidence } from './model'
import { aggregate } from './metrics'
import { capable, opsAccess } from './permissions'

const restricted =
  /[¥￥$€£]|\d[\d,.]*\s*(?:万?元|块钱|豆|人民币|RMB|CNY|USD)|消耗|现金|预算|余额|微信豆|单价|成本|回款|收款|退款|投产比|金额|充值|成交额|客单价|毛利|花费|支出|实花|ROAS|ROI|CP[MAC]|spend|amountFen|budget|cost|payment|voucher|客户姓名|客户ID|联系[方式人]|微信号|电话[号：:]|手机号|[\w.-]+@[\w.-]+\.|(?:\+?86[ -]?)?1[3-9](?:[ -]?\d){9}(?!\d)/i
export const safeText = (s?: string) => (!s ? '' : restricted.test(s) ? '〔内容已隐藏〕' : s)
export function brief(s: string) {
  const compact = s.normalize('NFKC').replace(/[\s\u200B-\u200D\uFEFF]/g, '')
  if (
    /1[3-9](?:[-.()·]?\d){9}|@|微信|微号|加微|vx|wx(?:id)?[-_：:]|weixin|[a-zA-Z][a-zA-Z0-9_-]{5,}/i.test(
      compact,
    ) ||
    !s.trim() ||
    restricted.test(s) ||
    /https?:|姓名|\d{7}/i.test(s)
  )
    throw Error('请只保留不含金额、联系方式和链接的内容建议')
  return s.trim()
}
// Only scalar keys explicitly named by the recipient are copied. Never spread a source row.
function fields<T extends object>(source: T, keys: string, clean = ''): T {
  const out: Record<string, unknown> = {}
  const row = source as Record<string, unknown>
  for (const k of keys.split(' ')) {
    const v = row[k]
    if (typeof v === 'string') out[k] = clean.split(' ').includes(k) ? safeText(v) : v
    else if (typeof v === 'boolean' || typeof v === 'number' || v === null) out[k] = v
  }
  return out as T
}
const script = <T extends Script>(s: T) => {
  const t = fields(
    s,
    'title ip body caption coverTitle original revision by at origin feedback',
    'title ip body caption coverTitle original feedback',
  )
  t.shots = (s.shots || []).map((x) => fields(x, 'duration visual speech', 'duration visual speech'))
  return t
}
const evidenceKeys = 'cardId clipId startMs endMs frameKey transcriptId'
export const publicEvidence = (e: Evidence) => fields(e, evidenceKeys)
export function projectedCard(c: Card): Card {
  const out = Object.assign(
    fields(
      c,
      'id goal loopKey serialNo businessLine rowVersion writerId suggestedWorkerId editSlot due urgent canceled cancelReason canceledBy canceledAt rawPending rawOwnerId rawProvidedBy rawProvidedAt rawChangedAt shootGroupId adReady complianceChecked parentId parentClipId requestId author reviewer judge worker editor publisher approved rejected feedback revision slot place raw rawNote footageMemo acceptedBy acceptedAt linkIssue thumb visited shootingRevision',
      'cancelReason place feedback rawNote footageMemo linkIssue',
    ),
    script(c),
  )
  if(c.loop?.example)out.exampleOnly=true
  if (c.previous) out.previous = script(c.previous)
  out.scriptVersions = c.scriptVersions.map(script)
  out.targets = [...c.targets]
  out.publishing = c.publishing?.map((s) => fields(s, 'account clip by at phase'))
  out.publishTasks = c.publishTasks.map((t) =>
    fields(
      t,
      'id cardId clipId accountId assigneeId ownerType status policyVersion plannedAt receiptId blockedReason createdAt updatedAt rowVersion submittedBy submittedAt',
      'blockedReason',
    ),
  )
  out.grants = c.grants.map((g) =>
    fields(
      g,
      'clipId publicAllowed adAllowed shareAllowed allowRemix recommendedForAds privacyChecked revokedAt reason',
      'reason',
    ),
  )
  out.clips = c.clips.map((v) => {
    const clip = fields(
      v,
      'id scriptRevision scriptMissing returnKind withdrawnBy withdrawnAt supersededBy reviewedAt kind rev link file source when by decision reason reviewedBy',
      'file reason',
    )
    clip.notes = v.notes.map((n) =>
      fields(
        n,
        'doneBy doneAt reply withdrawnAt withdrawnBy scope cardId clipId authorId created id who time text at rev done frame frameKey frameSource category',
        'who text reply category',
      ),
    )
    return clip
  })
  out.receipts = c.receipts.map((r) => {
    const x = fields(
      r,
      'id intent clipId taskId actualTitle actualBody contentSource availability correctedAt correctedBy correctionCount confirmedAt source account url at by key title operator platform name revision',
      'title name actualTitle actualBody',
    )
    x.corrections = r.corrections?.map((k) => fields(k, 'from to oldKey newKey at by'))
    return x
  })
  if (c.retro) out.retro = fields(c.retro, 'tag updatedAt updatedBy', 'tag')
  out.history = c.history.map((h) => {
    const row = fields(h, 'who when actorId', 'who')
    row.what =
      h.type && /^(ad|finance|money|lead|payment|retro|budget|bean)/.test(h.type)
        ? '档案更新'
        : safeText(h.what)
    return row
  })
  return out
}
type PublicMedia = Pick<DB['media'], 'organic' | 'breakdowns' | 'retros' | 'requests'>
export type ProductionDB = Omit<DB, 'media'> & { media: PublicMedia }
export function buildProductionProjection(db: DB, settings = false): ProductionDB {
  const media: PublicMedia = { organic: [], breakdowns: [], retros: [], requests: [] }
  media.organic = db.media.organic.map((o) => ({
    ...fields(
      o,
      'receiptId window plays avgWatchSec hold2s hold3s hold5s finishRate likes comments saves shares profileVisits newFollows organicAdds observedAt source',
      'source',
    ),
    commentHighlights: o.commentHighlights.map(safeText),
  }))
  media.breakdowns = db.media.breakdowns.map((b) => ({
    ...fields(b, 'cardId clipId visualCraft editCraft missingNotes', 'visualCraft editCraft missingNotes'),
    lineEvidence: b.lineEvidence?.map((x) => (b.segments.some((s) => s.id === x) ? x : '')),
    fourLines: b.fourLines.map(safeText) as typeof b.fourLines,
    segments: b.segments.map((s) =>
      fields(
        s,
        evidenceKeys + ' id subject role progression shot speech technique mark factKind',
        'subject role progression shot speech technique mark factKind',
      ),
    ),
    copyCraft: {
      ...fields(
        b.copyCraft,
        'originalRevision shootingRevision transcript subtitles hook argument audience cta',
        'transcript subtitles hook argument audience cta',
      ),
      receiptIds: [...b.copyCraft.receiptIds],
    },
  }))
  media.retros = db.media.retros.map((r) => ({
    ...fields(
      r,
      'cardId clipId verdict oneLineSummary evidenceBasis nextVerify sampleTag depth updatedAt updatedBy',
      'verdict oneLineSummary evidenceBasis nextVerify',
    ),
    causes: r.causes.map(safeText),
    improvements: r.improvements.map(safeText),
    reusablePractices: r.reusablePractices.map((x) =>
      fields(x, 'practice scenario boundary', 'practice scenario boundary'),
    ),
  }))
  media.requests = db.media.requests.map((r) => ({
    ...fields(
      r,
      'id kind businessLine parentCardId parentClipId singleVariable safeBrief status createdCardId',
      'singleVariable safeBrief',
    ),
    evidenceRef: r.evidenceRef && publicEvidence(r.evidenceRef),
  }))
  return {
    schemaVersion: 4,
    storeVersion: db.storeVersion,
    media,
    cards: db.cards.map(projectedCard),
    members: db.members.map((m) => ({
      ...fields(m, 'id name boss', settings ? '' : 'name'),
      rights: [...m.rights],
      ...(settings ? { capabilities: [...(m.capabilities || [])] } : {}),
    })),
    accounts: db.accounts.map((a) =>
      fields(a, 'id ip channel name handle active businessLine opsId rule', settings ? '' : 'ip name handle'),
    ),
    defaults: {
      ...fields(db.defaults, 'policy policyVersion editor reviewer worker judge'),
      targets: [...db.defaults.targets],
    },
  }
}
// V2 components accept a DB. Fill the unused private collections with empty arrays only.
export function productionView(db: DB, settings = false): DB {
  const projection = buildProductionProjection(db, settings)
  return { ...projection, media: { ...emptyMedia(), ...projection.media } }
}
export function summaryFor(d: DB, c: Card, operator?: Member) {
  const a = aggregate(d, c)
  const ops = operator && opsAccess(operator),
    funds = operator && capable(operator, '资金查看')
  const high = funds && capable(operator, '预算对账')
  return {
    active: a.active,
    mixed: a.mixed.map((s, i) => (ops ? safeText(s) : '混投计划 ' + (i + 1))),
    single: a.single.map((s, i) => (ops ? safeText(s) : '计划 ' + (i + 1))),
    asOf: a.asOf,
    views: a.views,
    clicks: a.clicks,
    adds: a.adds,
    ctr: a.ctr,
    per10k: a.per10k,
    leads: a.attributed ? a.quality.total : undefined,
    mature: a.attributed && a.quality.total > 0 && !a.quality.immature,
    ...(ops
      ? {
          quality: a.attributed
            ? {
                ...a.quality,
                quotes: a.quality.quotes.map(safeText),
                reasons: a.quality.reasons.map(safeText),
              }
            : undefined,
          links: a.links.map((l) => ({ ...l, offer: safeText(l.offer), promise: safeText(l.promise) })),
          issues: a.issues,
        }
      : {}),
    ...(funds ? { money: a.money } : {}),
    ...(high ? { business: a.business, legacy: c.restrictedRetro } : {}),
  }
}
export type Summary = ReturnType<typeof summaryFor>
export function recoveryExport(raw: string) {
  // Unknown or corrupted shapes are never downloadable as unfiltered payloads.
  try {
    const d = buildProductionProjection(JSON.parse(raw))
    return JSON.stringify({
      schemaVersion: d.schemaVersion,
      cards: d.cards.map((c) => ({
        id: c.id,
        serialNo: c.serialNo,
        title: c.title,
        revision: c.revision,
        scriptVersions: c.scriptVersions,
      })),
    })
  } catch {
    return JSON.stringify({ error: '快照无法安全解析，原始数据保留在本机' })
  }
}
