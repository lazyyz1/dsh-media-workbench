import {
  type Card,
  type DB,
  type Member,
  type PublishTask,
  type AssetGrant,
  type AcquisitionLink,
  activeCard,
  master,
  editor,
  stage,
  receiptFor,
  receiptsFor,
  publicationComplete,
  account,
  name,
  log,
  eligible,
  publishingStep,
  has,
} from './model'

export const lifecycle = (c: Card) => (c.canceled ? '已取消' : c.rejected ? '未采用' : '正常')
export const productionStage = (c: Card) => (master(c) ? '已交付' : stage(c))
export const publicationState = (c: Card) =>
  publicationComplete(c) ? '已发布' : receiptsFor(c).length ? '部分已发' : '未发布'
export const activeTasks = (c: Card) =>
  (c.publishTasks || []).filter(
    (t) =>
      activeCard(c) &&
      t.cardId === c.id &&
      t.clipId === master(c)?.id &&
      c.targets.includes(t.accountId) &&
      t.status !== 'canceled',
  )
export const taskFor = (c: Card, id: string) => activeTasks(c).find((t) => t.accountId === id)
export const grantFor = (c: Card) => c.grants?.find((g) => g.clipId === master(c)?.id)
export const publicAllowed = (c: Card) =>
  !!(activeCard(c) && master(c) && grantFor(c)?.publicAllowed && !grantFor(c)?.revokedAt)
export const adEligible = (c: Card) =>
  publicAllowed(c) && !!grantFor(c)?.adAllowed && receiptsFor(c).some((r) => r.availability === 'online')
export const finishedStock = (c: Card) => !!(activeCard(c) && master(c) && !receiptsFor(c).length)
export const schedulableStock = (c: Card) =>
  publicAllowed(c) && activeTasks(c).some((t) => t.status === 'pending' && !receiptFor(c, t.accountId))
export const inProgressPublish = (c: Card) =>
  activeTasks(c).some((t) => ['awaiting_receipt', 'platform_review'].includes(t.status))
export function canPublishTask(m: Member, c: Card, t?: PublishTask) {
  const live = t && taskFor(c, t.accountId)
  return !!(
    live &&
    live.id === t?.id &&
    publicAllowed(c) &&
    m.id === live.assigneeId &&
    has(m, '发布') &&
    ['pending', 'awaiting_receipt', 'platform_review'].includes(live.status) &&
    !receiptFor(c, live.accountId)
  )
}
export const policies = { FOLLOW_EDITOR: 'A 剪辑发', OPS_CENTRALIZED: 'B 运营发', BY_ACCOUNT: 'C 按账号混发' }
export function routing(
  d: DB,
  c: Card,
  id: string,
  override?: string,
): Pick<PublishTask, 'assigneeId' | 'ownerType'> {
  if (override) return { assigneeId: override, ownerType: 'manual' }
  const a = account(d, id),
    policy = d.defaults.policy
  const ops = policy === 'OPS_CENTRALIZED' || (policy === 'BY_ACCOUNT' && a?.rule === 'ops')
  return {
    assigneeId: ops ? a?.opsId || '' : editor(c),
    ownerType: policy === 'BY_ACCOUNT' ? 'account_rule' : ops ? 'ops' : 'editor',
  }
}
export const routeValid = (d: DB, c: Card, ids = c.targets) =>
  ids.every((id) => eligible(d, routing(d, c, id, c.publisher).assigneeId, '发布'))
export const routeNames = (d: DB, c: Card, ids = c.targets) =>
  [...new Set(ids.map((id) => name(d, routing(d, c, id, c.publisher).assigneeId)))].join('、')

export function handoff(
  c: Card,
  t: PublishTask,
  to: string,
  me: Member,
  version = t.policyVersion,
  ownerType: PublishTask['ownerType'] = 'manual',
) {
  const repair = t.status === 'blocked' && t.blockedReason === '发布人待交接'
  if (
    !has(me, '管理') ||
    !to ||
    (!repair && !['pending', 'awaiting_receipt', 'platform_review'].includes(t.status))
  )
    throw Error('任务不可交接')
  if (repair) {
    const phase = publishingStep(c, t.accountId)?.phase
    t.status = phase === '审核中' ? 'platform_review' : phase ? 'awaiting_receipt' : 'pending'
    delete t.blockedReason
  }
  const from = t.assigneeId
  if (!repair && from === to && version === t.policyVersion) return
  log(c, me, '交接发布任务 · ' + t.accountId + ' · ' + from + ' → ' + to, 'task.handoff', {
    taskId: t.id,
    from,
    to,
  })
  Object.assign(t, {
    assigneeId: to,
    ownerType,
    policyVersion: version,
    updatedAt: new Date().toISOString(),
    rowVersion: t.rowVersion + 1,
  })
}
export function impact(d: DB) {
  return d.cards.flatMap((c) =>
    activeTasks(c)
      .filter((t) => t.status === 'pending')
      .map((t) => ({ c, t, ...routing(d, c, t.accountId) })),
  )
}
export function transferPending(d: DB, me: Member) {
  for (const { c, t, assigneeId, ownerType } of impact(d)) {
    if (!eligible(d, assigneeId, '发布')) throw Error('请先补齐对应账号的发布人')
    handoff(c, t, assigneeId, me, d.defaults.policyVersion, ownerType)
  }
}
export function grantMaster(c: Card, options: Partial<AssetGrant> = {}) {
  const v = master(c)
  if (!v || grantFor(c)) return
  c.grants.push({
    clipId: v.id,
    publicAllowed: true,
    adAllowed: false,
    allowRemix: false,
    shareAllowed: false,
    recommendedForAds: !!c.adReady,
    privacyChecked: !!c.complianceChecked,
    ...options,
  })
}
// A deterministic key makes independent legacy reads and repeated migrations identical.
export function ensureTasks(d: DB, c: Card, legacy = false, overrides: Record<string, string> = {}) {
  const v = master(c)
  if (!v || !activeCard(c)) return
  grantMaster(c)
  for (const id of new Set(c.targets)) {
    if (taskFor(c, id)) continue
    const r = receiptFor(c, id),
      step = publishingStep(c, id)
    const at = v.reviewedAt || step?.at || r?.at || v.when || ''
    const suffix = c.publishTasks.filter((t) => t.clipId === v.id && t.accountId === id).length
    const owner = legacy
      ? { assigneeId: c.publisher || editor(c), ownerType: 'legacy' as const }
      : routing(
          d,
          c,
          id,
          overrides[id] ||
            (!c.publishTasks.some((t) => t.clipId === v.id && t.status === 'published')
              ? c.publisher
              : undefined),
        )
    const t: PublishTask = {
      id: JSON.stringify([c.id, v.id, id, suffix]),
      cardId: c.id,
      clipId: v.id,
      accountId: id,
      ...owner,
      policyVersion: legacy ? 0 : d.defaults.policyVersion || 1,
      createdAt: at,
      updatedAt: at,
      rowVersion: 1,
      status: r
        ? 'published'
        : step?.phase === '审核中'
          ? 'platform_review'
          : step
            ? 'awaiting_receipt'
            : 'pending',
    }
    if (step) Object.assign(t, { submittedBy: step.by, submittedAt: step.at })
    if (r) {
      t.receiptId = r.id
      r.taskId = t.id
    } else if (
      !publicAllowed(c) ||
      !account(d, id)?.active ||
      c.receipts.some((x) => x.account === id && x.revision === v.rev && (!x.clipId || x.clipId === v.id))
    ) {
      t.status = 'blocked'
      t.blockedReason = '授权、账号或回执版本待确认'
    } else if (!eligible(d, t.assigneeId, '发布')) {
      t.status = 'blocked'
      t.blockedReason = '发布人待交接'
    }
    c.publishTasks.push(t)
  }
}
export function advance(
  d: DB,
  c: Card,
  id: string,
  m: Member,
  status: 'pending' | 'platform_review' | 'awaiting_receipt' | 'published',
  receiptId?: string,
) {
  const t = taskFor(c, id)
  if (!t || !canPublishTask(m, c, t) || !account(d, id)?.active) throw Error('账号任务或权限已变化')
  const at = new Date().toISOString()
  if (status === 'published' && !receiptId) throw Error('请提供有效回执')
  if (status === 'platform_review') Object.assign(t, { submittedBy: m.id, submittedAt: at })
  if (status === 'pending' && t.submittedBy) {
    log(c, m, '平台退回 · ' + id, 'task.returned', {
      taskId: t.id,
      submittedBy: t.submittedBy,
      submittedAt: t.submittedAt,
    })
    delete t.submittedBy
    delete t.submittedAt
  }
  Object.assign(t, { updatedAt: at, rowVersion: t.rowVersion + 1, status, receiptId })
  for (const link of d.media.links.filter((l) => l.taskId === t.id && l.status === 'reserved')) {
    if (status === 'published') Object.assign(link, { receiptId, status: 'bound' })
    if (status === 'pending') link.status = 'disabled'
  }
  return t.id
}
export function issueCode(d: DB, input: AcquisitionLink) {
  const t = d.cards.flatMap((c) => activeTasks(c)).find((t) => t.id === input.taskId)
  const r = d.cards
    .flatMap((c) => (publicAllowed(c) ? receiptsFor(c) : []))
    .find((r) => r.id === input.receiptId && r.availability === 'online')
  if (input.planId && !mayRestart(d, input.planId)) throw Error('计划已锁定或素材未获准投放')
  if (
    d.media.links.some((l) => l.code === input.code) ||
    (input.taskId && !t) ||
    (input.status === 'reserved'
      ? !t ||
        !['pending', 'awaiting_receipt', 'platform_review'].includes(t.status) ||
        !!input.receiptId ||
        !!input.planId
      : !r ||
        (t && r.taskId !== t.id) ||
        (input.planId && !d.media.creatives.some((x) => x.receiptId === r.id && x.planId === input.planId)))
  )
    throw Error('短码重复或绑定依据无效')
  d.media.links.push({ ...input, offerSnapshot: Object.freeze({ ...input.offerSnapshot }) })
}
export function lockRelated(d: DB, c: Card, clipId: string, reason: string, receiptId?: string) {
  const associated = d.media.creatives.filter(
    (x) => x.cardId === c.id && x.clipId === clipId && (!receiptId || x.receiptId === receiptId),
  )
  const plans = new Set(associated.map((x) => x.planId))
  for (const plan of d.media.plans)
    if (plans.has(plan.id)) {
      if (plan.status !== 'ended') plan.status = 'paused'
      if (!plan.restartLocked) {
        ;(plan.history ??= []).unshift({
          at: new Date().toISOString(),
          by: 'system',
          action: '素材失效，锁定重启',
        })
        plan.lockReason = reason
      }
      plan.restartLocked = true
    }
  const tasks = c.publishTasks.filter((t) => t.clipId === clipId && (!receiptId || t.receiptId === receiptId))
  for (const l of d.media.links)
    if (
      plans.has(l.planId || '') ||
      tasks.some((t) => l.taskId === t.id || (t.receiptId && t.receiptId === l.receiptId))
    )
      l.status = 'disabled'
}
export function mayRestart(d: DB, id: string) {
  const plan = d.media.plans.find((p) => p.id === id),
    refs = d.media.creatives.filter((x) => x.planId === id)
  return !!(
    plan &&
    !plan.restartLocked &&
    refs.length &&
    refs.every((ref) => {
      const c = d.cards.find((x) => x.id === ref.cardId)
      return (
        c &&
        adEligible(c) &&
        master(c)?.id === ref.clipId &&
        receiptsFor(c).some((r) => r.id === ref.receiptId && r.availability === 'online')
      )
    })
  )
}
export function revoke(
  d: DB,
  c: Card,
  me: Member,
  event: '撤回' | '禁投' | '取消' | '下架',
  reason: string,
  receiptId?: string,
) {
  const v = master(c),
    g = grantFor(c),
    at = new Date().toISOString()
  if (!v || !g || !activeCard(c) || !reason.trim() || !has(me, '管理')) throw Error('请核对权限、版本与原因')
  if (event === '下架') {
    const r = receiptsFor(c).find((r) => r.id === receiptId)
    if (!r) throw Error('发布回执已变化')
    r.availability = 'removed'
  } else {
    g.adAllowed = false
    g.reason = reason
    if (event !== '禁投')
      Object.assign(g, { publicAllowed: false, shareAllowed: false, allowRemix: false, revokedAt: at })
  }
  lockRelated(d, c, v.id, event + ' · ' + reason, event === '下架' ? receiptId : undefined)
  for (const t of activeTasks(c)) {
    if (event === '禁投' || (event === '下架' && t.receiptId !== receiptId)) continue
    Object.assign(t, {
      status: event === '下架' ? 'blocked' : 'canceled',
      blockedReason: reason,
      updatedAt: at,
      rowVersion: t.rowVersion + 1,
    })
  }
  if (event === '撤回') Object.assign(v, { withdrawnAt: at, withdrawnBy: me.id })
  if (event === '取消')
    Object.assign(c, { canceled: true, cancelReason: reason, canceledBy: me.id, canceledAt: at })
  log(c, me, '定稿 V' + v.rev + ' · ' + event + ' · ' + reason, 'grant.changed', { receiptId })
}
