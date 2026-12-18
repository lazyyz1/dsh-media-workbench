import { useEffect, useState, useLayoutEffect } from 'react'
import { createPortal } from 'react-dom'
import {
  IconArrowRight,
  IconArrowUpRight,
  IconChartBar,
  IconColumns,
  IconFileAnalytics,
  IconPhotoPlus,
  IconSearch,
  IconChevronRight,
  IconBulb,
  IconPlayerPlayFilled,
  IconArrowsSort,
} from '@tabler/icons-react'
import { type App, has } from '../../model'
import { capable } from '../../permissions'
import { readLinks, valid } from '../../PlanView'
import { type Day, type Days, type Item, count, yuan, vendor, today, avg } from '../haitun'
import { attribute, planRef, workRef } from '../trace'
import { OperatorDesk } from '../OperatorDesk'
import { SourceTool, useAttribution } from '../SourceReport'
import { Suggest, FeedbackList } from '../Feedback'
import { Dialog } from './Modal'
import { Upload } from './Upload'
import {
  type Film,
  type Span,
  spans,
  labels,
  videos,
  localData,
  plansByDate,
  sum,
  stamp,
  pct,
  titleText,
} from './insights'
import { FilmReview, PlanReview } from './ReviewPanel'
import './videos.css'

const nav = ['数据总览', '作品分析', '智能复盘'] as const
type Tab = (typeof nav)[number]
type Props = {
  p: App
  days: Days
  day: Day
  when: string
  dates: string[]
  pick: (s: string) => void
  update: () => void
}
const datesLabel = (s: string) => stamp(s).slice(0, 5)
const enabled = (p: App) => capable(p.me, '运营复盘')
function Reach({ rows }: { rows: Film[] }) {
  const [metric, set] = useState<'plays' | 'likes' | 'shares'>('plays'),
    [hover, over] = useState(-1)
  const metrics = [
    ['plays', '播放量'],
    ['likes', '点赞'],
    ['shares', '转发'],
  ] as const
  const samples = rows.filter((f) => f.stat)
  // 比较同一组发布记录，避免样本条数变化被看成增长。
  const full = samples.filter((f) =>
    f.snapshots.every((x) => x?.[metric] != null && x.scope === f.stat?.scope),
  )
  const cohort = full.length ? full : samples
  const dots = spans.map((s, i) => {
    const filtered = cohort.map((f) => f.snapshots[i]).filter((x) => x?.[metric] != null)
    return {
      label: s === 'total' ? '累计' : labels[s],
      num:
        filtered.length === cohort.length && filtered.every((o) => o?.scope === filtered[0]?.scope)
          ? sum(filtered, (o) => o?.[metric])
          : undefined,
      n: filtered.length,
    }
  })
  const plot = dots.flatMap((d, i) =>
    d.num != null
      ? [
          {
            ...d,
            num: d.num,
            x: 36 + i * 208,
            y: 106 - (86 * d.num) / Math.max(1, ...dots.map((r) => r.num || 0)),
          },
        ]
      : [],
  )
  const line = plot
    .map((point, i) => {
      if (!i) return 'M ' + point.x + ' ' + point.y
      const a = plot[i - 1],
        mid = (a.x + point.x) / 2
      return ' C ' + mid + ' ' + a.y + ', ' + mid + ' ' + point.y + ', ' + point.x + ' ' + point.y
    })
    .join('')
  return (
    <section className="vi-card vi-reach">
      <div className="vi-caption">
        <h2>作品表现</h2>
        <small>
          {rows.some((v) => v.example) ? '含样片 · ' : ''}已收录 {samples.length} / {rows.length} 条
          {full.length > 0 && full.length !== samples.length ? ' · 趋势 ' + full.length + ' 条' : ''}
        </small>
      </div>
      <div className="vi-key">
        {metrics.map(([k, t]) => (
          <button
            key={k}
            aria-pressed={metric === k}
            onClick={() => {
              set(k)
              over(-1)
            }}
          >
            <span>{t}</span>
            <strong>{count(sum(samples, (f) => f.stat?.[k]))}</strong>
          </button>
        ))}
      </div>
      {plot.length > 1 ? (
        <div className="vi-chart" onMouseLeave={() => over(-1)}>
          <svg
            viewBox="0 0 696 125"
            preserveAspectRatio="none"
            role="img"
            aria-label={'各观察期' + metrics.find((m) => m[0] === metric)?.[1]}
          >
            <defs>
              <linearGradient id="viArea" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor="#326df0" stopOpacity=".23" />
                <stop offset="1" stopColor="#326df0" stopOpacity=".01" />
              </linearGradient>
            </defs>
            {[23, 65, 107].map((y) => (
              <path key={y} stroke="#e4eaf4" strokeDasharray="3 4" d={'M0 ' + y + ' H696'} />
            ))}
            <path fill="url(#viArea)" d={line + ' L ' + plot.at(-1)!.x + ' 116 L ' + plot[0].x + ' 116 Z'} />
            <path d={line} fill="none" stroke="#366beb" strokeWidth="2.5" vectorEffect="non-scaling-stroke" />
          </svg>
          {dots.map((d, i) => {
            const pos = plot.find((p) => p.x === 36 + 208 * i)
            return (
              <button
                key={i}
                style={{ left: ((36 + i * 208) / 696) * 100 + '%' }}
                onFocus={() => over(i)}
                onBlur={() => over(-1)}
                onMouseEnter={() => over(i)}
                onClick={() => over(i)}
                aria-label={d.label + ' ' + count(d.num)}
              >
                {pos && <i style={{ top: (pos.y / 125) * 100 + '%' }} />}
                <span>{d.label}</span>
                {hover === i && (
                  <b>
                    {count(d.num)} · {d.n} 条
                  </b>
                )}
              </button>
            )
          })}
        </div>
      ) : (
        <div className="vi-nochart">
          {plot.length
            ? '已有一组观测值，补齐其他观察期后可看变化。'
            : '还没有对应指标，导入发布后台截图后查看。'}
        </div>
      )}
    </section>
  )
}
function Paid({
  d,
  date,
  open,
  importDay,
  review,
  missing,
}: {
  d: Day
  date: string
  open: () => void
  importDay: () => void
  review: () => void
  missing: number
}) {
  const s = d.summary
  return (
    <section className="vi-card vi-paid">
      <div className="vi-caption">
        <h2>{date === today() ? '今日投流' : date.slice(5).replace('-', '/') + ' 投流'}</h2>
        <button className="vi-link" onClick={open}>
          投放明细
          <IconChevronRight size={14} />
        </button>
      </div>
      <div className="vi-cost">
        <div>
          <span>消耗金额</span>
          <strong>{yuan(s?.spend)}</strong>
        </div>
        <div className="vi-rate">
          <span>平台添加</span>
          <strong>
            {count(s?.adds)}
            <small> 人</small>
          </strong>
        </div>
        <div>
          <span>添加成本 / 人</span>
          <strong>{yuan(s ? avg(s) : undefined)}</strong>
        </div>
      </div>
      <div className="vi-strip">
        {[
          { name: '组件点击', value: count(s?.visitors) + ' 人' },
          {
            name: '点击后添加',
            value: s?.visitors && s.adds <= s.visitors ? pct((100 * s.adds) / s.visitors) : '—',
          },
        ].map((x) => (
          <span key={x.name}>
            {x.name}
            <b>{x.value}</b>
          </span>
        ))}
      </div>
      <div className="vi-snapshot">
        <button onClick={open}>
          <span>
            {d.plans?.length || 0} 个计划{missing ? ' · ' + missing + ' 个待关联' : ''}
          </span>
        </button>
        <button className="vi-link" onClick={review}>
          投流复盘 <IconArrowRight size={15} />
        </button>
      </div>
      <footer>
        <small>
          {d.sample ? '海豚演示数据' : '海豚智投快照'} ·{' '}
          {d.saved || d.loaded ? stamp(d.saved || d.loaded || '') : '暂无汇总'}
        </small>
        <button className="vi-link" onClick={importDay}>
          导入报表
        </button>
      </footer>
    </section>
  )
}
function Poster({ v }: { v: Film }) {
  return (
    <span className="vi-poster">
      {v.image && <img src={v.image} alt="" />}
      <IconPlayerPlayFilled size={12} />
    </span>
  )
}
type Sort = 'at' | 'plays' | 'hold3s' | 'finishRate' | 'engage' | 'spend' | 'cost'
const orderValue = (r: Film, k: Sort) =>
  k === 'at'
    ? Date.parse(r.release.at)
    : k === 'engage'
      ? r.engage
      : k === 'spend' || k === 'cost'
        ? r.ad[k]
        : r.stat?.[k]
function List({
  items,
  all,
  detail,
  compare,
  upload,
  analysis,
  showMore,
  period,
  change,
  scope,
  filter,
  search,
  write,
  platform,
  setPlatform,
  pair,
  select,
  source,
  plans,
  pool,
  leadCount,
  diagnose,
  mark,
  noAd,
}: {
  items: Film[]
  all: Film[]
  detail: (f: Film) => void
  compare: () => void
  upload: (id: string) => void
  analysis: boolean
  showMore: () => void
  period: Span
  change: (s: Span) => void
  scope: string
  filter: (s: string) => void
  search: string
  write: (v: string) => void
  platform: string
  setPlatform: (s: string) => void
  pair: string[]
  select: (x: string[]) => void
  pool: Item[]
  leadCount?: number
  diagnose: (id: string) => void
  mark: (f: Film) => void
  noAd: string[]
  source: () => void
  plans: () => void
}) {
  const [sort, set] = useState<Sort>('at'),
    [desc, flip] = useState(true),
    [account, choose] = useState(''),
    [paid, setPaid] = useState(false)
  const isAd = paid && analysis
  const loose = pool.filter(
    (p) =>
      !all.some((f) => f.linked.some((x) => planRef(p) === planRef(x))) &&
      [p.title, p.owner, p.id].join(' ').includes(search.trim()),
  )
  const hasLoose = isAd && loose.length > 0 && platform !== '抖音' && !account
  const confirmed = (v: Film) => !v.linked.length && noAd.includes(v.id)
  const visible = items
    .filter(
      (v) =>
        (!isAd || v.linked.length > 0) &&
        (!analysis || !account || account === v.release.account) &&
        (!search || titleText(v.card, v.release).includes(search.trim()) || v.by.includes(search.trim())) &&
        (scope === '全部' ||
          (scope === '待补数据'
            ? !v.stat
            : scope === '已关联投流'
              ? v.linked.length
              : scope === '未投流'
                ? confirmed(v)
                : !v.linked.length && !confirmed(v))),
    )
    .sort((a, b) => {
      const x = orderValue(a, sort),
        y = orderValue(b, sort)
      return x == null ? (y == null ? 0 : 1) : y == null ? -1 : desc ? y - x : x - y
    })
  const col = (k: Sort, label: string) => (
    <button
      onClick={() => {
        flip(sort === k ? !desc : true)
        set(k)
      }}
    >
      {label}
      {sort === k ? desc ? ' ↓' : ' ↑' : <IconArrowsSort size={12} />}
    </button>
  )
  return (
    <section className="vi-card vi-list">
      <div className="vi-caption vi-listtop">
        <h2>
          {isAd ? '投流作品' : analysis ? '作品明细' : '全部视频'}{' '}
          <small>
            {isAd
              ? '已关联 ' + visible.length + ' 条发布记录'
              : new Set(visible.map((r) => r.card.id)).size + ' 条作品 · ' + visible.length + ' 次发布'}
          </small>
        </h2>
        <div className="vi-flex">
          {analysis && (
            <div className="vi-seg">
              <button
                aria-pressed={!paid}
                onClick={() => {
                  setPaid(false)
                  set('at')
                }}
              >
                作品数据
              </button>
              <button
                aria-pressed={paid}
                onClick={() => {
                  setPaid(true)
                  filter('全部')
                  choose('')
                  setPlatform('')
                  select([])
                  set('spend')
                }}
              >
                投流数据
              </button>
            </div>
          )}
          <label className="vi-search">
            <IconSearch size={16} />
            <input
              aria-label="搜索视频"
              value={search}
              placeholder="搜索视频或账号"
              onChange={(e) => write(e.target.value)}
            />
          </label>
          {(!isAd || visible.length > 1) && (
            <button className="vi-btn small" onClick={compare}>
              <IconColumns size={16} />
              {pair.length ? '对比已选 ' + pair.length : '对比作品'}
            </button>
          )}
        </div>
      </div>
      <div className="vi-filters">
        <select
          value={platform}
          aria-label="平台"
          onChange={(e) => {
            setPlatform(e.target.value)
            choose('')
          }}
        >
          <option value="">全部平台</option>
          <option>视频号</option>
          <option>抖音</option>
        </select>
        {!isAd && (
          <select aria-label="投放筛选" value={scope} onChange={(e) => filter(e.target.value)}>
            {['全部', '已关联投流', '未投流', '待核对', '待补数据'].map((v, i) => (
              <option key={v} value={v}>
                {i ? v : '全部状态'}
              </option>
            ))}
          </select>
        )}
        {analysis && (
          <select aria-label="发布账号" value={account} onChange={(e) => choose(e.target.value)}>
            <option value="">全部账号</option>
            {Array.from(
              new Map(
                all
                  .filter((r) => !platform || platform === r.channel)
                  .map((v) => [v.release.account, v.release.name]),
              ),
            ).map(([id, n]) => (
              <option key={id} value={id}>
                {n}
              </option>
            ))}
          </select>
        )}
        {!isAd ? (
          <select aria-label="作品观察期" value={period} onChange={(e) => change(e.target.value as Span)}>
            {(['total', '24h', '72h', '7d'] as Span[]).map((s) => (
              <option key={s} value={s}>
                {s === 'total' ? '最新数据' : '发布后 ' + labels[s]}
              </option>
            ))}
          </select>
        ) : (
          <button className="vi-link" onClick={plans}>
            核对计划关联
          </button>
        )}
        {analysis && (
          <button className="vi-link" onClick={source}>
            M1 客资来源 <IconArrowRight size={14} />
          </button>
        )}
        {pair.length > 0 && (
          <button className="vi-link" onClick={() => select([])}>
            清除选择
          </button>
        )}
        {!analysis && leadCount != null && (
          <button className="vi-link" onClick={source}>
            M1 快照 · 首次新增 {leadCount} 人
          </button>
        )}
        {!analysis && (
          <button className="vi-link vi-more" onClick={showMore}>
            作品分析 <IconArrowRight size={14} />
          </button>
        )}
      </div>
      {visible.length > 0 && (
        <div className="vi-scroll">
          <div className="vi-table">
            <div className="vi-row vi-th">
              <span />
              {col('at', '作品 / 发布账号')}
              {col('plays', '播放量')}
              {isAd ? col('spend', '累计消耗') : col('hold3s', '3 秒留存')}
              {isAd ? <span>平台添加</span> : col('finishRate', '完播率')}
              {isAd ? col('cost', '添加成本') : col('engage', '互动量')}
              <span>{isAd ? 'M1 有效' : '投流关联'}</span>
              <span />
            </div>
            {visible.map((v) => {
              const picked = pair.includes(v.id)
              return (
                <div className={'vi-row' + (picked ? ' selected' : '')} key={v.id} onClick={() => detail(v)}>
                  <label onClick={(e) => e.stopPropagation()}>
                    <input
                      type="checkbox"
                      aria-label={'对比 ' + v.title + ' ' + v.channel}
                      checked={picked}
                      disabled={!picked && pair.length >= 2}
                      onChange={() => select(picked ? pair.filter((x) => x !== v.id) : [...pair, v.id])}
                    />
                  </label>
                  <button className="vi-name">
                    <Poster v={v} />
                    <span>
                      <b>{v.title}</b>
                      <small>
                        {v.channel} · {v.release.name} · {datesLabel(v.release.at)}
                        {v.example ? ' · 样片' : ''}
                      </small>
                    </span>
                  </button>
                  <div className="vi-play">
                    {v.stat ? (
                      <>
                        <b>{count(v.stat.plays)}</b>
                        <small>
                          {v.stat.scope === 'organic' ? '自然' : '总量'} · {labels[v.stat.window]}
                        </small>
                      </>
                    ) : (
                      <button
                        className="vi-link"
                        onClick={(e) => {
                          e.stopPropagation()
                          upload(v.id)
                        }}
                      >
                        补截图
                      </button>
                    )}
                  </div>
                  <span>{isAd ? yuan(v.ad.spend) : pct(v.stat?.hold3s)}</span>
                  <span>
                    {isAd ? (
                      count(v.ad.adds)
                    ) : (
                      <div className="vi-meter">
                        {pct(v.stat?.finishRate)}
                        {v.stat?.finishRate != null && (
                          <i>
                            <i style={{ width: v.stat.finishRate + '%' }} />
                          </i>
                        )}
                      </div>
                    )}
                  </span>
                  <span>{isAd ? yuan(v.ad.cost) : count(v.engage)}</span>
                  <span>
                    {isAd ? (
                      v.leads?.length ? (
                        count(v.leads.filter((l) => l.quality === '有效').length)
                      ) : (
                        '—'
                      )
                    ) : v.linked.length ? (
                      <em>{v.linked.length} 个计划</em>
                    ) : (
                      <button
                        className="vi-mark"
                        onClick={(e) => {
                          e.stopPropagation()
                          mark(v)
                        }}
                      >
                        {confirmed(v) ? '未投流' : '待核对'}
                      </button>
                    )}
                  </span>
                  <button
                    className="vi-link"
                    onClick={(e) => {
                      e.stopPropagation()
                      detail(v)
                    }}
                  >
                    复盘
                    <IconChevronRight size={14} />
                  </button>
                </div>
              )
            })}
          </div>
        </div>
      )}
      {!visible.length && !hasLoose && (
        <div className="vi-zero">
          {all.length ? '没有符合条件的作品，试试更换筛选。' : '回填平台发布链接后，作品会出现在这里。'}
        </div>
      )}

      {hasLoose && (
        <div className="vi-loose">
          <div className="vi-caption">
            <h2>
              待关联的海豚计划 <small>{loose.length} 个 · 各计划累计</small>
            </h2>
            <span />
          </div>
          {loose.map((r) => (
            <button key={planRef(r)} onClick={() => diagnose(planRef(r))}>
              <span>
                <b>{r.title}</b>
                <small>
                  {r.owner} · {r.status}
                </small>
              </span>
              <span>
                {yuan(r.amount)}
                <small>累计消耗</small>
              </span>
              <span>
                {count(r.adds)} 人<small>平台添加</small>
              </span>
              <span>
                {yuan(r.adds ? Math.round(r.amount / r.adds) : undefined)}
                <small>添加成本</small>
              </span>
              <span className="vi-link">
                复盘 <IconChevronRight size={14} />
              </span>
            </button>
          ))}
        </div>
      )}
      <footer>
        {isAd
          ? '平台添加与销售有效客资分别统计。计划累计数不与日报相加。'
          : '互动量为点赞、评论与转发之和。投流状态可点开核对。'}
        缺失数据用「—」标记。
      </footer>
    </section>
  )
}
const flagKey = 'xsj-ops-observation-v1/nopaid'
function readFlags(): string[] {
  try {
    const xs = JSON.parse(localStorage.getItem(flagKey) || '[]')
    return Array.isArray(xs) ? xs.filter((k) => typeof k === 'string') : []
  } catch {
    return []
  }
}
export function VideoDesk(props: Props) {
  const { p, day, days, when, update } = props
  const [root, mount] = useState<HTMLElement | null>(null)
  const first = new URLSearchParams(location.search).get('view')
  const [page, setPage] = useState<Tab>(
      first === 'review' || first === 'paid' ? '智能复盘' : first === 'list' ? '作品分析' : '数据总览',
    ),
    [plans, openPlans] = useState(false),
    [period, change] = useState<Span>('total'),
    [platform, setPlatform] = useState(''),
    [search, write] = useState(''),
    [scope, filter] = useState('全部'),
    [range, setRange] = useState('30')
  const [local, read] = useState(localData),
    [links, syncLinks] = useState(readLinks)
  const [active, focus] = useState(''),
    [pair, select] = useState<string[]>([]),
    [peer, ref] = useState('')
  const [mode, show] = useState(''),
    [files, list] = useState<File[]>([]),
    [selected, set] = useState(''),
    [draft, idea] = useState<{ title: string; note: string }>()
  const [view, side] = useState<'video' | 'ad'>(first === 'paid' ? 'ad' : 'video')
  const [compared, compare] = useState(false)
  const [plan, selectPlan] = useState('')
  function diagnose(id = '') {
    go('智能复盘')
    side('ad')
    selectPlan(id)
  }
  const [noAd, confirm] = useState<string[]>(readFlags)
  function mark(v: Film) {
    const old = readFlags(),
      flagged = old.includes(v.id)
    const next = flagged ? old.filter((x) => x !== v.id) : [...old, v.id]
    try {
      localStorage.setItem(flagKey, JSON.stringify(next))
      confirm(next)
      close()
      p.toast(flagged ? '已清除标记' : '已标记为未投流')
    } catch {
      p.toast('本机无法保存标记')
    }
  }
  const { live, codes } = useAttribution(),
    sales = live ? attribute(live, codes).items : undefined
  const all = videos(p.db, days, links, local, sales, period)
  const latest = period === 'total' ? all : videos(p.db, days, links, local, sales, 'total')
  const since = range === 'all' ? 0 : Date.parse(today() + 'T00:00:00+08:00') - (Number(range) - 1) * 864e5
  const visible = (v: Film) => (!platform || platform === v.channel) && Date.parse(v.release.at) >= since
  const rows = all.filter(visible)
  const pool = plansByDate(days),
    missing = (day.plans || []).filter(
      (r) => !p.db.cards.some((c) => valid(c) && links[planRef(r)] === workRef(c)),
    ).length
  const current = all.find((v) => v.id === active) || all.find((v) => v.stat) || all[0]
  const chosen = all.find((v) => v.id === selected)
  const can = enabled(p)
  function openUpload(id = '', files: File[] = []) {
    if (!can) {
      p.toast('需要运营复盘权限')
      return
    }
    set(id)
    list(files)
    show('capture')
  }
  function go(t: Tab) {
    setPage(t)
    openPlans(false)
    compare(false)
    if (t === '智能复盘') {
      side('video')
      selectPlan('')
    }
    window.scrollTo(0, 0)
  }
  function fullPlans() {
    openPlans(true)
    window.scrollTo(0, 0)
  }
  function inspect(v: Film) {
    go('智能复盘')
    focus(v.id)
    ref('')
  }
  function comparePair() {
    const picks = pair.map((id) => all.find((r) => r.id === id)).filter((f): f is Film => !!f)
    const match = picks[0] || rows.find((v) => v.stat) || rows[0] || all[0]
    if (!match || all.length < 2) return p.toast('发布两条视频后即可比较')
    inspect(match)
    ref(picks[1]?.id || '')
    compare(true)
  }
  const close = () => show('')
  useLayoutEffect(() => {
    mount(document.getElementById('vi-nav'))
  }, [])
  useEffect(() => {
    const sync = () => {
      read(localData())
      syncLinks(readLinks())
      confirm(readFlags())
    }
    window.addEventListener('storage', sync)
    window.addEventListener('vi-links', sync)
    return () => {
      window.removeEventListener('storage', sync)
      window.removeEventListener('vi-links', sync)
    }
  }, [])
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (
        mode ||
        document.querySelector('dialog[open]') ||
        ['INPUT', 'TEXTAREA'].includes((e.target as HTMLElement)?.tagName)
      )
        return
      const f = Array.from(e.clipboardData?.files || [])
      if (f.length) {
        e.preventDefault()
        openUpload(page === '智能复盘' && view === 'video' && !plans ? current?.id : '', f)
      }
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  })
  const [drag, over] = useState(false)
  const suggest = (v: Film, text: { title: string; note: string }) => {
    idea(text)
    set(v.id)
    show('draft')
  }
  return (
    <div
      className="vi-shell"
      onDragOver={(e) => {
        if (!mode && e.dataTransfer.types.includes('Files')) {
          e.preventDefault()
          e.stopPropagation()
          over(true)
        }
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) over(false)
      }}
      onDrop={(e) => {
        e.preventDefault()
        e.stopPropagation()
        over(false)
        if (!mode && e.dataTransfer.files.length) openUpload('', Array.from(e.dataTransfer.files))
      }}
    >
      {root &&
        createPortal(
          nav.map((n, i) => {
            const I = [IconChartBar, IconFileAnalytics, IconBulb][i]
            return (
              <button
                key={n}
                className={n === page ? 'on' : ''}
                aria-current={n === page ? 'page' : undefined}
                onClick={() => go(n)}
              >
                <I size={17} />
                {n}
              </button>
            )
          }),
          root,
        )}
      <main className="vi-page">
        <header className="vi-title">
          <div className="vi-flex">
            {plans ? (
              <button className="vi-link" onClick={() => openPlans(false)}>
                ← 返回{page}
              </button>
            ) : (
              <h1>{page === '数据总览' ? '视频数据总览' : page}</h1>
            )}
            {!plans && page !== '智能复盘' && (
              <select aria-label="作品发布日期" value={range} onChange={(e) => setRange(e.target.value)}>
                <option value="7">近 7 天发布</option>
                <option value="30">近 30 天发布</option>
                <option value="all">全部发布日期</option>
              </select>
            )}
          </div>
          <div className="vi-flex vi-entry">
            {page === '智能复盘' && !plans && (
              <button className="vi-btn" onClick={() => show('history')}>
                选题反馈{p.db.media.adFeedback?.length ? ' · ' + p.db.media.adFeedback.length : ''}
              </button>
            )}
            <a href={vendor} target="_blank" rel="noopener noreferrer" className="vi-btn">
              海豚智投 <IconArrowUpRight size={16} />
            </a>
            {can && (
              <button className="vi-btn primary" onClick={() => openUpload()}>
                <IconPhotoPlus size={17} />
                导入截图
              </button>
            )}
          </div>
        </header>
        {plans ? (
          <OperatorDesk
            p={p}
            day={props.day}
            when={when}
            dates={props.dates}
            pick={props.pick}
            update={update}
          />
        ) : (
          <>
            {page === '数据总览' && (
              <div className="vi-top">
                <Reach rows={latest.filter(visible)} />
                <Paid
                  review={() => diagnose()}
                  d={day}
                  date={when}
                  open={fullPlans}
                  importDay={update}
                  missing={missing}
                />
              </div>
            )}
            {page !== '智能复盘' ? (
              <List
                items={rows}
                leadCount={sales?.length}
                pool={pool}
                diagnose={diagnose}
                mark={(v) => {
                  set(v.id)
                  show('flag')
                }}
                noAd={noAd}
                all={all}
                detail={inspect}
                compare={comparePair}
                upload={openUpload}
                analysis={page === '作品分析'}
                showMore={() => go('作品分析')}
                period={period}
                change={change}
                scope={scope}
                filter={filter}
                search={search}
                write={write}
                platform={platform}
                setPlatform={setPlatform}
                pair={pair}
                select={select}
                source={() => p.jump?.('m1', '')}
                plans={fullPlans}
              />
            ) : (
              <>
                <div className="vi-rev-tabs">
                  <div className="vi-seg">
                    <button aria-pressed={view === 'video'} onClick={() => side('video')}>
                      作品复盘
                    </button>
                    <button aria-pressed={view === 'ad'} onClick={() => side('ad')}>
                      投流复盘
                    </button>
                  </div>
                  <small>本机分析 · 按已记录的数据生成</small>
                </div>
                {view === 'ad' ? (
                  <PlanReview initial={plan} items={pool} sample={!!day.sample} plans={fullPlans} p={p} />
                ) : current ? (
                  <FilmReview
                    p={p}
                    v={current}
                    all={all}
                    change={change}
                    pick={(id) => {
                      focus(id)
                      ref('')
                    }}
                    peer={peer}
                    choose={ref}
                    compared={compared}
                    setCompare={compare}
                    upload={openUpload}
                    suggest={suggest}
                    code={() => {
                      set(current.id)
                      show('code')
                    }}
                    plans={fullPlans}
                  />
                ) : (
                  <div className="vi-card vi-zero">发布回填后即可开始作品复盘。</div>
                )}
              </>
            )}
          </>
        )}
      </main>
      {drag && <div className="vi-target">松开导入作品截图</div>}
      {mode === 'flag' && chosen && (
        <Dialog title="作品投流状态" close={close}>
          <div className="vi-noteform">
            <b>
              {chosen.title} · {chosen.channel}
            </b>
            <p>当前没有关联的海豚计划。仅在明确没有投放时标记为未投流。</p>
            <div className="vi-flex">
              <button className="vi-btn" onClick={() => mark(chosen)}>
                {noAd.includes(chosen.id) ? '取消未投流标记' : '确认未投流'}
              </button>
              {chosen.channel === '视频号' && (
                <button
                  className="vi-btn primary"
                  onClick={() => {
                    close()
                    fullPlans()
                  }}
                >
                  去关联计划
                </button>
              )}
            </div>
          </div>
        </Dialog>
      )}
      {mode === 'capture' && (
        <Upload
          p={p}
          films={all}
          files={files}
          selected={selected}
          changed={() => read(localData())}
          close={close}
        />
      )}
      {mode === 'draft' && chosen && <Suggest p={p} asset={chosen.card} draft={draft} close={close} />}
      {mode === 'history' && <FeedbackList p={p} receive={has(p.me, '交稿')} close={close} />}
      {mode === 'code' && chosen && <SourceTool p={p} card={chosen.card.id} close={close} />}
    </div>
  )
}
