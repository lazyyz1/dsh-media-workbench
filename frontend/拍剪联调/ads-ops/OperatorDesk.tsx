import { recordOperation } from './operationLog'
import { useState, useEffect } from 'react'
import {
  IconUpload,
  IconArrowsDiff,
  IconChevronRight,
  IconSearch,
  IconClock,
  IconLink,
  IconChartLine,
} from '@tabler/icons-react'
import { type App, type Card } from '../model'
import { PlanSheet, readLinks, linkKey, valid } from '../PlanView'
import { type Day, type Item, avg, count, yuan, today } from './haitun'
import { Side, SourceTool, useAttribution } from './SourceReport'
import { attribute, planRef, workRef } from './trace'
import { FeedbackList, Suggest } from './Feedback'

const active = (r: Item) => /加热中|投放中|在投/.test(r.status)
const price = (r: Item) => (r.adds ? Math.round(r.amount / r.adds) : undefined)
const fmt = (s: string) =>
  new Date(s).toLocaleString('zh-CN', {
    timeZone: 'Asia/Shanghai',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
const time = (s: string) => fmt(s).slice(-5)
function rate(r: Item) {
  return r.adds != null && r.visitors && r.adds <= r.visitors
    ? ((100 * r.adds) / r.visitors).toFixed(1) + '%'
    : '—'
}
function diff(r: Item, old?: Item) {
  if (
    !old ||
    r.amount < old.amount ||
    (r.clicks != null && old.clicks != null && r.clicks < old.clicks) ||
    (r.adds != null && old.adds != null && r.adds < old.adds)
  )
    return
  return {
    spend: r.amount - old.amount,
    adds: r.adds != null && old.adds != null ? r.adds - old.adds : null,
    clicks: r.clicks != null && old.clicks != null ? r.clicks - old.clicks : null,
  }
}
function Summary({ day }: { day: Day }) {
  const s = day.summary
  const [metric, choose] = useState<'spend' | 'visitors' | 'adds'>('spend')
  const [expanded, expand] = useState(false)
  if (!s)
    return <div className="op-box op-warn">当前只有计划累计值。更新海豚「加企微」汇总后显示本日结果。</div>
  const series = day.points || [],
    prev = series.at(-2)
  const amount = (n: number) => (n >= 0 ? '+' + n : '回落')
  const kpis = [
    [
      '消耗金额',
      yuan(s.spend),
      prev && s.spend >= prev.spend
        ? '+' + yuan(s.spend - prev.spend)
        : s.beans
          ? '微信豆折合 ' + yuan(s.beans)
          : '按同步时间',
    ],
    [
      '组件点击人数',
      count(s.visitors),
      prev?.visitors != null && s.visitors != null
        ? amount(s.visitors - prev.visitors) + ' 人'
        : '点击 ' + count(s.clicks) + ' 次',
    ],
    ['成功添加人数', count(s.adds), prev ? amount(s.adds - prev.adds) + ' 人' : '海豚通讯录'],
    [
      '单人添加成本',
      yuan(avg(s)),
      s.adds === 0
        ? '暂无添加'
        : prev && avg(prev) != null && avg(s) != null
          ? (avg(s)! - avg(prev)! >= 0 ? '+' : '−') + yuan(Math.abs(avg(s)! - avg(prev)!))
          : '按平台口径',
    ],
  ]
  return (
    <div className="op-box op-metrics">
      <div className="op-stats">
        {kpis.map(([title, n, sub], idx) => (
          <div key={title}>
            <span>{title}</span>
            <strong>{n}</strong>
            <small>
              {prev && !(idx === 3 && !s.adds) ? '较 ' + time(prev.at) + '　' : ''}
              {sub}
            </small>
          </div>
        ))}
      </div>
      <div className="op-curvehead">
        <div className="row">
          <span>
            浏览 <b>{count(s.views)}</b>
          </span>
          <span>
            点击 <b>{count(s.clicks)} 次</b>
          </span>
          {s.visitors != null && s.visitors > 0 && s.visitors >= s.adds && (
            <span>
              点击后添加 <b>{((s.adds / s.visitors) * 100).toFixed(1)}%</b>
            </span>
          )}
        </div>
        <button onClick={() => expand(!expanded)} aria-expanded={expanded}>
          <IconChartLine size={16} />
          {expanded ? '收起趋势' : '查看趋势'}
        </button>
      </div>
      {expanded && (
        <div className="op-curve">
          <div className="between">
            <b>日内累计 · 各次更新</b>
            <div className="row">
              {(['spend', 'visitors', 'adds'] as const).map((m, i) => (
                <button key={m} aria-pressed={m === metric} onClick={() => choose(m)}>
                  {['消耗', '点击人数', '添加人数'][i]}
                </button>
              ))}
            </div>
          </div>
          {series.length < 2 ? (
            <p>当日只有一次更新，第二次导入后可比较变化。</p>
          ) : (
            <div className="op-columns">
              {series.map((v, i) => {
                const peak = Math.max(1, ...series.map((n) => n[metric] || 0)),
                  n = v[metric]
                return (
                  <div key={v.at + i}>
                    <b>{metric === 'spend' ? yuan(n) : count(n)}</b>
                    <i style={{ height: ((n || 0) / peak) * 85 + 'px' }} />
                    <small>{time(v.at)}</small>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
function Compare({
  rows,
  base,
  close,
  open,
}: {
  rows: Item[]
  base?: Item
  close: () => void
  open: (r: Item) => void
}) {
  const [a, setA] = useState(base || rows[0]),
    [b, setB] = useState(rows.find((x) => x !== (base || rows[0]))!)
  const c1 = price(a),
    c2 = price(b)
  const grid: [string, (r: Item) => string][] = [
    ['被投号', (r) => r.owner || r.channel],
    ['状态', (r) => r.status],
    ['累计消耗', (r) => yuan(r.amount)],
    ['组件点击次数', (r) => count(r.clicks)],
    ['成功添加人数', (r) => count(r.adds)],
    ['组件点击人数', (r) => count(r.visitors)],
    ['添加人数 / 点击人数', rate],
    ['添加成本 / 人', (r) => yuan(price(r))],
    ['平台更新时间', (r) => r.stamp || '—'],
  ]
  return (
    <Side close={close} title="计划对比" wide>
      <div className="op-flow">
        <div className="op-compare-date">
          按计划累计比较，未限定为相同投放时长。{a.owner !== b.owner && '两条计划来自不同被投号。'}
        </div>
        <div className="op-compare">
          <div />
          <label>
            计划 A
            <select
              value={planRef(a)}
              onChange={(e) => setA(rows.find((x) => planRef(x) === e.target.value)!)}
            >
              {rows.map((x) => (
                <option key={planRef(x)} value={planRef(x)} disabled={x === b}>
                  {x.title} · {x.id.slice(-5)}
                </option>
              ))}
            </select>
          </label>
          <label>
            计划 B
            <select
              value={planRef(b)}
              onChange={(e) => setB(rows.find((x) => planRef(x) === e.target.value)!)}
            >
              {rows.map((x) => (
                <option key={planRef(x)} value={planRef(x)} disabled={x === a}>
                  {x.title} · {x.id.slice(-5)}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="op-compare names">
          <span>视频</span>
          <b>{a.title}</b>
          <b>{b.title}</b>
        </div>
        {grid.map(([k, f]) => (
          <div key={k} className="op-compare">
            <span>{k}</span>
            <b>{f(a)}</b>
            <b>{f(b)}</b>
          </div>
        ))}
        <div className="op-tip">
          {c1 == null || c2 == null
            ? '有计划尚无添加或缺少数据，无法比较单人添加成本。'
            : c1 === c2
              ? '两条计划的单人添加成本相同。'
              : '计划 ' + (c1 < c2 ? 'A' : 'B') + ' 的单人添加成本低 ' + yuan(Math.abs(c1 - c2)) + '。'}{' '}
          平台添加人数与销售核实人数分开计算。
        </div>
        <div className="op-compare">
          <div />
          <button className="r-link" onClick={() => open(a)}>
            查看计划 A
          </button>
          <button className="r-link" onClick={() => open(b)}>
            查看计划 B
          </button>
        </div>
      </div>
    </Side>
  )
}
type Reminders = Record<string, { at: number; title: string; channel: string }>
function reminders(key: string): Reminders {
  try {
    return JSON.parse(localStorage.getItem(key) || '{}') || {}
  } catch {
    return {}
  }
}
export function OperatorDesk({
  p,
  day,
  when,
  dates,
  pick,
  update,
}: {
  p: App
  day: Day
  when: string
  dates: string[]
  pick: (v: string) => void
  update: () => void
}) {
  const rows = day.plans || [],
    sorted = [...rows].sort(
      (a, b) => Number(active(b)) - Number(active(a)) || (b.adds || 0) - (a.adds || 0) || b.amount - a.amount,
    )
  const store = 'xsj-review-due/' + p.me.id
  const [follow, setFollow] = useState(() => reminders(store)),
    [links, write] = useState(readLinks)
  const [scope, filter] = useState('全部'),
    [owner, by] = useState(''),
    [sort, order] = useState(''),
    [term, search] = useState(''),
    [find, searchOpen] = useState(false)
  const [modal, show] = useState(''),
    [which, on] = useState(''),
    [asset, setAsset] = useState<Card>(),
    [err, warn] = useState(''),
    [now, tick] = useState(Date.now())
  const { live, codes } = useAttribution(),
    facts = live ? attribute(live, codes).items : []
  const unlinked = (r: Item) => !p.db.cards.some((c) => work(c) === links[planRef(r)] && valid(c))
  function work(c: Card) {
    return workRef(c)
  }
  const pending = rows.filter(unlinked),
    noAdd = rows.filter((x) => active(x) && x.adds === 0 && x.amount > 0)
  const status = (r: Item) =>
    scope === '全部' ||
    (scope === '加热中'
      ? active(r)
      : scope === '结算中'
        ? r.status === '结算中'
        : scope === '已结束'
          ? r.status.includes('结束')
          : scope === '未关联'
            ? unlinked(r)
            : scope === '暂无添加'
              ? noAdd.includes(r)
              : !!follow[planRef(r)])
  const shown = sorted.filter(
    (r) =>
      status(r) &&
      (!owner || owner === (r.owner || r.channel)) &&
      [r.title, r.owner, r.channel, r.id].join(' ').toLowerCase().includes(term.trim().toLowerCase()),
  )
  if (sort === 'spend') shown.sort((a, b) => b.amount - a.amount)
  if (sort === 'cost') shown.sort((a, b) => (price(a) ?? Infinity) - (price(b) ?? Infinity))
  if (sort === 'add') shown.sort((a, b) => (b.adds ?? -1) - (a.adds ?? -1))
  const focus = rows.find((x) => planRef(x) === which)
  const related = p.db.cards.find((c) => focus && work(c) === links[which] && valid(c))
  const progress = focus
    ? diff(
        focus,
        day.previous?.plans.find((x) => planRef(x) === which),
      )
    : undefined
  const feedback = p.db.media.adFeedback?.filter((x) => x.by === p.me.id) || []
  const due = Object.entries(follow).sort((a, b) => a[1].at - b[1].at)
  const samePlan = focus ? facts.filter((x) => x.bind?.plan === which) : []
  const max = Math.max(1, ...rows.map((r) => r.amount))
  const k = linkKey
  useEffect(() => {
    const f = () => {
      write(readLinks())
      setFollow(reminders(store))
    }
    const timer = setInterval(() => tick(Date.now()), 30000)
    window.addEventListener('storage', f)
    return () => {
      window.removeEventListener('storage', f)
      clearInterval(timer)
    }
  }, [store])
  function schedule(id: string, row?: Item, mins = 0) {
    const copy = reminders(store)
    const before = copy[id]
    if (row) copy[id] = { at: Date.now() + mins * 60000, title: row.title, channel: row.owner || row.channel }
    else delete copy[id]
    try {
      localStorage.setItem(store, JSON.stringify(copy))
      if (row || before)
        recordOperation(p.me.id, row ? '安排复查' : '完成复查', row?.title || before?.title || '计划复查')
      setFollow(copy)
      show('')
      p.toast(row ? '已加入复查清单' : '已完成复查')
    } catch {
      warn('保存失败，请检查本机可用空间')
    }
  }
  function open(r: Item) {
    on(planRef(r))
    setAsset(undefined)
    warn('')
    show('plan')
  }
  function quick(s: string) {
    by('')
    filter(scope === s ? '全部' : s)
    search('')
    searchOpen(false)
  }
  function link(r: Item, id: string) {
    const next = readLinks()
    if (id) next[planRef(r)] = id
    else delete next[planRef(r)]
    try {
      localStorage.setItem(k, JSON.stringify(next))
      recordOperation(
        p.me.id,
        id ? '关联作品' : '解除关联',
        r.title,
        p.db.cards.find((c) => workRef(c) === id)?.id,
      )
      write(next)
      window.dispatchEvent(new Event('vi-links'))
      p.toast(id ? '已关联作品' : '已解除关联')
    } catch {
      warn('关联保存失败')
    }
  }
  function action(mode: string, c?: Card) {
    setAsset(c)
    on('')
    show(mode)
  }
  const close = () => show('')
  return (
    <section className="op-page vi-plans">
      <div className="between op-title">
        <div className="row">
          <h2>投放明细</h2>

          <select
            aria-label="统计日期"
            value={when}
            onChange={(e) => {
              pick(e.target.value)
              quick('全部')
              close()
            }}
          >
            {dates.map((d) => (
              <option value={d} key={d}>
                {d === today() ? '今天 · ' : ''}
                {d}
              </option>
            ))}
          </select>
        </div>
        <button className="btn" onClick={update}>
          <IconUpload size={16} />
          导入海豚报表
        </button>
      </div>
      <Summary day={day} />
      <div className="vi-alarms">
        {due.map(([k, v]) => {
          const r = rows.find((t) => planRef(t) === k)
          return (
            <div key={k} className="op-alarm">
              <button disabled={!r} onClick={() => r && open(r)}>
                <b>{v.title}</b>
                <small>
                  {now >= v.at ? '已到时 · ' : ''}
                  {fmt(new Date(v.at).toISOString())} 复查
                </small>
              </button>
              <button className="r-link" onClick={() => schedule(k)}>
                完成
              </button>
            </div>
          )
        })}
      </div>
      <div className="op-main">
        <section className="op-box op-plan-table">
          <header className="between">
            <h2>
              投放计划 <small>{rows.length}</small>
            </h2>
            <div className="row">
              <button
                className="icon-btn"
                aria-label="搜索计划"
                aria-expanded={find}
                onClick={() => {
                  searchOpen(!find)
                  search('')
                }}
              >
                <IconSearch size={17} />
              </button>
              <button className="btn" disabled={rows.length < 2} onClick={() => action('compare')}>
                <IconArrowsDiff size={16} />
                对比计划
              </button>
            </div>
          </header>
          <div className="op-filters">
            <div className="op-scope">
              {[
                '全部',
                '加热中',
                ...(rows.some((x) => x.status === '结算中') ? ['结算中'] : []),
                '已结束',
                ...(['未关联', '暂无添加', '复查'].includes(scope) ? [scope] : []),
              ].map((s) => (
                <button key={s} aria-pressed={scope === s} onClick={() => quick(s)}>
                  {s}
                </button>
              ))}
            </div>
            <select aria-label="筛选被投号" value={owner} onChange={(e) => by(e.target.value)}>
              <option value="">全部被投号</option>
              {[...new Set(rows.map((r) => r.owner || r.channel))].map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
            <select aria-label="计划排序" value={sort} onChange={(e) => order(e.target.value)}>
              <option value="">在投优先</option>
              <option value="cost">添加成本从低到高</option>
              <option value="spend">消耗从高到低</option>
              <option value="add">添加人数从高到低</option>
            </select>
          </div>
          {find && (
            <div className="op-query">
              <input
                type="search"
                autoFocus
                aria-label="搜索投放号、计划或作品"
                value={term}
                onChange={(e) => search(e.target.value)}
                placeholder="搜索 ID、视频、投放号或被投号"
              />
            </div>
          )}
          <div className="op-pl op-pl-head">
            <span>视频 / 被投号</span>
            <span>状态</span>
            <span>累计消耗</span>
            <span>点击次数</span>
            <span>添加人数</span>
            <span>成本 / 人</span>
            <span />
          </div>
          {shown.map((r) => (
            <button className="op-pl ad-record" key={planRef(r)} onClick={() => open(r)}>
              <span className="op-pl-name">
                <b>{r.title}</b>
                <small>
                  {r.owner || r.channel}
                  {!unlinked(r) && <IconLink size={12} />}
                  {follow[planRef(r)] && <IconClock size={13} />}
                </small>
              </span>
              <span className={'ht-status ' + (active(r) ? 'active' : '')}>{r.status}</span>
              <span data-col="累计消耗">
                {yuan(r.amount)}
                <i>
                  <u style={{ width: (r.amount / max) * 100 + '%' }} />
                </i>
              </span>
              <span data-col="点击次数">{count(r.clicks)}</span>
              <span data-col="添加人数">{count(r.adds)}</span>
              <span data-col="每人添加成本">{price(r) == null ? '—' : yuan(price(r))}</span>
              <IconChevronRight size={15} />
            </button>
          ))}
          {!shown.length && (
            <div className="op-none">
              没有符合条件的计划{' '}
              <button className="r-link" onClick={() => quick('全部')}>
                显示全部
              </button>
            </div>
          )}
          <footer>各计划按累计展示，不与区间汇总相加。{day.loaded && '明细更新于 ' + fmt(day.loaded)}</footer>
        </section>
      </div>
      <div className="vi-follows">
        <button onClick={() => quick('未关联')}>待关联作品 {pending.length}</button>
        <button onClick={() => quick('暂无添加')}>在投未添加 {noAdd.length}</button>
        <button onClick={() => action('history')}>素材反馈 {feedback.length}</button>
      </div>
      {modal === 'compare' && rows.length >= 2 && (
        <Compare rows={sorted} base={focus} close={close} open={open} />
      )}
      {modal === 'code' && (
        <SourceTool p={p} card={asset?.id || related?.id} plan={focus ? which : undefined} close={close} />
      )}
      {modal === 'suggest' && <Suggest p={p} asset={asset || related} plan={focus} close={close} />}
      {modal === 'history' && <FeedbackList p={p} close={close} />}
      {modal === 'plan' && focus && (
        <PlanSheet
          p={p}
          row={focus}
          links={links}
          link={link}
          boss={false}
          close={close}
          changes={
            <>
              {focus.budget != null && (
                <section className="op-budget">
                  <div className="between">
                    <span>
                      {focus.target || '投放金额'} · {yuan(focus.budget)}
                    </span>
                    <b>
                      已消耗{' '}
                      {focus.progress ??
                        (focus.budget ? Number(((focus.amount * 100) / focus.budget).toFixed(1)) : 0)}
                      %
                    </b>
                  </div>
                  <progress max={Math.max(focus.budget, focus.amount, 1)} value={focus.amount} />
                  <div className="between">
                    <small>
                      组件点击 {count(focus.visitors)} 人 · 点击率 {focus.ctr == null ? '—' : focus.ctr + '%'}
                    </small>
                    <small>
                      关注 {count(focus.follows)} · 空耗 {yuan(focus.waste)}
                    </small>
                  </div>
                </section>
              )}
              {progress && day.previous && (
                <div className="op-delta">
                  <small>较 {fmt(day.previous.at)} 上次记录</small>
                  <b>
                    消耗 +{yuan(progress.spend)}　点击{' '}
                    {progress.clicks === null ? '—' : '+' + progress.clicks}　添加{' '}
                    {progress.adds === null ? '—' : '+' + progress.adds}
                  </b>
                </div>
              )}
            </>
          }
          tools={
            <div className="op-plan-tools">
              {err && <div role="alert">{err}</div>}
              <div className="row">
                {active(focus) &&
                  (!follow[which] ? (
                    <>
                      <button className="btn primary" onClick={() => schedule(which, focus, 30)}>
                        30 分钟后复查
                      </button>
                      <button className="btn" onClick={() => schedule(which, focus, 120)}>
                        2 小时后复查
                      </button>
                    </>
                  ) : (
                    <button className="btn" onClick={() => schedule(which)}>
                      完成复查 · {time(new Date(follow[which].at).toISOString())}
                    </button>
                  ))}
                <button className="btn" disabled={rows.length < 2} onClick={() => show('compare')}>
                  对比
                </button>
                <button className="btn" onClick={() => show('suggest')}>
                  反馈运营
                </button>
              </div>
              <small>复查只在本机清单中提醒，实际投放请到海豚操作。</small>
              {related && (
                <div className="between">
                  <button className="r-link" onClick={() => show('code')}>
                    计划专属渠道码
                  </button>
                  <button className="r-link" onClick={() => p.jump?.('m1', '')}>
                    {live ? '已匹配 ' + samePlan.length + ' 人' : '客资来源'}
                  </button>
                </div>
              )}
            </div>
          }
        />
      )}
    </section>
  )
}
