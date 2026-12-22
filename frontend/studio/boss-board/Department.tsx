import {saved,remember} from '../storage'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  IconArrowUpRight,
  IconChartBar,
  IconMoon,
  IconSun,
  IconX,
  IconChevronRight,
  IconChevronLeft,
  IconCircleCheck,
  IconMovie,
  IconSend,
  IconCoins,
  IconUserCheck,
  IconInfoCircle,
  IconRefresh,
  IconChevronDown,
  IconArrowRight,
  IconUsers,
  IconClockHour4,
} from '@tabler/icons-react'
import type { DB, Member } from '../model'
import { capable } from '../permissions'
import { readLinks } from '../PlanView'
import { readDays, count, yuan } from '../ads-ops/haitun'
import { snapshot, bindings, planRef } from '../ads-ops/trace'
import { operations } from '../ads-ops/operationLog'
import {
  type Activity,
  type Report,
  type Range,
  type Work,
  type Action,
  dateList,
  md,
  lastUpdate,
  clockCN,
  businessDate,
  distinct,
  breakdown,
  report,
} from './report'
import './department.css'

function readPreview(db: DB, me: Member, dates: string[]) {
  const withOps = capable(me, '运营复盘'),
    withFunds = capable(me, '资金查看')
  let sales,
    days,
    salesError = false
  if (withOps)
    try {
      const batch = snapshot()
      if (batch) sales = { batch, registry: bindings() }
    } catch {
      salesError = true
    }
  if (withFunds)
    try {
      days = readDays()
    } catch {}
  return report({
    dates,
    db,
    days,
    links: withFunds ? readLinks() : {},
    sales,
    salesError,
    withOps,
    withFunds,
    audit: withOps ? operations() : [],
  })
}

// 外层只是本机预览。挂载后周期、刷新与主题由 Harness 主看板提供。
export function Department({ db, me, home }: { db: DB; me: Member; home: () => void }) {
  const [range, choose] = useState<Range>(() => {
      try {
        const r = saved('xsj-department-period')
        if (r === '本月' || r === '今天') return r
      } catch {}
      return '本周'
    }),
    [dark, theme] = useState(false),
    [, bump] = useState(0)
  useEffect(() => {
    function sync() {
      bump((n) => n + 1)
    }
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  }, [])
  const dates = dateList(range)
  const data = readPreview(db, me, dates)
  return (
    <div className={'nm-board' + (dark ? ' nm-dark' : '')}>
      <div className="nm-top">
        <div className="nm-width nm-head">
          <strong>
            <i>
              <IconChartBar size={19} stroke={2.4} />
            </i>
            老板看板
          </strong>
          <b>新媒体部</b>
          <span className="nm-preview">部门预览</span>
          <div className="nm-control">
            <div className="nm-switch">
              {(['今天', '本周', '本月'] as Range[]).map((r) => (
                <button
                  key={r}
                  aria-pressed={r === range}
                  onClick={() => {
                    choose(r)
                    try {
                      remember('xsj-department-period', r)
                    } catch {}
                  }}
                >
                  {r}
                </button>
              ))}
            </div>
            <button
              className="nm-icon"
              aria-label="更新数据"
              title="更新数据"
              onClick={() => window.location.reload()}
            >
              <IconRefresh size={17} />
            </button>
            <button
              className="nm-icon"
              aria-label={dark ? '浅色模式' : '深色模式'}
              onClick={() => theme(!dark)}
            >
              {dark ? <IconSun size={18} /> : <IconMoon size={18} />}
            </button>
          </div>
          <button className="nm-home" onClick={home}>
            工作台
            <IconArrowUpRight size={15} />
          </button>
        </div>
      </div>
      <MediaDepartmentView data={data} range={range} key={range} />
    </div>
  )
}

const shade = ['#4676ed', '#31a893', '#f3aa44', '#9071da', '#64a7ef', '#d98672']
const tabNames = ['按成员', '按作品', '工作记录'] as const
const groups: { label: string; actions: Action[] }[] = [
  { label: '提稿与改稿', actions: ['提稿', '改稿'] },
  { label: '审稿', actions: ['审稿'] },
  { label: '排期', actions: ['排期'] },
  { label: '原片交接', actions: ['交原片'] },
  { label: '初剪', actions: ['初剪'] },
  { label: '精剪', actions: ['精剪'] },
  { label: '审片通过', actions: ['定稿'] },
  { label: '发布', actions: ['发布'] },
  { label: '复盘', actions: ['复盘', '拆解'] },
]
type Page = {
  type:
    | 'info'
    | 'plans'
    | 'leads'
    | 'pending'
    | 'published'
    | 'summary'
    | 'passed'
    | 'work'
    | 'person'
    | 'stage'
    | 'activity'
    | 'group'
    | 'late'
    | 'plan'
  key?: string
}
function step(label: string, n: number) {
  return label + ' ' + n
}
function Empty({ children }: { children: ReactNode }) {
  return <div className="nm-empty">{children}</div>
}
function box(title: string, value: ReactNode) {
  return (
    <div className="nm-box">
      <span>{title}</span>
      <b>{value}</b>
    </div>
  )
}
function Ring({
  items,
  center,
  caption,
}: {
  items: { n: number; color: string }[]
  center: number
  caption: string
}) {
  let offset = 0
  const total = items.reduce((n, i) => n + i.n, 0)
  return (
    <div className="nm-ring">
      <svg viewBox="0 0 112 112" aria-hidden="true">
        <circle cx="56" cy="56" r="48" fill="none" stroke="var(--nm-track)" strokeWidth="11" />
        {items.map(({ n, color }, i) => {
          const start = offset,
            arc = total ? (100 * n) / total : 0
          offset += arc
          return n ? (
            <circle
              key={i}
              cx="56"
              cy="56"
              r="48"
              fill="none"
              stroke={color}
              strokeWidth="11"
              pathLength="100"
              strokeDasharray={Math.max(0.2, arc - (arc === 100 ? 0 : 1)) + ' 100'}
              strokeDashoffset={-start}
              transform="rotate(-90 56 56)"
            />
          ) : null
        })}
      </svg>
      <div>
        <strong>{center}</strong>
        <span>{caption}</span>
      </div>
    </div>
  )
}
function Sheet({
  title,
  children,
  close,
  back,
}: {
  title: string
  children: ReactNode
  close: () => void
  back?: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = dialog.current!
    el.showModal()
    return () => el.close()
  }, [])
  return (
    <dialog
      className="nm-sheet"
      aria-label={title}
      ref={dialog}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onClick={(e) => {
        if (e.target === dialog.current) close()
      }}
    >
      <div>
        <div className="nm-sheet-head">
          {back && (
            <button className="nm-icon" onClick={back} aria-label="返回上一级">
              <IconChevronLeft size={20} />
            </button>
          )}
          <h2>{title}</h2>
          <button aria-label="关闭详情" className="nm-icon" onClick={close}>
            <IconX size={19} />
          </button>
        </div>
        <div className="nm-body">{children}</div>
      </div>
    </dialog>
  )
}
export function MediaDepartmentView({ data: d, range }: { data: Report; range: Range }) {
  const [tab, pick] = useState<(typeof tabNames)[number]>('按成员'),
    [stack, open] = useState<Page[]>([])
  const [query, search] = useState(''),
    [person, focus] = useState('')
  const { events, works, ads, sales, posts, pending, team, dates } = d
  const page = stack.at(-1)
  const push = (type: Page['type'], key?: string) => open((old) => [...old, { type, key }])
  const close = () => open([])
  const goWork = (w: Work) => push('work', w.id)
  const sub = (s: string, after?: ReactNode) => (
    <div className="nm-sub">
      <h3>{s}</h3>
      {after}
    </div>
  )
  const date = dates.length === 1 ? md(dates[0]) : md(dates[0]) + ' – ' + md(dates.at(-1)!)
  const rangeLabel = range + ' · ' + date
  const adLabel = d.adError
    ? '读取失败'
    : !ads
      ? '无查看权限'
      : ads.sample
        ? '演示数据'
        : ads.coverage
          ? '已读取报表'
          : '无汇总'
  const coverage =
    ads && ads.coverage < dates.length ? '仅有 ' + ads.coverage + '/' + dates.length + ' 天' : ''
  const m1Label = !d.withOps
    ? '无查看权限'
    : d.salesError
      ? '读取失败'
      : sales
        ? 'M1 快照'
        : d.asOf
          ? '本期无快照'
          : 'M1 未接入'
  const late = pending.filter((c) => c.missed || c.late)
  const active = team.filter((m) => m.events.length).length
  const posted = posts.filter((p) => p.detail.startsWith('视频号')).length
  const channel = step('视频号', posted) + ' · ' + step('抖音', posts.length - posted)
  const inputs = groups
    .map((g) => ({ ...g, rows: events.filter((e) => g.actions.includes(e.action)) }))
    .filter((g) => d.withOps || g.label !== '复盘')
  const highest = Math.max(1, ...inputs.map((g) => distinct(g.rows)))
  const summary = (
    title: string,
    figure: string | number,
    unit: string,
    caption: string,
    type: Page['type'],
    icon: ReactNode,
  ) => (
    <button className="nm-metric" onClick={() => push(type)}>
      <span>
        {icon}
        {title}
        <IconChevronRight size={15} />
      </span>
      <strong className={typeof figure === 'string' && !figure.includes('¥') ? 'nm-non' : ''}>
        {figure}
        <small>{unit}</small>
      </strong>
      <span>{caption}</span>
    </button>
  )
  const workList = (list: Work[], current = false) =>
    list.length ? (
      <div className="nm-list">
        {list.map((w) => (
          <button className="nm-line" key={w.id} onClick={() => goWork(w)}>
            <div>
              <b>{w.title}</b>
              <span>
                {current
                  ? [
                      w.handler,
                      w.stage === '待拍摄' && w.slot
                        ? '排期 ' + lastUpdate(w.slot)
                        : w.due
                          ? '交付 ' + lastUpdate(w.due)
                          : '',
                      w.next,
                    ]
                      .filter(Boolean)
                      .join(' · ')
                  : breakdown(w.period).join(' · ')}
              </span>
            </div>
            <span className={w.next ? 'nm-warn' : ''}>{w.status}</span>
            <IconChevronRight size={15} />
          </button>
        ))}
      </div>
    ) : (
      <Empty>{current ? '当前没有待办作品' : '这段时间没有相关作品'}</Empty>
    )
  const timeline = (items: Activity[], onWork = false) =>
    items.length ? (
      <div className="nm-stream">
        {items.map((e, i) => {
          const row = (
            <>
              <time>
                {md(businessDate(e.time))}
                <br />
                {clockCN(e.time)}
              </time>
              <div>
                <b>
                  {e.person}
                  <span>{e.action}</span>
                </b>
                {!onWork && <p>{e.title}</p>}
                {e.detail && <small>{e.detail}</small>}
              </div>
            </>
          )
          return e.card && !onWork ? (
            <button key={i} onClick={() => push('work', e.card)}>
              {row}
              <IconChevronRight size={15} />
            </button>
          ) : (
            <div key={i}>{row}</div>
          )
        })}
      </div>
    ) : (
      <Empty>这段时间暂无工作记录</Empty>
    )
  const plansFor = (id?: string) => d.plans.filter((p) => !id || p.card === id)
  const planList = (id?: string) => (
    <div className="nm-list">
      {plansFor(id).map(({ plan: p, card }) => (
        <button key={planRef(p)} className="nm-line" onClick={() => push('plan', planRef(p))}>
          <div>
            <b>{p.title}</b>
            <span>{[p.owner, p.status, card ? '已关联作品' : '未关联作品'].filter(Boolean).join(' · ')}</span>
          </div>
          <div>
            <b>{yuan(p.amount)}</b>
            <span>添加 {count(p.adds)} 人</span>
          </div>
          <IconChevronRight size={15} />
        </button>
      ))}
    </div>
  )
  const totals = (list: Activity[]) => {
    const counts = breakdown(list)
    return counts.length ? (
      <div className="nm-totals">
        {counts.map((a) => (
          <span key={a}>{a}</span>
        ))}
      </div>
    ) : null
  }
  function detail(a: Page): [string, ReactNode] {
    const key = a.key || ''
    switch (a.type) {
      case 'info':
        return [
          '数据口径',
          <div className="nm-info">
            {sub('统计时间')}
            <p>
              {rangeLabel}，按北京时间统计。本周从周一开始，本月从 1
              日开始。当前待办随工作台实时变化，与所选周期无关。
            </p>
            {sub('团队和作品')}
            <p>
              生产来自本机工作台和内置样例。按实际操作人和发生时间汇总，同名且无法确认的记录不归到个人。排期、原片交接分别记录。未交原片不能据此判断没有拍摄。剪映、云盘与外部后台的操作不在此处统计。
            </p>
            <p>
              团队明细数操作次数。环节产出按作品去重，同一作品可以跨环节。精剪提交与审片通过分开，撤回版本不计交片。发布按有效回执的发布时间统计，同一作品双平台计
              1 条、2 次。跨日补录的回填单独记录。
            </p>
            {sub('海豚智投 · ' + adLabel)}
            <p>
              日报按日取最近一份汇总。只合计有数据的日期，缺失不补零。计划明细为各自累计数，不能相加替代日报。平台添加人数跨日按日相加，不能视为去重客资。
            </p>
            {ads && (
              <p>
                汇总覆盖 {ads.coverage}/{dates.length} 天。
                {ads.gaps.length ? '缺少 ' + ads.gaps.map(md).join('、') + '。' : ''} 最近汇总{' '}
                {lastUpdate(ads.updated)}，计划明细 {lastUpdate(ads.latestDetail)}。
              </p>
            )}
            {sub('销售 · ' + m1Label)}
            <p>
              仅使用已导入的 M1
              快照，按去重后的首次外部新增时间统计，排除内部转接。只有渠道码能明确到作品与版本才归入该作品。未匹配的只归到账号或待确认，不按标题或时间猜测。
            </p>
            {d.asOf && <p>快照截至 {lastUpdate(d.asOf)}。</p>}
          </div>,
        ]
      case 'pending':
        return ['当前待跟进 · ' + pending.length + ' 条', workList(pending, true)]
      case 'late':
        return ['已过计划时间', workList(late, true)]
      case 'stage':
        return [
          key + ' · 当前',
          workList(
            pending.filter((w) => w.stage === key),
            true,
          ),
        ]
      case 'group': {
        const rows = inputs.find((g) => g.label === key)?.rows || []
        return [
          key,
          <>
            <p>
              {rangeLabel} · 涉及 {distinct(rows)} 条作品，共 {rows.length} 次
            </p>
            {timeline(rows)}
          </>,
        ]
      }
      case 'activity':
        return [
          '全部工作记录',
          <>
            <p>
              {rangeLabel} · {events.length} 次操作
            </p>
            {totals(events)}
            {timeline(events)}
          </>,
        ]
      case 'summary':
        return [
          '团队推进的作品',
          <>
            <p>
              {rangeLabel} · {works.length} 条作品
            </p>
            {workList(works)}
          </>,
        ]
      case 'passed':
        return [
          '精剪审片通过',
          <>
            <p>
              {rangeLabel} · {d.passed.length} 条作品
            </p>
            {timeline(d.approved)}
          </>,
        ]
      case 'published':
        return [
          '发布明细',
          <>
            <p>
              {rangeLabel} · {distinct(posts)} 条作品，{posts.length} 次发布
            </p>
            {sub(channel)}
            {timeline(posts)}
          </>,
        ]
      case 'person': {
        const m = team.find((m) => m.id === key)
        return m
          ? [
              m.name + ' · ' + m.role,
              <>
                <p>
                  {rangeLabel} · 参与 {m.count} 条作品
                </p>
                {totals(m.events)}
                {m.tasks.length > 0 && (
                  <>
                    {sub('当前待办', m.tasks.length + ' 条')}
                    {workList(m.tasks, true)}
                  </>
                )}
                {sub('工作记录', m.events.length + ' 次')}
                {timeline(m.events)}
                {m.role === '投手' && (
                  <p>这里记录投手在工作台里保存的操作。海豚后台的投放与消耗按部门展示。</p>
                )}
              </>,
            ]
          : ['成员', <Empty>该成员已变更</Empty>]
      }
      case 'work': {
        const w = d.cards.find((w) => w.id === key)
        if (!w) return ['作品详情', <Empty>找不到这条作品</Empty>]
        return [
          '作品详情',
          <>
            <h3 className="nm-workname">{w.title}</h3>
            <p>{[w.serial, w.ip, w.status, w.handler].filter(Boolean).join(' · ')}</p>
            {w.pending && (
              <div className="nm-callout">
                {[
                  w.next,
                  w.stage === '待拍摄' && w.slot ? '排期 ' + lastUpdate(w.slot) : '',
                  w.due ? '交付 ' + lastUpdate(w.due) : '',
                  '下一步由 ' + w.handler + ' 跟进',
                ]
                  .filter(Boolean)
                  .join('　')}
              </div>
            )}
            {w.posts.length > 0 && (
              <>
                {sub('发布与表现', '各账号最近快照')}
                {w.posts.map((r, i) => (
                  <div className="nm-post" key={i}>
                    <b>
                      {r.platform} · {r.name}
                    </b>
                    <p>
                      {r.by} 发布于 {lastUpdate(r.at)}
                    </p>
                    {r.observedAt ? (
                      <>
                        <div className="nm-mini">
                          {box('播放', count(r.plays))}
                          {box('点赞', count(r.likes))}
                          {box('评论', count(r.comments))}
                          {box('分享', count(r.shares))}
                        </div>
                        <p>统计至 {lastUpdate(r.observedAt)}</p>
                      </>
                    ) : (
                      <p>尚无作品表现快照</p>
                    )}
                  </div>
                ))}
              </>
            )}
            {w.sales && (
              <>
                {sub(range + ' M1 归因')}
                <div className="nm-mini">
                  {box('新增', w.sales.total)}
                  {box('有效', w.sales.good)}
                  {box('待核实', w.sales.waiting)}
                  {box('非目标', w.sales.bad)}
                </div>
              </>
            )}
            {!!plansFor(w.id).length && (
              <>
                {sub('已关联投放', '计划累计')}
                {planList(w.id)}
              </>
            )}
            {w.review && (
              <>
                {sub(
                  '最新复盘',
                  [w.review.by, w.review.at && lastUpdate(w.review.at)].filter(Boolean).join(' · '),
                )}
                <p>{[w.review.verdict, w.review.summary].filter(Boolean).join(' · ')}</p>
              </>
            )}
            {sub('完整工作记录', '按时间先后 · ' + w.all.length + ' 次')}
            {timeline([...w.all].reverse(), true)}
          </>,
        ]
      }
      case 'plans':
        return [
          '投放与获客',
          !ads ? (
            <Empty>暂无资金查看权限</Empty>
          ) : (
            <>
              <p>
                {rangeLabel} · 海豚智投{adLabel} · 汇总覆盖 {ads.coverage}/{dates.length} 天
              </p>
              <div className="nm-mini three">
                {box('已记录消耗', yuan(ads.spend))}
                {box('平台添加', count(ads.adds))}
                {box('每人费用', yuan(ads.cost))}
                {box('浏览', count(ads.views))}
                {box('组件点击次数', count(ads.clicks))}
                {box('组件点击人数', count(ads.visitors))}
              </div>
              <p>
                最近汇总 {lastUpdate(ads.updated)}。{coverage ? '缺少的日期未计入。' : ''}平台添加与 M1
                确认分开计算。
              </p>
              {sub('投放计划 · ' + d.plans.length, '计划累计')}
              {d.plans.length ? (
                <>
                  <p>明细更新于 {lastUpdate(ads.latestDetail)}。各计划为累计值，不与周期消耗相加。</p>
                  {planList()}
                </>
              ) : (
                <Empty>本期没有计划明细</Empty>
              )}
            </>
          ),
        ]
      case 'plan': {
        const entry = d.plans.find(({ plan }) => planRef(plan) === key)
        if (!entry) return ['计划详情', <Empty>暂无明细</Empty>]
        const p = entry.plan,
          w = d.cards.find((w) => w.id === entry.card)
        return [
          '计划详情',
          <>
            <h3 className="nm-workname">{p.title}</h3>
            <p>
              {p.owner} · {p.status} · {adLabel}
            </p>
            <p>计划编号 {p.id}</p>
            {sub('计划累计')}
            <div className="nm-mini three">
              {box('累计消耗', yuan(p.amount))}
              {box('平台添加', count(p.adds))}
              {box('每人费用', yuan(p.adds ? Math.round(p.amount / p.adds) : undefined))}
              {box('点击人数', count(p.visitors))}
              {box('关注', count(p.follows))}
              {box('空耗', yuan(p.waste))}
            </div>
            {sub('作品来源')}
            {w ? workList([w], true) : <Empty>暂无已确认的作品关联</Empty>}
          </>,
        ]
      }
      case 'leads':
        return [
          '销售确认与作品来源',
          !sales ? (
            <>
              <p>{rangeLabel}</p>
              <Empty>{m1Label}</Empty>
              {d.asOf && <p>最近快照截至 {lastUpdate(d.asOf)}，时间早于所选周期。</p>}
              <p>
                导入 M1 客资快照后，这里会显示新增、有效、待核实和非目标人数。海豚的添加数只代表平台记录。
              </p>
            </>
          ) : (
            <>
              <p>
                {rangeLabel} · M1 快照截至 {lastUpdate(d.asOf)}
              </p>
              <div className="nm-mini">
                {box('新增', sales.total)}
                {box('有效', sales.good)}
                {box('待核实', sales.waiting)}
                {box('非目标', sales.bad)}
              </div>
              {sub('来源核对')}
              <p>
                已定位到作品 {sales.matched} 人 · 仅定位到账号 {sales.account} 人 · 待确认 {sales.unknown} 人
              </p>
              <div className="nm-list">
                {d.cards
                  .filter((w) => w.sales)
                  .map((w) => (
                    <button className="nm-line" key={w.id} onClick={() => goWork(w)}>
                      <div>
                        <b>{w.title}</b>
                        <span>
                          新增 {w.sales!.total} 人 · 有效 {w.sales!.good} 人
                        </span>
                      </div>
                      <IconChevronRight size={15} />
                    </button>
                  ))}
              </div>
              {sales.matched > d.cards.reduce((n, w) => n + (w.sales?.total || 0), 0) && (
                <p>部分渠道码对应历史版本，未计入当前作品。</p>
              )}
            </>
          ),
        ]
    }
  }
  const sheet = page && detail(page)
  const filtered = works.filter((w) =>
    [w.title, w.serial, w.ip, w.handler, ...w.period.map((e) => e.person)]
      .join(' ')
      .toLowerCase()
      .includes(query.trim().toLowerCase()),
  )
  const rows = events.filter((e) => !person || e.who === person)
  return (
    <main className="nm-width nm-main">
      <div className="nm-title">
        <h1>部门工作概览</h1>
        <span>{date}</span>
        <button className="nm-link" onClick={() => push('info')}>
          <IconInfoCircle size={15} />
          数据口径
        </button>
      </div>
      <section className="nm-kpis nm-panel">
        {summary(
          '推进作品',
          works.length,
          '条',
          active + ' 人参与 · 新提稿 ' + distinct(events.filter((e) => e.action === '提稿')) + ' 条',
          'summary',
          <IconMovie />,
        )}
        {summary(
          '审片通过',
          d.passed.length,
          '条',
          step('初剪提交', distinct(events.filter((r) => r.action === '初剪'))) +
            ' · ' +
            step('精剪提交', distinct(events.filter((r) => r.action === '精剪'))),
          'passed',
          <IconCircleCheck />,
        )}
        {summary('发布作品', distinct(posts), '条', channel, 'published', <IconSend />)}
        {ads &&
          summary(
            '投流消耗',
            yuan(ads.spend),
            '',
            [adLabel, coverage || clockCN(ads.updated)].filter(Boolean).join(' · '),
            'plans',
            <IconCoins />,
          )}
        {d.withOps &&
          summary(
            '有效客资',
            sales ? sales.good : m1Label,
            sales ? '人' : '',
            sales
              ? '新增 ' + sales.total + ' · 待核实 ' + sales.waiting
              : ads?.adds != null
                ? '平台添加 ' + ads.adds + ' 人'
                : '暂无销售确认',
            'leads',
            <IconUserCheck />,
          )}
      </section>
      <div className="nm-grid">
        <section className="nm-panel nm-team">
          <div className="nm-h">
            <h2>团队工作明细</h2>
            <div className="nm-switch">
              {tabNames.map((t) => (
                <button key={t} aria-pressed={tab === t} onClick={() => pick(t)}>
                  {t}
                </button>
              ))}
            </div>
          </div>
          {tab === '按成员' ? (
            <>
              <div className="nm-table">
                <div className="nm-tr nm-th">
                  <span>成员 / 分工</span>
                  <span>参与作品</span>
                  <span>期间工作 · 次数</span>
                  <span>当前待办</span>
                  <span />
                </div>
                {team.map((m, i) => {
                  const list = breakdown(m.events)
                  return (
                    <button key={m.id} className="nm-tr" onClick={() => push('person', m.id)}>
                      <span className="nm-member">
                        <i
                          style={{
                            color: shade[i % shade.length],
                            background: shade[i % shade.length] + '18',
                          }}
                        >
                          {m.name.slice(0, 1)}
                        </i>
                        <b>{m.name}</b>
                        <small>{m.role}</small>
                      </span>
                      <span>{m.count}</span>
                      <span className={'nm-actions' + (!list.length ? ' nm-faint' : '')}>
                        {list.length
                          ? list.join('　')
                          : m.role === '投手'
                            ? '暂无工作台操作记录'
                            : '暂无工作记录'}
                      </span>
                      <span className={m.tasks.length ? 'nm-num' : 'nm-faint'}>{m.tasks.length || '—'}</span>
                      <IconChevronRight size={14} />
                    </button>
                  )
                })}
              </div>
              <div className="nm-tail">
                <span>
                  <IconUsers size={15} />共 {team.length} 人 · 按当前可见作品统计
                </span>
                <button className="nm-link" onClick={() => push('activity')}>
                  全部记录
                  <IconArrowRight size={14} />
                </button>
              </div>
            </>
          ) : tab === '按作品' ? (
            <>
              <div className="nm-tools">
                <input
                  value={query}
                  onChange={(e) => search(e.target.value)}
                  placeholder="搜索作品或成员"
                  aria-label="搜索作品或成员"
                />
                <span>{filtered.length} 条作品</span>
              </div>
              <div className="nm-scroll">{workList(filtered)}</div>
            </>
          ) : (
            <>
              <div className="nm-tools">
                <label>
                  <select aria-label="按人员筛选" value={person} onChange={(e) => focus(e.target.value)}>
                    <option value="">全部成员</option>
                    {team.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                  <IconChevronDown size={14} />
                </label>
                <span>{rows.length} 次操作</span>
              </div>
              <div className="nm-scroll">{timeline(rows)}</div>
            </>
          )}
        </section>
        <section className="nm-panel nm-progress">
          <div className="nm-h">
            <h2>当前待跟进</h2>
            <button className="nm-link" onClick={() => push('pending')}>
              全部作品
              <IconArrowRight size={14} />
            </button>
          </div>
          <div className="nm-split">
            <Ring
              center={pending.length}
              caption="条进行中"
              items={d.stagesNow.map(({ items }, i) => ({ n: items.length, color: shade[i] }))}
            />
            <div>
              {d.stagesNow.map(({ stage, items }, i) => (
                <button key={stage} onClick={() => push('stage', stage)}>
                  <i style={{ background: shade[i] }} />
                  {stage}
                  <b>{items.length}</b>
                  <IconChevronRight size={14} />
                </button>
              ))}
            </div>
          </div>
          <div className="nm-upnext">
            {late.length ? (
              <button className="nm-alert" onClick={() => push('late')}>
                <IconClockHour4 size={15} />
                {late.length} 条已过计划时间
                <IconChevronRight size={14} />
              </button>
            ) : (
              <span>下一步</span>
            )}
            {pending.slice(0, 2).map((w) => (
              <button key={w.id} onClick={() => goWork(w)}>
                <b>{w.title}</b>
                <span>
                  {w.handler} · {w.status}
                </span>
                <IconChevronRight size={14} />
              </button>
            ))}
            {!pending.length && <Empty>暂无待跟进作品</Empty>}
          </div>
        </section>
        <section className="nm-panel nm-output">
          <div className="nm-h">
            <h2>各环节产出</h2>
            <span>按作品去重 · 条</span>
          </div>
          <div className="nm-bars">
            {inputs.map((g, i) => {
              const n = distinct(g.rows)
              return (
                <button key={g.label} onClick={() => push('group', g.label)}>
                  <div>
                    <b>{n}</b>
                    <i
                      style={{
                        height: n ? (n / highest) * 82 + '%' : 2,
                        background: i < 3 ? '#83a8ff' : i < 6 ? '#416fed' : '#28a799',
                      }}
                    />
                  </div>
                  <span>{g.label}</span>
                </button>
              )
            })}
          </div>
        </section>
        {ads && (
          <section className="nm-panel nm-results">
            <div className="nm-h">
              <h2>投放与获客</h2>
              <button className="nm-link" onClick={() => push('plans')}>
                {d.plans.length} 个计划
                <IconArrowRight size={14} />
              </button>
            </div>
            <div className="nm-source">
              海豚智投 · {adLabel}
              <span>{ads.updated ? '更新于 ' + lastUpdate(ads.updated) : '尚无数据'}</span>
            </div>
            <button className="nm-mini three" onClick={() => push('plans')}>
              {box('组件点击人数', count(ads.visitors))}
              {box('平台添加人数', count(ads.adds))}
              {box('每人添加成本', yuan(ads.cost))}
            </button>
            <button className="nm-sales" onClick={() => push('leads')}>
              <span>销售反馈</span>
              <b>{sales ? '已定位到作品 ' + sales.matched + ' 人' : m1Label}</b>
              <IconChevronRight size={15} />
            </button>
          </section>
        )}
      </div>
      {sheet && (
        <Sheet
          key={stack.length}
          title={sheet[0]}
          close={close}
          back={stack.length > 1 ? () => open(stack.slice(0, -1)) : undefined}
        >
          {sheet[1]}
        </Sheet>
      )}
    </main>
  )
}
