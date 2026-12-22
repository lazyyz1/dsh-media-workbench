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
export function ConversionPanel({ v, ev, demo, period, setPeriod, salesOpen, content }) {
  const a = ev.ad
  const s = ev.m1
  const price = s?.direct && s.valid && ev.ad.spend != null ? money(Math.round(ev.ad.spend / s.valid)) : '—'
  return (
    <section className="paper conversion-panel">
      <div className="p-heading">
        <h3>投流与客资</h3>
        <small>
          按已确认的单片日数据汇总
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
              <span>平均添加成本</span>
              <strong>{money(a.cost)}</strong>
            </div>
            <div>
              <span>每位有效客户成本</span>
              <strong>{price}</strong>
            </div>
          </div>
          <div className="convert-path">
            {[
              ['总播放', count(a.views)],
              ['点击组件', count(a.visitors)],
              ['平台添加', count(a.adds)],
              [ev.sales && !s?.direct ? '有效咨询（整片）' : '有效客户', s?.direct ? count(s.valid) : ev.sales?.validConsults != null ? count(ev.sales.validConsults) : '—'],
            ].map(([k, n], i) => (
              <div className={'convert-box c' + i} key={k}>
                <small>{k}</small>
                <strong>{n}</strong>
                {i !== 3 && <IconChevronRight size={18} />}
              </div>
            ))}
          </div>
          <p className="p-foot">
            
            {a.visitors ? '点击后添加比例 ' + percent(a.adds, a.visitors) + '。' : ''}
            添加人数由平台统计，是否有效由销售确认。
          </p>
        </>
      ) : (
        <p className="p-empty">
          已收到发布记录，暂无已确认的单片消耗。请先在投流日报核对归属。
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
            {s||ev.sales ? '更新反馈' : '补反馈'}
          </button>
        )}
      </div>
      {ev.mismatched && <p className="warning">换过截图，请重新核对销售反馈，再看有效客户成本。</p>}
      {ev.sales ? <p className="p-foot">{ev.sales.businessDate} · {ev.sales.trackingCode}　净新增 {count(ev.sales.netNewLeads)} 人 · 有效咨询 {count(ev.sales.validConsults)} 人 · 成交 {count(ev.sales.closedDeals)} 人</p> : s ? (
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
