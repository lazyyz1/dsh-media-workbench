import { type Card, type DB, master, account, uid } from '../model'
import { activeTasks, publicAllowed } from '../core/publishing'
import { safeText } from '../core/projection'
import { type Item } from './haitun'

export const sourceStore = 'xsj-attribution-bindings-v1'
export const snapshotStore = 'xsj-attribution-m1-v1'
export const planRef = (r: Item) => JSON.stringify([r.channel, r.id])
export const workRef = (c: Card) => JSON.stringify([c.id, master(c)?.id])
export type RouteKey = { card: string; clip: string; account: string; task: string }
export type Binding = RouteKey & {
  code: string
  title: string
  name: string
  rev: number
  since: string
  plan?: string
}
export function destinations(db: DB) {
  return db.cards.flatMap((c) =>
    !publicAllowed(c)
      ? []
      : activeTasks(c).flatMap((t) => {
          const a = account(db, t.accountId)
          if (!a?.active || a.channel !== '视频号' || t.status === 'blocked') return []
          return [
            {
              card: c.id,
              clip: t.clipId,
              account: a.id,
              task: t.id,
              title: c.title,
              name: a.name,
              rev: master(c)!.rev,
              ready: t.status === 'published',
            },
          ]
        }),
  )
}
export const bindingRef = (a: RouteKey, plan?: string) =>
  JSON.stringify([a.card, a.clip, a.account, a.task, plan || ''])
export function bindings(): Binding[] {
  const raw = JSON.parse(localStorage.getItem(sourceStore) || '[]')
  if (!Array.isArray(raw)) throw Error('渠道码读取失败')
  return raw
}
export function register(item: ReturnType<typeof destinations>[number], plan?: string) {
  const all = bindings(),
    id = bindingRef(item, plan)
  const existing = all.find((b) => bindingRef(b, b.plan) === id)
  if (existing) return existing
  const code = 'm_' + uid().replaceAll('-', '').slice(0, 15)
  if (all.some((b) => b.code === code)) throw Error('请再试一次')
  const b: Binding = {
    card: item.card,
    clip: item.clip,
    account: item.account,
    task: item.task,
    title: item.title,
    name: item.name,
    rev: item.rev,
    since: new Date().toISOString(),
    code,
    plan,
  }
  localStorage.setItem(sourceStore, JSON.stringify([...all, b]))
  return b
}
export function campaignURL(url: string, code: string) {
  let u: URL
  try {
    u = new URL(url.trim())
  } catch {
    return ''
  }
  if (
    u.origin !== 'https://work.weixin.qq.com' ||
    u.username ||
    u.password ||
    !/^\/ca\/[a-z0-9_-]+\/?$/i.test(u.pathname) ||
    u.search ||
    u.hash
  )
    return ''
  u.searchParams.set('customer_channel', code)
  return u.href
}

// 只读取销售侧生成的最小化投影，不接收 M1 的原始客户表、手机号或会话。
export type M1Event = {
  eventKey: string
  personKey: string
  relationKey: string
  kind: 'added' | 'profile_updated' | 're_added' | 'transfer'
  occurredAt: string
  first?: boolean
  addWay?: number
  stateCode?: string
  quality?: '有效' | '非目标' | '待核实'
}
export type Batch = { schema: 'xsj.m1.sources.v1'; asOf: string; events: M1Event[] }
export function parseBatch(s: string): Batch {
  if (s.length > 1500000) throw Error('每批上限 1.5 MB')
  let b: Batch
  try {
    b = JSON.parse(s)
  } catch {
    throw Error('请使用脱敏 JSON 快照')
  }
  if (
    b?.schema !== 'xsj.m1.sources.v1' ||
    !Array.isArray(b.events) ||
    b.events.length > 3000 ||
    !validTime(b.asOf)
  )
    throw Error('请使用 M1 来源快照 v1，单批最多 3000 条。')
  if (Date.parse(b.asOf) > Date.now() + 60000) throw Error('快照时间晚于当前时间')
  const map = new Map<string, M1Event>()
  for (const [i, x] of b.events.entries()) {
    const allowed = [
      'eventKey',
      'personKey',
      'relationKey',
      'kind',
      'occurredAt',
      'first',
      'addWay',
      'stateCode',
      'quality',
    ]
    if (
      !x ||
      Object.keys(x).some((k) => !allowed.includes(k)) ||
      ![x.eventKey, x.personKey, x.relationKey].every(
        (y) => typeof y === 'string' && /^[A-Za-z][\w-]{2,80}$/.test(y) && !/\d{11}/.test(y),
      ) ||
      !validTime(x.occurredAt) ||
      Date.parse(x.occurredAt) > Date.parse(b.asOf) ||
      !['added', 'profile_updated', 're_added', 'transfer'].includes(x.kind) ||
      (x.kind === 'added' && typeof x.first !== 'boolean') ||
      (x.addWay != null && (!Number.isInteger(x.addWay) || x.addWay < 0)) ||
      (x.first != null && typeof x.first !== 'boolean') ||
      (x.quality != null && !['有效', '非目标', '待核实'].includes(x.quality)) ||
      (x.stateCode != null &&
        (typeof x.stateCode !== 'string' ||
          !/^$|^m_[\w-]{1,45}$|^视频号:[^<>@\r\n]{1,48}$/.test(x.stateCode) ||
          safeText(x.stateCode) !== x.stateCode ||
          (/^视频号:/.test(x.stateCode) && /\d{7}/.test(x.stateCode))))
    )
      throw Error('第 ' + (i + 1) + ' 条不符合脱敏字段要求，请在销售侧移除身份信息并检查数据类型。')
    const row: M1Event = {
      eventKey: x.eventKey,
      personKey: x.personKey,
      relationKey: x.relationKey,
      kind: x.kind,
      occurredAt: x.occurredAt,
      first: x.first,
      addWay: x.addWay,
      stateCode: x.stateCode,
      quality: x.quality,
    }
    const prev = map.get(x.eventKey)
    if (prev && JSON.stringify(prev) !== JSON.stringify(row))
      throw Error('同一事件编号内容冲突，保留上一份数据')
    map.set(x.eventKey, row)
  }
  return { schema: b.schema, asOf: b.asOf, events: [...map.values()] }
}
function validTime(t: string) {
  return (
    typeof t === 'string' && /^\d{4}-\d\d-\d\dT.*(Z|[+-]\d\d:\d\d)$/.test(t) && Number.isFinite(Date.parse(t))
  )
}
export function snapshot(): Batch | undefined {
  const text = localStorage.getItem(snapshotStore)
  return text ? parseBatch(text) : undefined
}
export function storeBatch(b: Batch) {
  const prev = snapshot()
  if (prev && Date.parse(prev.asOf) >= Date.parse(b.asOf)) throw Error('时间未更新，不重复写入或覆盖新快照。')
  localStorage.setItem(snapshotStore, JSON.stringify(b))
}
const internal = (e: M1Event) => e.kind === 'transfer' || [201, 202].includes(e.addWay ?? 0)
export function attribute(batch: Batch, registry: Binding[]) {
  const rows = [...batch.events].sort((a, b) => Date.parse(a.occurredAt) - Date.parse(b.occurredAt))
  const people = new Map<string, M1Event[]>()
  let excluded = 0
  for (const e of rows) {
    if (internal(e) || e.kind === 're_added' || (e.kind === 'added' && !e.first)) {
      excluded++
      continue
    }
    const list = people.get(e.personKey) || []
    list.push(e)
    people.set(e.personKey, list)
  }
  const items = []
  for (const list of people.values()) {
    const firsts = list.filter((e) => e.kind === 'added' && e.first)
    if (!firsts.length) continue
    const first = firsts[0]
    const scope = list.filter(
      (e) => e.relationKey === first.relationKey && Date.parse(e.occurredAt) >= Date.parse(first.occurredAt),
    )
    const ambiguous = new Set(firsts.map((f) => f.relationKey)).size > 1
    const codes = [...new Set(scope.map((e) => e.stateCode || '').filter((code) => code.startsWith('m_')))]
    const accounts = [
      ...new Set(
        scope
          .map((e) => e.stateCode || '')
          .filter((code) => code.startsWith('视频号:'))
          .map((x) => x.slice(4)),
      ),
    ]
    const match = registry.filter(
      (b) => b.code === codes[0] && Date.parse(b.since) <= Date.parse(first.occurredAt),
    )
    const bind = !ambiguous && codes.length === 1 && match.length === 1 ? match[0] : undefined
    const quality = ambiguous ? '待核实' : [...scope].reverse().find((e) => e.quality)?.quality || '待核实'
    const acct = !ambiguous && accounts.length === 1 ? accounts[0] : undefined
    const why =
      ambiguous || codes.length > 1 || match.length > 1
        ? '来源冲突'
        : codes.length && !bind
          ? '渠道码未匹配'
          : acct
            ? '只有视频号信息'
            : '没有作品标识'
    items.push({
      id: first.personKey,
      when: first.occurredAt,
      bind,
      acct: bind?.name || acct,
      quality,
      why: bind ? (bind.plan ? '计划专属码' : '作品专属码') : why,
      code: bind?.code,
    })
  }
  return { items, excluded }
}
export type Lead = ReturnType<typeof attribute>['items'][number]
export function sandbox(db: DB) {
  const dest = destinations(db)
    .filter((d) => d.ready)
    .slice(0, 3)
  const reg: Binding[] = dest.map((d, i) => ({
    ...d,
    since: '2026-01-01T00:00:00+08:00',
    code: 'm_example' + (i + 1),
  }))
  const now = Date.now(),
    mock = (i: number, code: string, quality: M1Event['quality'], delta = 0): M1Event => ({
      eventKey: 'evt_' + i + '_' + delta,
      personKey: 'guest_' + i,
      relationKey: 'rel_' + i,
      kind: delta ? 'profile_updated' : 'added',
      occurredAt: new Date(now - (23 - i) * 3600000 + delta * 60000).toISOString(),
      first: true,
      stateCode: code,
      quality,
    })
  const events: M1Event[] = [
    mock(1, 'm_example1', '有效'),
    mock(2, '视频号:山石教培', '待核实'),
    mock(2, 'm_example1', '有效', 15),
    mock(3, 'm_example2', '非目标'),
    mock(4, 'm_example2', '有效'),
    mock(5, 'm_example3', '待核实'),
    mock(6, '视频号:示例校区', '待核实'),
    mock(7, '视频号:示例校区', '有效'),
    mock(8, '', '待核实'),
    { ...mock(9, 'm_example2', '有效'), kind: 'transfer', addWay: 201 },
    { ...mock(10, 'm_example1', '有效'), kind: 're_added' },
  ]
  return { reg, batch: { schema: 'xsj.m1.sources.v1' as const, asOf: new Date(now).toISOString(), events } }
}
