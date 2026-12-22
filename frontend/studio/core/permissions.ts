import {
  type Card,
  type DB,
  type Member,
  type Right,
  type Comment,
  type Clip,
  type Receipt,
  editor,
  has,
  writer,
  activeCard,
  pendingRaw,
  rawOwner,
  stage,
  latest,
  liveNotes,
  master,
  unposted,
  account,
  canPublish,
  overdue,
} from './model'
import { taskFor } from './publishing'
import type { Capability } from './entities'
export const capable = (m: Member, right: Capability) => !!m.capabilities?.includes(right)
export const opsAccess = (m: Member) => !!m.capabilities?.length
export const productionAccess = (m: Member) => !opsAccess(m) || m.rights.some((r) => r !== '发布')
export const boardAccess = (m: Member) => opsAccess(m) && (m.boss || has(m, '管理'))
export const manages = (m: Member) => !!m.boss || has(m, '管理')
export const canCancel = (c: Card, m: Member) =>
  activeCard(c) &&
  !c.receipts.length &&
  !c.publishing?.length &&
  stage(c) !== '已发布' &&
  (manages(m) || (!c.approved && c.author === m.id && has(m, '交稿')))
export const canRestore = (c: Card, m: Member) =>
  (!!c.canceled && manages(m) && !c.grants?.some((g) => g.revokedAt)) ||
  (!!c.rejected &&
    (manages(m) || (writer(c) === m.id && has(m, '交稿')) || (c.reviewer === m.id && has(m, '审稿'))))
export const canRevise = (c: Card, m: Member) =>
  activeCard(c) &&
  ['待拍摄', '剪辑中'].includes(stage(c)) &&
  (manages(m) || (m.id === c.reviewer && has(m, '审稿')))
export const canRaw = (c: Card, m: Member) =>
  activeCard(c) &&
  stage(c) === '剪辑中' &&
  has(m, '拍摄') &&
  (pendingRaw(c) ? rawOwner(c) === m.id : m.id === (c.worker || rawOwner(c)))
export const canShoot = (c: Card, m: Member) =>
  activeCard(c) && stage(c) === '待拍摄' && m.id === c.worker && has(m, '拍摄')
export const canBook = (c: Card, m: Member) =>
  activeCard(c) && stage(c) === '待拍摄' && (manages(m) || canShoot(c, m))
export const cuts = (c: Card, m: Member) =>
  activeCard(c) && editor(c) === m.id && has(m, '剪辑') && !!c.raw && m.id !== c.judge && m.id !== c.worker && (!!c.clips.length || (c.acceptedBy===m.id && !!c.acceptedAt))
export const canReplace = (c: Card, m: Member) => cuts(c, m) && stage(c) === '待审片' && !latest(c)?.decision
export const canWithdrawClip = (c: Card, m: Member) =>
  canReplace(c, m) && !liveNotes(latest(c)!).length && !latest(c)?.reason
export const canDeliver = (c: Card, m: Member) =>
  cuts(c, m) && (stage(c) === '剪辑中' || (canReplace(c, m) && !canWithdrawClip(c, m)))
export function canComment(c: Card, m: Member, v: Clip) {
  const card=(c as any).workbench
  if (card) return activeCard(c) && !!v && has(m,'审片') && card.latestCut?.cutVersionId===v.id &&
    card.latestCut.rawBindingStatus==='current' && card.allowedActions.includes('review.note') &&
    !v.withdrawnAt && !v.supersededBy
  return (
    activeCard(c) &&
    !!c.raw &&
    c.approved &&
    c.judge === m.id &&
    has(m, '审片') &&
    editor(c) !== m.id &&
    v.by !== m.id &&
    latest(c)?.id === v.id &&
    !v.withdrawnAt &&
    !v.supersededBy &&
    (!v.decision || (v.kind === '初剪' && v.decision === '已看'))
  )
}
export const canDecide = (c: Card, m: Member, v: Clip) => canComment(c, m, v) && !v.decision
export const canFinalReview = (c: Card, m: Member) => stage(c) === '待审片' && canDecide(c, m, latest(c)!)
const atVersion = (c: Card, v: Clip, n: Comment) =>
  !n.withdrawnAt &&
  (!n.cardId || n.cardId === c.id) &&
  (!n.clipId || n.clipId === v.id) &&
  n.rev === v.rev &&
  v.notes.includes(n)
export const canWithdrawComment = (c: Card, m: Member, v: Clip, n: Comment) =>
  canDecide(c, m, v) && atVersion(c, v, n) && n.authorId === m.id && !n.done && !n.reply
export const canResolveComment = (c: Card, m: Member, v: Clip, n: Comment) =>
  cuts(c, m) &&
  stage(c) === '剪辑中' &&
  latest(c)?.id === v.id &&
  !v.withdrawnAt &&
  !v.supersededBy &&
  (v.kind === '初剪' || v.decision === '需修改') &&
  atVersion(c, v, n)
export const canCorrect = (c: Card, m: Member, r: Receipt) =>
  activeCard(c) && (manages(m) || (r.by === m.id && has(m, '发布')))
export const canExtend = (c: Card, m: Member) =>
  activeCard(c) && stage(c) === '已发布' && (manages(m) || canPublish(m, c))
export function queueFor(d: DB, m: Member) {
  const priority = (c: Card) => Number(overdue(c)) * 2 + Number(!!c.urgent)
  return d.cards
    .filter((c) => canFinalReview(c, m))
    .sort(
      (a, b) =>
        priority(b) - priority(a) ||
        (a.due || '9999').localeCompare(b.due || '9999') ||
        latest(a)!.when.localeCompare(latest(b)!.when) ||
        a.id.localeCompare(b.id),
    )
    .map((c) => ({ cardId: c.id, clipId: latest(c)!.id }))
}
export type Conflict = { cardId?: string; role?: string; accountId?: string; message: string }
export function responsibilities(d: DB, c: Card) {
  const issues: Conflict[] = []
  const need = (id: string, role: string, r?: Right) => {
    if (!d.members.some((m) => m.id === id && (r ? has(m, r) : m.rights.length)))
      issues.push({ cardId: c.id, role, message: '请先交接' + role })
  }
  const s = stage(c)
  if (!activeCard(c) || s === '已发布') return issues
  if (c.worker && c.worker === editor(c)) issues.push({cardId:c.id,role:'剪辑人',message:'拍摄和剪辑需要分别指派'})
  if (!c.approved) {
    need(writer(c), '交稿人', '交稿')
    need(c.reviewer, '审稿人', '审稿')
  } else if (s === '待发布') {
    for (const id of unposted(c)) {
      const t = taskFor(c, id)
      if (t?.status === 'blocked') continue
      need(t?.assigneeId || '', '发布人', '发布')
      if (!account(d, id)?.active)
        issues.push({
          cardId: c.id,
          role: '发布账号',
          accountId: id,
          message: '请先回填作品链接或保持账号启用',
        })
    }
  } else {
    if (pendingRaw(c)) need(rawOwner(c), '待补责任人', '拍摄')
    if (s === '待拍摄') need(c.worker, '拍摄人', '拍摄')
    need(editor(c), '剪辑人', '剪辑')
    need(c.judge, '审片人', '审片')
    if (editor(c) === c.judge || latest(c)?.by === c.judge)
      issues.push({ cardId: c.id, role: '审片人', message: '请让另一位成员负责审片' })
  }
  if (!master(c) && c.publisher && d.defaults.policy === 'FOLLOW_EDITOR') need(c.publisher, '发布人', '发布')
  return issues
}
