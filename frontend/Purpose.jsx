import { bookRoute, verdictLabel } from './MediaNav'
import { sampleFor, sufficient } from './bridge'
import { useState } from 'react'
import {
  IconPhotoPlus,
  IconLeaf,
  IconTargetArrow,
  IconArrowRight,
  IconChevronDown,
  IconBook2,
  IconSparkles,
  IconCheck,
  IconArrowUpRight,
  IconChevronRight,
  IconBulb,
  IconClipboardCheck,
} from '@tabler/icons-react'
import { count, money, percent, showMetric, TabSet, watchType, dateShort, readTime } from './main'
import {
  linkedCard,
  ns,
  makeURL,
  reviewURL,
  nextTopic,
  naturalMetrics,
  readOrganic,
  bookOf,
  lessonGoal,
} from './bridge'
import { probes, probeLabel, readMetrics, safeGet, flowKey } from './logic'

const value = (k, n) => (k === 'shares' || k === 'newFollows' ? count(n) : showMetric(k, n))
function Line({ source, metric }) {
  const vals = source.filter((x) => x.vals[metric] != null)
  const [idx, move] = useState(null)
  if (vals.length < 2) return null
  const first = Date.parse(vals[0].at),
    end = Date.parse(vals.at(-1).at)
  const max = Math.max(1, ...vals.map((x) => x.vals[metric])) * 1.12
  const points = vals.map(({ at, vals }) => ({
    x: 12 + ((Date.parse(at) - first) * 636) / Math.max(1, end - first),
    y: 128 - (115 * vals[metric]) / max,
    n: vals[metric],
    t: at,
  }))
  const shown = points[idx] || points.at(-1)
  const path = points.map(({ x, y }, i) => (i ? 'L' : 'M') + x + ' ' + y).join(' ')
  const prev = points.at(-2).n,
    last = points.at(-1).n,
    delta = last - prev
  return (
    <div className="organic-chart">
      <div className="chartvalue">
        <span>
          {shown.t.slice(5).replace('T', ' ')}　<b>{value(metric, shown.n)}</b>
        </span>
        <small>
          较上次记录　{delta > 0 ? '+' : ''}
          {metric === 'plays' && prev > 0
            ? percent(delta, prev)
            : metric === 'plays'
              ? count(delta)
              : +delta.toFixed(1) + ' 个百分点'}
        </small>
      </div>
      <div className="plotarea">
        <svg viewBox="0 0 660 138" preserveAspectRatio="none" aria-label="自然传播变化" role="img">
          <defs>
            <linearGradient id="washTeal" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#169b80" stopOpacity=".2" />
              <stop offset="1" stopColor="#169b80" stopOpacity=".01" />
            </linearGradient>
          </defs>
          {[32, 64, 96, 128].map((y) => (
            <path key={y} d={'M0 ' + y + ' H660'} stroke="#dfeae7" strokeDasharray="3 5" />
          ))}
          <path fill="url(#washTeal)" d={path + 'L648 128L12 128Z'} />
          <path d={path} stroke="#0d8d70" fill="none" strokeWidth="2.5" vectorEffect="non-scaling-stroke" />
        </svg>
        {points.map((q, i) => (
          <button
            aria-label={q.t + ' ' + value(metric, q.n)}
            key={q.t}
            style={{ left: q.x / 6.6 + '%', top: q.y / 1.38 + '%' }}
            onMouseEnter={() => move(i)}
            onFocus={() => move(i)}
            onClick={() => move(i)}
            className={shown === q ? 'now' : ''}
          />
        ))}
      </div>
      <div className="axis-labels">
        <small>{dateShort(vals[0].at.replace('T', ' '))}</small>
        <small>{dateShort(vals.at(-1).at.replace('T', ' '))}</small>
      </div>
    </div>
  )
}
const obsTitles = { plays: '播放量', hold3s: '3 秒留存', finishRate: '完播率' }
export function OrganicPanel({ v, natural, obs, demo, upload }) {
  const platformMode = false
  const rows = natural
  const latest = rows.at(-1)
  const [metric, pick] = useState('plays')
  const y = latest?.vals || {}
  return (
    <section className="paper organic-panel">
      <div className="p-heading">
        <h3>{platformMode ? '平台总量' : '自然传播'}表现</h3>
        <small>{demo ? '演示数据' : '作品后台'}</small>
      </div>
      {latest ? (
        <>
          <div className="primary-obs">
            {Object.entries(obsTitles).map(([k, t]) => (
              <button key={k} aria-pressed={metric === k} onClick={() => pick(k)}>
                <span>{t}</span>
                <strong>{value(k, y[k])}</strong>
              </button>
            ))}
          </div>
          <Line key={metric + platformMode} source={rows} metric={metric} />
          <div className="organic-secondary">
            {[
              ['avgWatchSec', '平均观看'],
              ['shares', '转发'],
              ['saves', '收藏'],
              ['comments', '评论'],
              ['newFollows', '新增关注'],
            ].map(([k, t]) => (
              <div key={k}>
                <small>{t}</small>
                <b>{value(k, y[k])}</b>
              </div>
            ))}
          </div>
          <p className="p-foot">
            {platformMode ? '平台总量可能包含付费流量，未用于自然流判断。' : ''}
            {demo ? '模拟发布后 72 小时。' : '统计至 ' + latest.at.replace('T', ' ') + '。'}
          </p>
        </>
      ) : (
        <div className="no-natural">
          <IconLeaf size={26} />
          <b>一张作品截图就能开始</b>
          <p>优先截到播放量、3 秒留存率和完播率。没有显示的指标可以留空。</p>
        </div>
      )}
    </section>
  )
}
export function ConversionPanel({ v, ev, demo, period, setPeriod, salesOpen, content }) {
  const a = ev.ad
  const s = ev.m1
  const price = s?.direct && s.valid && ev.ad.spend != null ? money(Math.round(ev.ad.spend / s.valid)) : '—'
  return (
    <section className="paper conversion-panel">
      <div className="p-heading">
        <h3>投流与客资</h3>
        <small>
          {demo
            ? '示例'
            : ev.capture
              ? '海豚截图 · ' + dateShort(ev.capture.at)
              : v.planUnknown
                ? '等待截图'
                : '海豚素材 · 计划累计'}
        </small>
      </div>
      {a?.spend != null || ev.capture ? (
        <>
          <div className="moneyline">
            <div>
              <span>投放消耗</span>
              <strong>{money(a.spend)}</strong>
            </div>
            <div>
              <span>每位净客资成本</span>
              <strong>{money(a.cost)}</strong>
            </div>
            <div>
              <span>每位有效客户成本</span>
              <strong>{price}</strong>
            </div>
          </div>
          <div className="convert-path">
            {[
              ['加热浏览', count(a.views)],
              ['点击组件', count(a.visitors)],
              ['净客资', count(a.adds)],
              ['有效客户', s?.direct ? count(s.valid) : '—'],
            ].map(([k, n], i) => (
              <div className={'convert-box c' + i} key={k}>
                <small>{k}</small>
                <strong>{n}</strong>
                {i !== 3 && <IconChevronRight size={18} />}
              </div>
            ))}
          </div>
          <p className="p-foot">
            {ev.capture ? '单条素材截图。' : demo ? '示例计划。' : '海豚素材报表累计。'}
            {a.visitors ? '点击后添加比例 ' + percent(a.adds, a.visitors) + '。' : ''}
            净客资是成功添加的人，是否有效由销售确认。
          </p>
        </>
      ) : (
        <p className="p-empty">
          {v.planUnknown
            ? '已收到发布记录，等你补充投流截图。'
            : '这条作品不在已有的素材报表中，可以补充单条截图。'}
        </p>
      )}
      {Object.keys(ev.content).length > 0 && (
        <div className="content-strip">
          <span>作品后台</span>
          <span>
            播放 <b>{count(ev.content.plays)}</b>
          </span>
          <span>
            3 秒留存 <b>{showMetric('hold3s', ev.content.hold3s)}</b>
          </span>
          <span>
            完播 <b>{showMetric('finishRate', ev.content.finishRate)}</b>
          </span>
        </div>
      )}
      <div className="p-divider" />
      <div className="p-heading">
        <h3>销售反馈</h3>
        {!demo && (
          <button className="p-link" onClick={salesOpen}>
            {s ? '更新反馈' : '补反馈'}
          </button>
        )}
      </div>
      {ev.mismatched && <p className="warning">换过截图，请重新核对销售反馈，再看有效客户成本。</p>}
      {s ? (
        <>
          <div className="salesbrief">
            <div className="m1seg">
              <b>
                {s.direct ? '来自投放' : '来自作品'} · 新增 {s.total} 人
              </b>
              {s.total > 0 && (
                <div className="j-slices">
                  {[s.valid, s.invalid, s.pending].map((n, i) => (
                    <i key={i} style={{ width: (n / s.total) * 100 + '%' }} />
                  ))}
                </div>
              )}
              <div className="j-labels">
                <span>有效 {s.valid}</span>
                <span>非目标 {s.invalid}</span>
                <span>待核实 {s.pending}</span>
              </div>
            </div>
            <div className="salesquote">
              <p>{s.feedback || s.tag}</p>
              <small>
                {s.won != null ? s.won + ' 人成交 · ' : ''}截至 {dateShort(s.asOf.replace('T', ' '))}
              </small>
            </div>
          </div>
          {!s.direct && <small>能确认来自这条视频，暂时无法算出投放带来的有效客户数。</small>}
        </>
      ) : (
        <p className="p-foot">等销售确认后，再看有多少人是有效客户。</p>
      )}
      {!demo && v.details.length > 0 && (
        <details className="sub">
          <summary>查看 {v.details.length} 个投放计划</summary>
          {v.details.map((q) => (
            <div className="record" key={q.key}>
              <small>
                {q.key} · {q.stamp}
              </small>
              <b>
                {money(q.spend)} · 添加 {q.add} 人
              </b>
            </div>
          ))}
        </details>
      )}
    </section>
  )
}
export function Verdict({
  canDraft,
  ins,
  related,
  goal,
  demo,
  openSave,
  next,
  prior,
  available,
  libraryState,
}) {
  return (
    <section className={'verdict paper ' + goal}>
      <div className="p-heading">
        <span className="small-cap">
          <IconSparkles size={16} />
          复盘建议
        </span>
        <small>{demo ? '示例' : '根据现有数据整理'}</small>
      </div>
      <h2>{ins.title}</h2>
      <p>{ins.reason}</p>
      {available && (
        <>
          <div className="change">
            <span>{ins.key === 'target' ? '建议' : '下一条'}</span>
            <b>{ins.action}</b>
          </div>
          {related && (
            <details className="prior-case">
              <summary>上次试过的做法 · {verdictLabel(related.verdict)}</summary>
              <p>
                《{related.title}》 · {related.comment || related.fact}
              </p>
              <b>{related.action}</b>
            </details>
          )}
          <div className="judgement-actions">
            <button className="btn primary" onClick={openSave} disabled={libraryState === 'loading'}>
              <IconBook2 size={16} />
              {prior ? '更新经验' : '存到知识库'}
            </button>
            {canDraft && (
              <button className="p-link" disabled={libraryState === 'loading'} onClick={next}>
                用这次复盘写选题 <IconArrowRight size={15} />
              </button>
            )}
            {prior && (
              <button className="mn-saved" onClick={() => (location.hash = bookRoute(demo, prior.key))}>
                <IconCheck size={15} />
                已保存 · 查看经验
              </button>
            )}
          </div>
        </>
      )}
    </section>
  )
}
export function LoopTrace({ v, goal, demo, metrics, obs, toast, update, book, evidence }) {
  const c = linkedCard(v)
  const [checked, affirm] = useState(false),
    [comment, write] = useState('')
  if (!c?.loop || !(c.loop.from || c.loop.refs?.length) || c.loop.goal!==goal) return null
  const r = c.loop
  const source = r.refs.find((x) => x.metric === r.metric && x.baseline != null)
  const value = metrics[r.metric],
    label = naturalMetrics[r.metric] || probes[r.metric] || '本轮问题'
  const key = 'verify-' + r.nonce + '-' + v.id
  const result = book.find((t) => t.key === key)
  const [left, right] = [source?.baseline, value].map((n) => (n == null ? '待补' : probeLabel(r.metric, n)))
  const sample = sampleFor(r.metric, evidence, obs)
  const currentEnough = value != null && sufficient(r.metric, sample)
  const enough = !!source?.enough && currentEnough
  const canVerify = checked && enough
  const verdict = canVerify
    ? (r.metric === 'cost' ? value < source.baseline : value > source.baseline)
      ? '初步支持'
      : '需要修正'
    : '证据不足'
  async function confirm() {
    const prev = result?.runs || []
    const created = new Date().toISOString()
    const why =
      comment.trim() ||
      (canVerify
        ? label + '从 ' + left + ' 到 ' + right + '，下一条再看看。'
        : '暂时不好比较，等两条视频的数据都齐了再看。')
    if (/1[3-9]\d{9}|https?:|微信号|电话号/.test(why)) return toast('请只记录不含身份和联系方式的结论。')
    const proof =
      goal === 'natural'
        ? { phase: [], observed: obs.at(-1)?.at, metrics }
        : {
            phase: [],
            spend: evidence.ad.spend,
            visitors: evidence.ad.visitors,
            adds: evidence.ad.adds,
            metrics,
            m1: evidence.m1 && { total: evidence.m1.total, valid: evidence.m1.valid },
          }
    const record = {
      key,
      source: v.id,
      title: v.title + ' · 后续效果',
      owner: v.owner,
      published: v.published,
      goal,
      metric: r.metric,
      baseline: value ?? null,
      priorValue: source?.baseline ?? null,
      example: demo,
      demo,
      round: Math.max(1, ...r.refs.map((x) => x.round || 1)) + 1,
      parent: null,
      created,
      fact: '这次想看' + r.action + ' ' + label + ' ' + left + ' → ' + right,
      action: verdict === '需要修正' ? '这次没改善，下次换个思路。原计划是' + r.action : r.action,
      verdict,
      comment: why,
      proof,
      enough: currentEnough,
      sampleSize: sample,
      result: value ?? null,
      verifiedAt: created,
      trace: r.refs.map((x) => x.key),
      runs: [
        ...prev,
        { verdict, comment: why, result: value ?? null, targetTitle: v.title, verifiedAt: created },
      ],
    }
    if (await update({ ...record, revision: result?.revision || 0, comparable: canVerify }))
      toast('已保存到知识库')
  }
  return (
    <section className="returning">
      <div className="j-head">
        <b>上次想改的地方，有效果吗？</b>
        <button
          className="j-link"
          onClick={() =>
            (location.hash = makeURL(sessionStorage.getItem('xsj-idea-loop-13/writer') || 'ops', {
              card: c.id,
            }))
          }
        >
          回看选题卡
        </button>
      </div>
      <p>{r.action}</p>
      {goal === r.goal ? (
        <>
          <small>
            {label}　上一条 {left}　这一条 {right}
          </small>
          {enough ? (
            <label className="can-verify">
              <input type="checkbox" checked={checked} onChange={(e) => affirm(e.target.checked)} />
              两条视频的平台、发布时长和观众相近，可以比较
            </label>
          ) : (
            <p>数据还不够，先记下观察，等数据齐了再判断。</p>
          )}
          <details className="verification">
            <summary>{result ? '已保存 · ' + verdictLabel(result.verdict) : '补一句自己的看法'}</summary>
            {result && <p>{result.comment}</p>}
            <input
              aria-label="这次的发现"
              placeholder="留给下次写稿的人"
              value={comment}
              onChange={(e) => write(e.target.value)}
            />
          </details>
          <button className="btn" onClick={confirm}>
            {result ? '更新这次结果' : '记到知识库'}
          </button>
        </>
      ) : (
        <small>该选题原定目标为{names[r.goal]}。</small>
      )}
    </section>
  )
}
