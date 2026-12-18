import {
  type Card,
  type DB,
  type Member,
  stage,
  activeCard,
  normalizeIP,
  name,
  uid,
  log,
  now,
  editor,
  has,
} from './model'
import {planConflict} from './productionSchedule'
import { canShoot, canBook, canRaw } from './permissions'
import { parseRawShare } from './cloudUtils'
export const occupiesSlot = (c: Card) => activeCard(c) && stage(c) === '待拍摄' && !!c.slot
const sameMinute = (a: Card, b: Card) => a.slot.slice(0, 16) === b.slot.slice(0, 16)
export function compatible(a: Card, b: Card) {
  return (
    occupiesSlot(a) &&
    occupiesSlot(b) &&
    !!normalizeIP(a.ip) &&
    normalizeIP(a.ip) === normalizeIP(b.ip) &&
    a.worker === b.worker &&
    sameMinute(a, b) &&
    normalizeIP(a.place) === normalizeIP(b.place)
  )
}
export function collision(d: DB, c: Card) {
  if (!occupiesSlot(c)) return
  return d.cards.find(
    (x) =>
      x.id !== c.id &&
      occupiesSlot(x) &&
      sameMinute(c, x) &&
      (x.worker === c.worker || (normalizeIP(c.ip) && normalizeIP(c.ip) === normalizeIP(x.ip))) &&
      !(c.shootGroupId && x.shootGroupId === c.shootGroupId && compatible(c, x)),
  )
}
export function clash(d: DB, c: Card) {
  const x = collision(d, c)
  return x
    ? (x.worker === c.worker ? name(d, c.worker) : '出镜人 ' + c.ip) +
        ' 在这个时间已安排《' +
        x.title +
        '》，请换一个时间。'
    : ''
}
export const groupOf = (d: DB, c: Card) =>
  d.cards.filter((x) => c.shootGroupId && x.shootGroupId === c.shootGroupId && compatible(c, x))
export function arrange(
  d: DB,
  rows: Card[],
  m: Member,
  slot: string,
  place: string,
  join = false,
  whole = false,
) {
  if (!rows.length || !slot) throw Error('请选择拍摄时间')
  const first = rows[0]
  if (whole && groupOf(d, first).length !== rows.length) throw Error('场次已变化，请重新选择')
  const group = rows.length > 1 ? (whole ? first.shootGroupId : uid()) : undefined
  for (const c of rows) {
    if (!canBook(c, m) || (!whole && group && c.slot)) throw Error('排期或权限已变化，请重新选择')
    Object.assign(c, { slot, place: place.trim(), shootGroupId: group })
  }
  if (group && !rows.every((x) => compatible(first, x)))
    throw Error('同场需要相同的非空出镜人、拍摄人、时间和地点')
  if (join) {
    const other = collision(d, first)
    if (!other || !compatible(first, other) || !canBook(other, m)) throw Error('场次不匹配，请重新核对')
    first.shootGroupId = other.shootGroupId || uid()
    if (!other.shootGroupId) {
      other.shootGroupId = first.shootGroupId
      log(other, m, '同场连拍 · ' + first.title)
    }
  }
  for (const c of rows) {
    const issue = clash(d, c) || planConflict(d,c)
    if (issue) throw Error(issue)
    log(c, m, (c.shootGroupId ? '同场连拍 ' : '安排拍摄 ') + slot.replace('T', ' ') + ' ' + c.place)
  }
}
export function provideRaw(c: Card, m: Member, text: string, memo?:string) {
  // Existing footage is attached during initial creation by the authorized intake reviewer.
  const direct =
    !c.worker &&
    !c.raw &&
    !c.rawPending &&
    !c.clips.length &&
    c.approved &&
    c.author === m.id &&
    c.reviewer === m.id &&
    has(m, '交稿') &&
    has(m, '审稿')
  if (!direct && !canShoot(c, m) && !canRaw(c, m)) throw Error('请核对拍摄或补链权限')
  if(!editor(c) || editor(c)===m.id || editor(c)===c.worker) throw Error('请先指定另一位剪辑人')
  const share = parseRawShare(text)
  if (!share) throw Error('请只贴一条有效的 HTTPS 云盘分享链接')
  const from = c.raw
  if (from) c.rawChangedAt = now()
  Object.assign(c, {
    raw: share.url,
    acceptedAt:undefined,acceptedBy:undefined,linkIssue:undefined,
    footageMemo: memo?.trim().slice(0,300) || c.footageMemo || '',
    shootingRevision:c.shootingRevision||c.revision,
    rawNote: share.code,
    rawPending: false,
    rawProvidedBy: from ? c.rawProvidedBy || c.worker : m.id,
    rawProvidedAt: from ? c.rawProvidedAt : now(),
  })
  log(c, m, from ? '更正原片链接' : '已交原片，等待剪辑接收', from ? 'raw.updated' : 'raw.provided', {
    from,
    to: c.raw,
    editor: editor(c),
  })
}
export function receiveFootage(c:Card,m:Member,issue='') {
  if(!activeCard(c)||!c.approved||stage(c)!=='剪辑中'||!c.raw||c.clips.length||m.id!==editor(c)||m.id===c.worker||!has(m,'剪辑')||c.acceptedAt) throw Error('请刷新后核对原片和剪辑人')
  if(issue.trim()) {
    const owner=c.worker||c.rawOwnerId
    if(!owner||owner===m.id)throw Error('请先指定交片的拍摄人')
    c.linkIssue=issue.trim().slice(0,150)
    c.rawPending=true
    c.rawOwnerId=owner
    c.raw=''
    c.rawNote=''
    log(c,m,'请拍摄补链接 · '+c.linkIssue,'raw.returned')
    return
  }
  c.acceptedAt=now()
  c.acceptedBy=m.id
  log(c,m,'原片已接收，开始剪辑','raw.accepted')
}
export function deliverBatch(rows: Card[], m: Member, text: string) {
  const first = rows[0]
  if (
    !first?.shootGroupId ||
    rows.some((c) => !canShoot(c, m) || !compatible(c, first) || c.shootGroupId !== first.shootGroupId)
  )
    throw Error('场次或拍摄权限已变化，请重新选择')
  rows.forEach((c) => provideRaw(c, m, text))
}
