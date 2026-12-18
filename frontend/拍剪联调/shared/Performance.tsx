import { useState } from 'react'
import { type Card, type OrganicSnapshot, type App, windows, receiptsFor, now } from '../model'
import type { Summary } from '../core/projection'
import { money, format, organicFor } from './Insights'
import { capable } from '../permissions'
import { currentCard } from '../storage'
const windowLabel = { '24h': '24h', '72h': '72h', '7d': '7天', total: '累计' }
const fields = {
  plays: '播放',
  avgWatchSec: '均播秒数',
  hold2s: '2s 留存%',
  hold3s: '3s 留存%',
  hold5s: '5s 留存%',
  finishRate: '完播率%',
  likes: '赞',
  comments: '评',
  saves: '藏',
  shares: '转',
  profileVisits: '主页访问',
  newFollows: '新增关注',
  organicAdds: '自然加微',
}
const required = ['plays', 'likes', 'comments', 'saves', 'shares']
export function Natural({ c, p, edit }: { c: Card; p: App; edit: boolean }) {
  const [adding, add] = useState(false)
  const receipts = receiptsFor(c)
  const samples = organicFor(p.db, c)
  if (!receipts.length) return <p>暂无有效发布回执。</p>
  return (
    <div className="stack">
      <div className="between">
        <h3>发布账号 × 观测窗</h3>
        {edit && (
          <button className="btn" onClick={() => add(!adding)}>
            {adding ? '取消补录' : '补录自然数据'}
          </button>
        )}
      </div>
      {adding && edit && (
        <form
          className="nested natural-form"
          onSubmit={async (e) => {
            e.preventDefault()
            const data = new FormData(e.currentTarget)
            const observedAt = new Date(String(data.get('at'))).toISOString()
            const receiptId = String(data.get('receiptId'))
            const row = {
              receiptId,
              observedAt,
              source: '人工补录',
              window: data.get('window'),
              commentHighlights: String(data.get('quotes'))
                .split('\n')
                .map((x) => x.trim())
                .filter(Boolean),
              ...Object.fromEntries(
                Object.keys(fields)
                  .filter((k) => data.get(k) !== '')
                  .map((k) => [k, Number(data.get(k))]),
              ),
            } as OrganicSnapshot
            if (
              await p.save((d) => {
                const x = currentCard(d, c)
                if (!capable(p.me, '运营复盘') || !receiptsFor(x).some((r) => r.id === receiptId))
                  throw Error('回执或权限已变更')
                if (Date.parse(observedAt) > Date.now()) throw Error('不能补录未来数据')
                const r = receiptsFor(x).find((r) => r.id === receiptId)!
                const elapsed = Date.parse(observedAt) - Date.parse(r.at)
                if (elapsed < { '24h': 24, '72h': 72, '7d': 168, total: 0 }[row.window] * 3600000)
                  throw Error('观测时间早于所选窗口，请核对发布时刻')
                const old = d.media.organic.find(
                  (o) => o.receiptId === receiptId && o.window === row.window && o.observedAt === observedAt,
                )
                if (old) throw Error('该时刻已有记录，请核对观测时间')
                d.media.organic.push(row)
              }, '自然数据已补录')
            )
              add(false)
          }}
        >
          <label>
            发布账号
            <select name="receiptId">
              {receipts.map((r) => (
                <option key={'receipt:' + r.id} value={r.id}>
                  {r.platform} · {r.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            观测窗
            <select name="window">
              {windows.map((w) => (
                <option key={'window:' + w} value={w}>
                  {windowLabel[w]}
                </option>
              ))}
            </select>
          </label>
          <label>
            观测时间
            <input type="datetime-local" required name="at" max={now()} defaultValue={now()} />
          </label>
          {Object.entries(fields).map(([k, label]) => (
            <label key={'num:' + k}>
              {label}
              <input
                name={k}
                type="number"
                min="0"
                max={label.includes('%') ? 100 : undefined}
                step={label.includes('%') || k === 'avgWatchSec' ? '0.01' : '1'}
                required={required.includes(k)}
              />
            </label>
          ))}
          <label>
            高频原话（每行一条，先脱敏）
            <textarea name="quotes" />
          </label>
          <button className="btn primary">保存补录</button>
        </form>
      )}
      <small>各窗独立显示最后一次观测，未跨窗相加。留存与完播单位为 %。</small>
      {receipts.map((r) => (
        <section className="stack slim" key={'receipt:' + r.id}>
          <b>
            {r.platform} · {r.name}　<small>{r.at.replace('T', ' ')} 发布</small>
          </b>
          {windows.map((w) => {
            const row = samples.find((o) => o.receiptId === r.id && o.window === w)
            return row ? (
              <details key={'window:' + w} open={w === '24h'}>
                <summary>
                  {windowLabel[w]}　播放 {row.plays}　3s 留存 {row.hold3s ?? '—'}%　完播{' '}
                  {row.finishRate ?? '—'}%
                </summary>
                <div className="measurements">
                  {Object.entries(fields).map(([k, l]) => (
                    <small key={'field:' + k}>
                      {l}
                      <b>{row[k as keyof typeof fields] ?? '—'}</b>
                    </small>
                  ))}
                </div>
                <p>评论高频原话　{row.commentHighlights.join(' / ') || '暂未采集'}</p>
                <small>
                  {row.source} · {new Date(row.observedAt).toLocaleString('zh-CN')}
                </small>
              </details>
            ) : (
              <small key={'window:' + w}>{windowLabel[w]}　暂无观测</small>
            )
          })}
        </section>
      ))}
    </div>
  )
}
export function Paid({ a }: { a: Summary }) {
  const q = a.quality
  return (
    <div className="stack">
      <h3>单素材计划 · {a.single.join('、') || '暂无'}</h3>
      <div className="measurements">
        {[
          ['付费播放', a.views],
          ['组件点击', a.clicks],
          ['CTR %', format(a.ctr)],
          ['平台添加', a.adds],
          ['净客资', a.leads],
          ['每万次播放净客资', format(a.per10k)],
        ].map(([label, n]) => (
          <small key={'stat:' + label}>
            {label}
            <b>{n ?? '—'}</b>
          </small>
        ))}
      </div>
      {a.issues?.map((issue, i) => (
        <p key={'issue:' + i}>{issue}</p>
      ))}
      {a.money && (
        <div className="nested">
          <p>
            现金消耗　{money(a.money.spendFen)}　CPM　{format(a.money.cpm, true)}
          </p>
          <p>微信豆消耗　{a.money.beans ?? '—'} 豆</p>
          <p>48h 真目标成本　{format(a.money.cost, true)}</p>
        </div>
      )}
      {a.mixed.length > 0 && (
        <p className="notice">多素材混投 · {a.mixed.join('、')}。仅列参与关系，单片指标已隔离。</p>
      )}
      {a.links && (
        <>
          <h3>短码与承诺资料快照</h3>
          {!a.links.length && <small>暂无绑定</small>}
          {a.links.map((l) => (
            <div key={'link:' + l.code}>
              <b>
                {l.code} · {l.offer} V{l.version}
              </b>
              　{l.status === 'disabled' ? '已失效' : l.status === 'reserved' ? '预留' : '已绑定'}
              <p>{l.promise}</p>
            </div>
          ))}
        </>
      )}
      {q && (
        <>
          <h3>48h 核实 · 按首次有效进线时间</h3>
          <p>
            成熟 {q.mature} / 未成熟 {q.immature}　已核 {q.T + q.F} / 到期未核 {q.due}　核实覆盖率{' '}
            {q.mature ? (((q.T + q.F) * 100) / q.mature).toFixed(1) + '%' : '待成熟'}
          </p>
          <p>
            真目标 {q.T} · 非目标 {q.F} · 未确定 {q.U}
          </p>
          <p>
            非目标结构　
            {[...new Set(q.reasons)]
              .map((r) => r + ' × ' + q.reasons.filter((x) => x === r).length)
              .join(' / ') || '暂无'}
          </p>
          <p>脱敏原话　{q.quotes.join(' / ') || '暂无'}</p>
        </>
      )}
      {a.business && (
        <>
          <h3>商业产出</h3>
          <p>
            成交 {a.business.orders} 单 · 净回款 {money(a.business.netFen)} · ROAS {format(a.business.roas)}{' '}
            {a.money?.spendFen === 0 ? '（零消耗）' : ''}
          </p>
        </>
      )}
    </div>
  )
}
