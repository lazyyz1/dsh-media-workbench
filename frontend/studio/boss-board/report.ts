import { type Operation } from '../ads-ops/operationLog'
import {
  type DB,
  type Card,
  activeCard,
  master,
  receiptsFor,
  pastSlot,
  overdue,
  owners,
  label,
  stage,
  name,
  timecode,
  stages,
} from '../model'
import { type Days, type Item, avg, today } from '../ads-ops/haitun'
import { type Lead, type Batch, type Binding, attribute, planRef, workRef } from '../ads-ops/trace'
import { valid } from '../PlanView'
import { roleName } from '../Roles'
export type Range = '今天' | '本周' | '本月'

const offset = 8 * 3600000
const isoDay = (ms: number) => new Date(ms + offset).toISOString().slice(0, 10)
export function businessDate(t?: string) {
  if (!t) return ''
  const ms = parseTime(t)
  return Number.isFinite(ms) ? isoDay(ms) : ''
}
export const md = (s: string) => s.slice(5, 10).replace('-', '/')
export const clockCN = (s?: string) =>
  s
    ? new Date(parseTime(s)).toLocaleTimeString('zh-CN', {
        timeZone: 'Asia/Shanghai',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      })
    : ''
export const lastUpdate = (s?: string) => (s ? md(businessDate(s)) + ' ' + clockCN(s) : '暂无记录')
export function dateList(range: Range, now = today()) {
  const end = now
  const ms = Date.parse(end + 'T00:00:00Z')
  const span =
    range === '本周' ? ((new Date(ms).getUTCDay() + 6) % 7) + 1 : range === '本月' ? +end.slice(-2) : 1
  return Array.from({ length: span }, (_, i) =>
    new Date(ms - (span - 1 - i) * 86400000).toISOString().slice(0, 10),
  )
}

function parseTime(t: string) {
  const raw = t.trim().replace(' ', 'T')
  return Date.parse(/[Zz]|[+-]\d\d:?\d\d$/.test(raw) ? raw : raw + '+08:00')
}
export function summarize(days: Days, dates: string[]) {
  const daily = dates.flatMap((key) => (days[key]?.summary ? [days[key].summary!] : []))
  const total = (field: 'adds' | 'spend' | 'visitors' | 'clicks' | 'views' | 'cash' | 'beans') =>
    !daily.length || daily.some((s) => s[field] == null)
      ? undefined
      : daily.reduce((a, s) => a + s[field]!, 0)
  const spend = total('spend'),
    adds = total('adds'),
    visitors = total('visitors')
  const cost =
    daily.length === 1 ? avg(daily[0]) : adds && spend != null ? Math.round(spend / adds) : undefined
  const valid = dates.filter((d) => days[d]?.summary)
  const last = valid.at(-1),
    current = last ? days[last] : undefined
  // 跨日用同投放号和计划编号的最后一份累计值，绝不把累计值加到日报。
  const distinct = new Map<string, Item>()
  for (const d of dates) for (const r of days[d]?.plans || []) distinct.set(planRef(r), r)
  const plans = [...distinct.values()].sort((a, b) => b.amount - a.amount)
  return {
    spend,
    adds,
    cost,
    visitors,
    views: total('views'),
    clicks: total('clicks'),
    cash: total('cash'),
    beans: total('beans'),
    sample: dates.some((d) => days[d]?.sample),
    last,
    updated: current?.saved,
    latestDetail: dates
      .map((k) => days[k]?.loaded)
      .filter(Boolean)
      .at(-1),
    plans,
    coverage: daily.length,
    gaps: dates.filter((k) => !days[k]?.summary),
  }
}
export const salesStats = (people: Lead[]) => ({
  total: people.length,
  matched: people.filter((l) => l.bind).length,
  account: people.filter((l) => !l.bind && l.acct).length,
  unknown: people.filter((l) => !l.bind && !l.acct).length,
  good: people.filter((l) => l.quality === '有效').length,
  bad: people.filter((l) => l.quality === '非目标').length,
  waiting: people.filter((l) => l.quality === '待核实').length,
})

export type Action =
  | Operation['action']
  | '临时拍摄'
  | '已有原片'
  | '提稿'
  | '改稿'
  | '审稿'
  | '排期'
  | '交原片'
  | '初剪'
  | '精剪'
  | '审片'
  | '定稿'
  | '批注'
  | '处理批注'
  | '发布'
  | '回填'
  | '复盘'
  | '拆解'
  | '投放反馈'
  | '导入数据'
  | '巡检'
  | '更正链接'
  | '撤稿'
  | '转选题'
export type Activity = {
  time: string
  who: string
  person: string
  card: string
  title: string
  action: Action
  detail: string
}
export const distinct = (events: Activity[]) => new Set(events.map((e) => e.card).filter(Boolean)).size
export const breakdown = (events: Activity[]) => {
  const m = new Map<Action, number>()
  for (const e of events) m.set(e.action, (m.get(e.action) ?? 0) + 1)
  return [...m].map(([a, num]) => a + ' ' + num)
}
export function records(db: DB, withOps: boolean, audit: Operation[]) {
  const result: Activity[] = []
  const identity = (id?: string, legacy?: string) => {
    if (id) return id
    const match = db.members.filter((m) => m.name === legacy)
    return match.length === 1 ? match[0].id : ''
  }
  const add = (c: Card | undefined, action: Action, t?: string, id?: string, detail = '', alt = '') => {
    if (!t || !businessDate(t)) return
    result.push({
      time: t,
      who: id || '',
      person: db.members.find((m) => m.id === id)?.name || '未记录人员',
      card: c?.id || '',
      title: c?.title || alt,
      action,
      detail,
    })
  }
  for (const c of db.cards) {
    const log = c.history,
      actor = (r: Card['history'][number]) => identity(r.actorId, r.who)
    const direct = log.find((r) => /^(临时拍摄|已有原片)，/.test(r.what))
    if (direct)
      add(c, direct.what.startsWith('临时') ? '临时拍摄' : '已有原片', direct.when, actor(direct), '直接派单')
    for (const r of c.scriptVersions)
      if (r.at && (!direct || r.revision !== 1))
        add(c, r.revision === 1 ? '提稿' : '改稿', r.at, r.by, '第 ' + r.revision + ' 稿')
    if (!c.scriptVersions.some((r) => r.at && r.revision === 1)) {
      const v = log.find((r) => /^(导入稿件|提交给 .*审稿|运营提交|稿件通过)/.test(r.what))
      if (v) add(c, '提稿', v.when, actor(v))
    }
    for (const r of log) {
      const who = actor(r)
      if (/^(审稿通过|通过并派给|稿件通过|退改|退回改稿|退回修改|未采用|不通过|不采用)/.test(r.what)) {
        const ok = r.what.includes('通过') && !r.what.startsWith('不')
        add(c, '审稿', r.when, who, ok ? '通过并派单' : r.what.split(' · ')[0].slice(0, 6))
        if (r.what.startsWith('通过并派给') && r.what.includes(' · '))
          add(c, '排期', r.when, who, '审稿时已安排拍摄')
      }
      if (/^(安排拍摄|同场连拍|原拍摄时间改为)/.test(r.what))
        add(
          c,
          '排期',
          r.when,
          who,
          r.what.startsWith('原拍摄') ? '取消原排期' : r.what.startsWith('同场') ? '同场连拍' : '安排拍摄',
        )
      if (r.type === 'card.canceled') add(c, '撤稿', r.when, who)
      if (r.type === 'publication.updated') add(c, '更正链接', r.when, who)
      if (withOps && r.type === 'breakdown.saved') add(c, '拆解', r.when, who)
      if (withOps && r.type === 'retro.saved') add(c, '复盘', r.when, who)
      if (withOps && r.what.startsWith('由投手建议转为选题')) add(c, '转选题', r.when, who, '采纳投手建议')
    }
    const raw = log.find((r) => r.type === 'raw.provided' || r.what.startsWith('登记原片'))
    if (c.rawProvidedAt || raw)
      add(
        c,
        '交原片',
        c.rawProvidedAt || raw?.when,
        c.rawProvidedBy || (raw ? actor(raw) : ''),
        '已提交云盘链接',
      )
    for (const v of c.clips) {
      const ver = 'V' + v.rev
      if (!v.withdrawnAt) add(c, v.kind, v.when, v.by, ver + (v.supersededBy ? ' · 已替换' : ''))
      if (v.decision && v.reviewedAt)
        add(
          c,
          v.decision === '通过' && v.kind === '精剪' ? '定稿' : '审片',
          v.reviewedAt,
          v.reviewedBy,
          v.kind + ' ' + ver + ' · ' + v.decision,
        )
      else if (v.decision === '通过' && master(c)?.id === v.id) {
        const passed = log.find((r) => /^精剪( V\d+ )?通过/.test(r.what))
        if (passed) add(c, '定稿', passed.when, v.reviewedBy || actor(passed), '精剪 ' + ver + ' 通过')
      }
      for (const n of v.notes.filter((n) => !n.withdrawnAt)) {
        const at = v.kind + ' ' + ver + ' · ' + (n.scope === 'all' ? '整片' : timecode(n.at))
        add(c, '批注', n.created || n.time, identity(n.authorId, n.who), at)
        if (n.doneAt) add(c, '处理批注', n.doneAt, n.doneBy, at)
      }
    }
    for (const r of receiptsFor(c)) {
      const different = r.confirmedAt && businessDate(r.confirmedAt) !== businessDate(r.at)
      add(
        c,
        '发布',
        r.at,
        r.operator || r.by,
        r.platform + ' · ' + r.name + (r.availability === 'removed' ? ' · 已下架' : ''),
      )
      if (different || (r.by !== r.operator && r.operator))
        add(c, '回填', r.confirmedAt, r.by, r.platform + ' · ' + r.name)
    }
    if (withOps && !log.some((r) => r.type === 'retro.saved')) {
      const retro = db.media.retros.find((r) => r.cardId === c.id && r.clipId === master(c)?.id) || c.retro
      if (retro?.updatedAt) add(c, '复盘', retro.updatedAt, retro.updatedBy, '更新作品复盘')
    }
  }
  if (withOps) {
    for (const op of audit)
      add(
        db.cards.find((c) => c.id === op.card),
        op.action,
        op.time,
        op.actor,
        '',
        op.title,
      )
    for (const f of db.media.adFeedback || [])
      add(
        db.cards.find((c) => c.id === f.cardId),
        '投放反馈',
        f.at,
        f.by,
        f.action,
        f.title,
      )
    for (const r of db.media.imports || [])
      add(undefined, '导入数据', r.at, r.by, '接收 ' + r.accepted + ' 条', r.type)
    for (const r of db.media.patrolRecords || []) {
      const session = db.media.patrols.find((s) => s.id === r.sessionId)
      add(undefined, '巡检', r.checkedAt, session?.ownerId, '已检查投放计划', '计划巡检')
    }
  }
  // 旧时间戳精度仅到分钟。相同时间点按交接顺序排，保留真实记录时间。
  const order: Action[] = [
    '提稿',
    '改稿',
    '临时拍摄',
    '已有原片',
    '审稿',
    '排期',
    '交原片',
    '初剪',
    '精剪',
    '批注',
    '处理批注',
    '审片',
    '定稿',
    '发布',
    '回填',
    '复盘',
    '拆解',
  ]
  return result.sort(
    (a, b) => parseTime(b.time) - parseTime(a.time) || order.indexOf(b.action) - order.indexOf(a.action),
  )
}

type Input = {
  dates: string[]
  db: DB
  days?: Days
  links: Record<string, string>
  sales?: { batch: Batch; registry: Binding[] }
  salesError?: boolean
  withOps: boolean
  withFunds: boolean
  audit: Operation[]
}
export function report({ dates, db, days, links, sales, salesError, withOps, withFunds, audit }: Input) {
  const inside = (t: string) => dates.includes(businessDate(t))
  const history = records(db, withOps, audit)
  const events = history.filter((e) => inside(e.time))
  const ads = withFunds ? summarize(days || {}, dates) : undefined
  const leads =
    withOps && sales && businessDate(sales.batch.asOf) >= dates[0]
      ? attribute(sales.batch, sales.registry).items.filter((p) => inside(p.when))
      : undefined
  const cards = db.cards.map((c) => {
    const all = history.filter((e) => e.card === c.id)
    const period = events.filter((e) => e.card === c.id)
    const ownersNow = owners(db, c).filter(Boolean)
    const posts = receiptsFor(c).map((r) => {
      const row =
        withOps && r.id
          ? db.media.organic
              .filter((o) => o.receiptId === r.id)
              .sort((a, b) => parseTime(b.observedAt) - parseTime(a.observedAt))[0]
          : undefined
      return {
        platform: r.platform,
        name: r.name,
        at: r.at,
        by: name(db, r.operator || r.by),
        plays: row?.plays,
        observedAt: row?.observedAt,
        likes: row?.likes,
        shares: row?.shares,
        comments: row?.comments,
      }
    })
    const retro = withOps
      ? db.media.retros.find((r) => r.cardId === c.id && r.clipId === master(c)?.id)
      : undefined
    const people = leads?.filter((x) => x.bind?.card === c.id && x.bind.clip === master(c)?.id)
    const pending = activeCard(c) && stage(c) !== '已发布'
    const late = pending && overdue(c),
      missed = pending && pastSlot(c)
    return {
      id: c.id,
      title: c.title,
      serial: c.serialNo,
      ip: c.ip,
      status: label(c),
      stage: stage(c),
      pending,
      slot: c.slot,
      due: c.due,
      urgent: c.urgent,
      late,
      missed,
      active: activeCard(c),
      all,
      period,
      posts,
      ownersNow,
      handler: ownersNow.map((id) => name(db, id)).join('、') || (pending ? '待指定' : ''),
      next: late ? '已过交付时间' : missed ? '拍摄时间已过，未交原片' : c.urgent && pending ? '加急' : '',
      review: retro && {
        verdict: retro.verdict,
        summary: retro.oneLineSummary,
        at: retro.updatedAt,
        by: retro.updatedBy ? name(db, retro.updatedBy) : '',
      },
      sales: people?.length ? salesStats(people) : undefined,
    }
  })
  const pending = cards
    .filter((c) => c.pending)
    .sort(
      (a, b) =>
        Number(b.late) - Number(a.late) ||
        Number(b.missed) - Number(a.missed) ||
        Number(!!b.urgent) - Number(!!a.urgent) ||
        (a.due || 'z').localeCompare(b.due || 'z'),
    )
  const team = db.members
    .map((m) => {
      const mine = events.filter((e) => e.who === m.id)
      return {
        id: m.id,
        name: m.name,
        role: roleName(m),
        events: mine,
        count: distinct(mine),
        tasks: pending.filter((c) => c.ownersNow.includes(m.id)),
      }
    })
    .filter((m, i) => m.events.length || m.tasks.length || db.members[i].rights.length)
  const stagesNow = stages
    .slice(0, -1)
    .map((stage) => ({ stage, items: pending.filter((c) => c.stage === stage) }))
  const works = cards
    .filter((c) => c.period.length)
    .sort((a, b) => parseTime(b.period[0].time) - parseTime(a.period[0].time))
  const posts = events.filter((e) => e.action === '发布')
  const approved = events.filter((e) => e.action === '定稿')
  const passed = works.filter((w) => w.period.some((e) => e.action === '定稿'))
  const plans = (ads?.plans || []).map((plan) => {
    const c = db.cards.find((c) => valid(c) && workRef(c) === links[planRef(plan)])
    return { plan, card: c?.id }
  })
  return {
    dates,
    history,
    events,
    cards,
    works,
    approved,
    passed,
    pending,
    team,
    stagesNow,
    posts,
    ads,
    plans,
    adError: withFunds && !days,
    withOps,
    sales: leads ? salesStats(leads) : undefined,
    asOf: withOps ? sales?.batch.asOf : undefined,
    salesError,
  }
}
export type Report = ReturnType<typeof report>
export type Work = Report['cards'][number]
