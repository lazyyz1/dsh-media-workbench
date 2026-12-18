import { useState, useRef } from 'react'
import {
  IconArrowRight,
  IconBulb,
  IconPhotoPlus,
  IconChevronRight,
  IconPlus,
  IconPencil,
  IconPlayerPlay,
  IconArrowsExchange,
} from '@tabler/icons-react'
import { clock, master, log, type App } from '../../model'
import { useMediaSource } from '../../shared/MediaPlayer'
import { retroFor } from '../../shared/Insights'
import { currentCard } from '../../storage'
import { capable } from '../../permissions'
import { brief } from '../../core/projection'
import { type Item, count, yuan } from '../haitun'
import { planRef } from '../trace'
import { Suggest } from '../Feedback'
import { type Film, type Span, advice, compareText, labels, spans, val, names, stamp, pct } from './insights'
import { Dialog } from './Modal'

function Clip({ v }: { v: Film }) {
  const [src, load] = useState(''),
    [error, fail] = useState(false),
    [seconds, measure] = useState(0),
    video = useRef<HTMLVideoElement>(null)
  useMediaSource(v.clip, load, fail)
  const points = [
    { at: 0, label: '开头' },
    { at: 3, label: '前 3 秒' },
    ...(seconds > 10
      ? [
          { at: seconds * 0.5, label: '中段' },
          { at: seconds - 4, label: '结尾' },
        ]
      : []),
  ]
  return (
    <>
      <div className="vi-player">
        {src && !error ? (
          <video
            playsInline
            controls
            preload="metadata"
            poster={v.image}
            ref={video}
            src={src}
            onLoadedMetadata={(e) => measure(e.currentTarget.duration)}
            onError={() => fail(true)}
          />
        ) : (
          <>
            {v.image && <img src={v.image} alt="作品封面" />}
            <small>暂无可播放预览</small>
          </>
        )}
      </div>
      {src && !error && (
        <div className="vi-cues">
          {points
            .filter((p) => p.at < seconds)
            .map((x) => (
              <button
                key={x.label}
                onClick={() => {
                  if (video.current) {
                    video.current.pause()
                    video.current.currentTime = x.at
                  }
                }}
              >
                <IconPlayerPlay size={12} />
                {clock(x.at)} {x.label}
              </button>
            ))}
        </div>
      )}
    </>
  )
}
function Note({ v, p, close, initial }: { v: Film; p: App; close: () => void; initial: string }) {
  const old = retroFor(p.db, v.card)
  const [note, write] = useState(old?.oneLineSummary || ''),
    [next, change] = useState(old?.nextVerify || initial),
    [busy, wait] = useState(false),
    [msg, warn] = useState('')
  async function save() {
    try {
      brief(note)
      if (next.trim()) brief(next)
    } catch (e) {
      return warn((e as Error).message)
    }
    wait(true)
    const ok = await p.save((d) => {
      const c = currentCard(d, v.card)
      if (!capable(p.me, '运营复盘') || master(c)?.id !== v.clip.id) throw Error('请核对权限和当前定稿')
      const previous = d.media.retros.find((r) => r.cardId === c.id && r.clipId === v.clip.id)
      const entry = {
        verdict: '观察',
        causes: [],
        sampleTag: null,
        improvements: [],
        evidenceBasis: '',
        reusablePractices: [],
        ...previous,
        cardId: c.id,
        clipId: v.clip.id,
        oneLineSummary: note.trim(),
        nextVerify: next.trim(),
        depth: previous && previous.depth !== 'auto' ? previous.depth : ('quick' as const),
        updatedBy: p.me.id,
        updatedAt: new Date().toISOString(),
      }
      d.media.retros = d.media.retros.filter((r) => r !== previous).concat(entry)
      log(c, p.me, '保存复盘笔记', 'retro.saved')
    }, '复盘已保存')
    wait(false)
    if (ok) close()
    else warn('没有保存，请刷新作品记录后重试。')
  }
  return (
    <Dialog title="复盘笔记" close={close}>
      <div className="vi-noteform">
        <b>{v.title}</b>
        <label>
          这次值得保留的做法
          <textarea
            placeholder="写下关键观察…"
            value={note}
            maxLength={300}
            onChange={(e) => write(e.target.value)}
          />
        </label>
        <label>
          下次验证什么
          <textarea value={next} onChange={(e) => change(e.target.value)} maxLength={300} />
        </label>
        {msg && <div role="alert">{msg}</div>}
        <button className="vi-btn primary" onClick={save} disabled={!note.trim() || busy}>
          保存笔记
        </button>
      </div>
    </Dialog>
  )
}
type ReviewProps = {
  p: App
  v: Film
  all: Film[]
  change: (s: Span) => void
  pick: (id: string) => void
  peer: string
  choose: (id: string) => void
  compared: boolean
  setCompare: (v: boolean) => void
  upload: (id: string) => void
  suggest: (f: Film, d: { title: string; note: string }) => void
  code: () => void
  plans: () => void
}
export function FilmReview({
  v,
  p,
  all,
  pick,
  change,
  peer,
  choose,
  compared,
  setCompare,
  upload,
  suggest,
  code,
  plans,
}: ReviewProps) {
  const [note, show] = useState(false)
  const others = all.filter((f) => f.id !== v.id)
  const b =
    others.find((f) => f.id === peer) ||
    others.find(
      (f) =>
        f.stat &&
        f.release.account === v.release.account &&
        f.stat.window === v.stat?.window &&
        f.stat.scope === v.stat?.scope,
    ) ||
    (compared ? others.find((f) => f.stat) || others[0] : undefined)
  const [test, detail] = advice(v, b?.release.account === v.release.account ? b : undefined)
  const notes = compareText(v, b)
  const memo = retroFor(p.db, v.card)
  const options = (rows: Film[]) =>
    rows.map((r) => (
      <option key={r.id} value={r.id}>
        {r.title} · {r.channel} / {r.release.name}
      </option>
    ))
  const read = (x: Film) => (
    <div className="vi-review-values">
      {names.map((f) => (
        <div key={f}>
          <span>
            {
              {
                plays: '播放量',
                hold3s: '3 秒留存',
                avgWatchSec: '平均播放时长',
                finishRate: '完播率',
                likes: '点赞',
                comments: '评论',
                saves: '收藏',
                shares: '转发',
                newFollows: '新增关注',
              }[f]
            }
          </span>
          <b>{val(f, x.stat?.[f])}</b>
        </div>
      ))}
    </div>
  )
  const ads = (x: Film) => [
    yuan(x.ad.spend),
    count(x.ad.adds),
    yuan(x.ad.cost),
    x.leads?.length ? count(x.leads.filter((l) => l.quality === '有效').length) : '—',
  ]
  const spendLabels = ['累计消耗', '平台添加', '添加成本', 'M1 有效']
  return (
    <div className="vi-review">
      <div className="vi-card vi-focus">
        <select aria-label="复盘作品" value={v.id} onChange={(e) => pick(e.target.value)}>
          {options(all)}
        </select>
        <Clip key={v.id} v={v} />
        <h2>{v.title}</h2>
        <small>
          {v.channel} · {v.release.name} · {stamp(v.release.at)} 发布
        </small>
        <div className="vi-actions">
          <button className="vi-link" onClick={() => p.jump?.('file', v.card.id)}>
            作品档案
            <IconArrowRight size={15} />
          </button>
          {v.channel === '视频号' && (
            <button className="vi-link" onClick={code}>
              渠道码
            </button>
          )}
          <button className="vi-link" onClick={() => upload(v.id)}>
            <IconPhotoPlus size={15} />
            补截图
          </button>
        </div>
      </div>
      <div className="vi-panels">
        <section className="vi-card">
          <div className="vi-caption">
            <h2>{compared ? '作品对比' : '数据表现'}</h2>
            <div className="vi-flex">
              <select
                aria-label="复盘观察期"
                value={v.window}
                onChange={(e) => change(e.target.value as Span)}
              >
                {['total', ...spans.slice(0, 3)].map((s) => (
                  <option key={s} value={s}>
                    {labels[s as Span]}
                  </option>
                ))}
              </select>
              <button
                disabled={!others.length}
                className="vi-btn small"
                onClick={() => {
                  setCompare(!compared)
                  if (compared) choose('')
                }}
              >
                <IconArrowsExchange size={16} />
                {compared ? '结束对比' : '对比作品'}
              </button>
            </div>
          </div>
          {compared && b ? (
            <>
              <div className="vi-comparepick">
                <small>对照作品</small>
                <select aria-label="对照作品" value={b.id} onChange={(e) => choose(e.target.value)}>
                  {options(others)}
                </select>
              </div>
              <div className="vi-cmp">
                <div>
                  <span>指标</span>
                  <b>{v.title}</b>
                  <b>{b.title}</b>
                </div>
                {names.map((k) => (
                  <div key={k}>
                    <span>
                      {
                        {
                          plays: '播放量',
                          finishRate: '完播率',
                          avgWatchSec: '平均播放时长',
                          hold3s: '3 秒留存',
                          comments: '评论',
                          shares: '转发',
                          newFollows: '新增关注',
                          likes: '点赞',
                          saves: '收藏',
                        }[k]
                      }
                    </span>
                    <b>{val(k, v.stat?.[k])}</b>
                    <b>{val(k, b.stat?.[k])}</b>
                  </div>
                ))}
                {spendLabels.map((k, i) => (
                  <div key={k}>
                    <span>{k}</span>
                    <b>{ads(v)[i]}</b>
                    <b>{ads(b)[i]}</b>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <>
              {v.stat ? (
                <>
                  <small>
                    {v.stat.scope === 'organic' ? '自然表现' : '平台总量，可能含投流'} ·{' '}
                    {labels[v.stat.window]} · {stamp(v.stat.observedAt)}
                    {v.stat.source === '合成示例' ? ' · 样片数据' : ''}
                  </small>
                  {read(v)}
                </>
              ) : (
                <div className="vi-zero">
                  这个观察期还没有记录。{' '}
                  <button className="vi-link" onClick={() => upload(v.id)}>
                    导入截图
                  </button>
                </div>
              )}
              <div className="vi-paid-line">
                {spendLabels.map((k, i) => (
                  <span key={k}>
                    {k}
                    <b>{ads(v)[i]}</b>
                  </span>
                ))}
              </div>
            </>
          )}
          <div className="vi-tail">
            <button className="vi-link" onClick={plans}>
              {v.linked.length ? '已关联 ' + v.linked.length + ' 个计划' : '核对投放关联'}
              <IconChevronRight size={14} />
            </button>
            <button className="vi-link" onClick={() => p.jump?.('m1', v.card.id)}>
              M1 客资来源
              <IconChevronRight size={14} />
            </button>
          </div>
        </section>
        <section className="vi-card vi-find">
          <div className="vi-caption">
            <h2>
              <IconBulb size={19} />
              复盘建议
            </h2>
            <button className="vi-link" onClick={() => show(true)}>
              <IconPencil size={15} />
              写笔记
            </button>
          </div>
          {b && !compared && (
            <button
              className="vi-reference"
              onClick={() => {
                choose(b.id)
                setCompare(true)
              }}
            >
              同账号对照 · {b.title} <IconChevronRight size={14} />
            </button>
          )}
          {notes.map((n, i) => (
            <p key={i}>{n}</p>
          ))}
          <div className="vi-idea">
            <b>{test}</b>
            <p>{detail}</p>
            {v.stat && (
              <button
                className="vi-btn small"
                onClick={() => suggest(v, { title: (v.title + ' · ' + test).slice(0, 105), note: detail })}
              >
                <IconPlus size={15} />
                生成选题建议
              </button>
            )}
          </div>
          {memo?.oneLineSummary && (
            <div className="vi-old">
              <b>上次复盘</b>
              <p>{memo.oneLineSummary}</p>
            </div>
          )}
        </section>
      </div>
      {note && <Note v={v} p={p} close={() => show(false)} initial={detail} />}
    </div>
  )
}
const cost = (x: Item) => (x.adds ? Math.round(x.amount / x.adds) : undefined)
const clickRate = (x: Item) =>
  x.visitors && x.adds != null && x.adds <= x.visitors ? (100 * x.adds) / x.visitors : undefined
function analysis(a: Item, b?: Item) {
  const first = cost(a),
    second = b && cost(b),
    r = clickRate(a),
    other = b && clickRate(b)
  const output: string[] = []
  if (a.adds == null) output.push('此计划缺少添加人数，不能计算添加成本。')
  else if (a.adds === 0)
    output.push(
      a.visitors
        ? '已有组件点击，仍未记录添加。先核对承接入口和加好友引导。'
        : '还没有可用的点击转化样本，先检查投放时长和曝光量。',
    )
  else output.push('累计消耗 ' + yuan(a.amount) + '，平台添加 ' + a.adds + ' 人，每人 ' + yuan(first) + '。')
  if (first != null && second != null && second > 0)
    output.push(
      first === second
        ? '两条计划的添加成本相同。'
        : '每人添加成本比对照计划' +
            (first > second ? '高 ' : '低 ') +
            pct(Math.abs(first / second - 1) * 100) +
            '。',
    )
  if (r != null && other != null && b?.visitors && a.visitors) {
    const delta = r - other
    if (a.adds && b.adds && a.amount && b.amount) {
      const click = a.amount / a.visitors,
        otherClick = b.amount / b.visitors
      const why =
        Math.abs(Math.log(click / otherClick)) > Math.abs(Math.log(r / other))
          ? '获取点击的成本'
          : '点击后的添加比例'
      output.push(
        '两条计划每位点击者的成本分别是 ' +
          yuan(Math.round(click)) +
          ' 和 ' +
          yuan(Math.round(otherClick)) +
          '。' +
          (first === second ? '' : '添加成本差异主要来自' + why + '。'),
      )
    }
    output.push(
      '组件点击后添加占比为 ' +
        pct(r) +
        '，对照为 ' +
        pct(other) +
        '。' +
        (Math.abs(delta) < 1
          ? '两者接近，重点比较获取点击的成本。'
          : delta < 0
            ? '点击后的添加比例偏低，优先检查引导内容与落地页是否一致。'
            : '点击后的添加比例更高，可对照两条视频的引导方式。'),
    )
  }
  if (a.owner !== b?.owner && b) output.push('两条计划来自不同账号。')
  if (a.target && b?.target && a.target !== b.target)
    output.push('两条计划投放目标不同，不能直接判定素材优劣。')
  if ((a.adds || 0) < 10 || (b && (b.adds || 0) < 10)) output.push('添加样本较少，结论仅供观察。')
  return output
}
export function PlanReview({
  initial,
  items,
  sample,
  plans,
  p,
}: {
  initial: string
  items: Item[]
  sample: boolean
  plans: () => void
  p: App
}) {
  const [one, set] = useState(initial),
    [two, choose] = useState(''),
    [feedback, open] = useState(false)
  const sorted = [...items].sort((a, b) => b.amount - a.amount)
  const a = sorted.find((r) => planRef(r) === one) || sorted[0]
  if (!a)
    return (
      <div className="vi-card vi-zero">
        导入海豚报表后即可复盘投放。
        <button className="vi-link" onClick={plans}>
          投放明细
        </button>
      </div>
    )
  const others = sorted.filter((r) => r !== a)
  const b =
    others.find((r) => planRef(r) === two) ||
    others.find((r) => r.owner === a.owner && r.adds && a.adds) ||
    others.find((r) => r.adds) ||
    others[0]
  const choices = (list: Item[]) =>
    list.map((r) => (
      <option key={planRef(r)} value={planRef(r)}>
        {r.title} · {r.id.slice(-5)}
      </option>
    ))
  const fields: [string, (p: Item) => string][] = [
    ['累计消耗', (x) => yuan(x.amount)],
    ['组件点击人数', (x) => count(x.visitors)],
    ['每人点击成本', (x) => yuan(x.visitors ? Math.round(x.amount / x.visitors) : undefined)],
    ['平台添加人数', (x) => count(x.adds)],
    ['点击后添加', (x) => pct(clickRate(x))],
    ['每人添加成本', (x) => yuan(cost(x))],
    ['新增关注', (x) => count(x.follows)],
  ]
  return (
    <div className="vi-planreview">
      <section className="vi-card">
        <div className="vi-caption">
          <h2>计划表现对比</h2>
          <button className="vi-link" onClick={plans}>
            查看计划明细
            <IconArrowRight size={15} />
          </button>
        </div>
        <small>{sample ? '海豚演示数据' : '海豚本机快照'} · 各计划最近一次累计数据</small>
        <div className="vi-cmp">
          <div>
            <span>选择视频</span>
            <select
              aria-label="复盘计划"
              value={planRef(a)}
              onChange={(e) => {
                set(e.target.value)
                choose('')
              }}
            >
              {choices(sorted)}
            </select>
            {b ? (
              <select aria-label="对照计划" value={planRef(b)} onChange={(e) => choose(e.target.value)}>
                {choices(others)}
              </select>
            ) : (
              <b>暂无对照</b>
            )}
          </div>
          <div>
            <span>被投账号</span>
            <b>{a.owner}</b>
            <b>{b?.owner}</b>
          </div>
          {fields.map(([n, f]) => (
            <div key={n}>
              <span>{n}</span>
              <b>{f(a)}</b>
              <b>{b ? f(b) : '—'}</b>
            </div>
          ))}
        </div>
      </section>
      <section className="vi-card vi-find">
        <div className="vi-caption">
          <h2>
            <IconBulb size={19} />
            投流复盘
          </h2>
        </div>
        <b>{a.title}</b>
        <div className="vi-analysis-glance">
          <span>
            每人添加成本<b>{yuan(cost(a))}</b>
          </span>
          <span>
            对照计划<b>{b ? yuan(cost(b)) : '—'}</b>
          </span>
          <span>
            每人相差
            <b>{b && cost(a) != null && cost(b) != null ? yuan(Math.abs(cost(a)! - cost(b)!)) : '—'}</b>
          </span>
        </div>
        {analysis(a, b).map((s, i) => (
          <p key={i}>{s}</p>
        ))}
        <div className="vi-idea">
          <b>下一步验证</b>
          <p>先对齐投放目标、预算、人群和时长，再只换一个变量。结合销售有效客资验证，避免只看添加成本。</p>
          <button className="vi-btn small" onClick={() => open(true)}>
            提素材建议
            <IconArrowRight size={15} />
          </button>
        </div>
      </section>
      {feedback && <Suggest p={p} plan={a} close={() => open(false)} />}
    </div>
  )
}
