import { useState } from 'react'
import {
  type Card,
  type App,
  type DB,
  type Evidence,
  type CreativeRequest,
  latest,
  createCard,
  uid,
  receiptsFor,
  log,
} from '../model'
import { latestOrganic, type MetricResult } from '../core/metrics'
import { brief, publicEvidence, type Summary } from '../core/projection'
import { grantFor } from '../core/publishing'
import { capable } from '../permissions'
import { currentCard } from '../storage'
import { Shell } from '../shared'
import { stampMs } from './MediaPlayer'

export const lineName = (c: Card) => (c.businessLine === 'unknown' ? '待确认' : c.businessLine + ' 端')
export const money = (n?: number) => (n == null ? '数据不足' : '¥' + (n / 100).toFixed(2))
export const format = (r: MetricResult, cash = false) => {
  const show = (v: number) => (cash ? money(v) : String(+v.toFixed(2)))
  switch (r.state) {
    case 'known':
      return show(r.value)
    case 'lower_bound':
      return '≥ ' + show(r.min)
    case 'range':
      return show(r.min) + ' – ' + show(r.max)
    default:
      return {
        no_target: '无目标',
        missing: '数据不足',
        pending: '待核实',
        not_applicable: '不适用',
        forbidden: '无权限',
      }[r.state]
  }
}
export const organicFor = (d: DB, c: Card) =>
  latestOrganic(d.media.organic.filter((o) => receiptsFor(c).some((r) => r.id === o.receiptId)))
export const retroFor = (d: DB, c: Card) =>
  d.media.retros.find((r) => r.cardId === c.id && r.clipId === latest(c)?.id)
export type Summaries = Record<string, Summary>
export function Compare({
  p,
  rows,
  summaries,
  close,
}: {
  p: App
  rows: Card[]
  summaries: Summaries
  close: () => void
}) {
  const [window, setWindow] = useState('24h'),
    [platform, setPlatform] = useState('视频号')
  const data = rows.map((c) => {
    const r = receiptsFor(c).filter((x) => x.platform === platform)
    const o = organicFor(p.db, c).filter((x) => x.window === window && r.some((y) => y.id === x.receiptId))
    const timed = o.every((x) =>
      r.some(
        (y) =>
          y.id === x.receiptId &&
          Date.parse(x.observedAt) - Date.parse(y.at) >=
            (window === '24h' ? 24 : window === '72h' ? 72 : window === '7d' ? 168 : 0) * 3600000,
      ),
    )
    return { c, a: summaries[c.id], o: o.length === 1 ? o[0] : undefined, r, timed }
  })
  const warnings = [
    (new Set(rows.map((c) => c.businessLine)).size !== 1 || rows[0].businessLine === 'unknown') &&
      '业务线不同或待确认',
    data.some((x) => x.r.length !== 1) && '平台不一致或含多个同平台账号',
    data.some((x) => !x.o || !x.timed) && '观测窗不齐或尚未到期',
    window === 'total' &&
      new Set(
        data.map((x) =>
          x.o && x.r[0] ? Math.floor((Date.parse(x.o.observedAt) - Date.parse(x.r[0].at)) / 86400000) : null,
        ),
      ).size > 1 &&
      '累计时长不同',
    data.some((x) => !x.a.mature) && '48h 样本未成熟或缺失',
    data.some((x) => x.a.mixed.length) && '含混投，已隔离',
  ].filter(Boolean)
  return (
    <Shell wide title="作品横排对照" close={close}>
      <div className="stack">
        <div className="row compare-options">
          <select aria-label="对照平台" value={platform} onChange={(e) => setPlatform(e.target.value)}>
            <option>视频号</option>
            <option>抖音</option>
          </select>
          <select aria-label="对照窗口" value={window} onChange={(e) => setWindow(e.target.value)}>
            <option>24h</option>
            <option>72h</option>
            <option value="7d">7天</option>
            <option value="total">累计</option>
          </select>
        </div>
        <p className={warnings.length ? 'notice' : ''}>
          {warnings.length
            ? '不可直接比较 · ' + warnings.join(' / ') + '。仅列原始值。'
            : '业务线、平台、观测窗和成熟度一致。'}
        </p>
        <div className="comparison">
          {data.map(({ c, a, o, r }) => (
            <article key={'compare:' + c.id}>
              <small>
                {lineName(c)} · {c.ip} · {c.serialNo}
              </small>
              <h3>{c.title}</h3>
              <p>{r.map((x) => x.name).join('、') || '该平台未发布'}</p>
              <p>
                播放 {o?.plays ?? '—'} · 完播 {o?.finishRate ?? '—'}%
              </p>
              <p>
                3s 留存 {o?.hold3s ?? '—'}% · 收藏 {o?.saves ?? '—'}
              </p>
              <p>
                付费播放 {a.views ?? '—'} · 净客资 {a.leads ?? '—'}
              </p>
              {a.money && (
                <p>
                  消耗 {money(a.money.spendFen)} · 48h {format(a.money.cost, true)}
                </p>
              )}
              <p>{retroFor(p.db, c)?.oneLineSummary || '尚未快评'}</p>
              <small>{p.db.media.requests.find((x) => x.createdCardId === c.id)?.singleVariable}</small>
            </article>
          ))}
        </div>
      </div>
    </Shell>
  )
}
export function RequestForm({
  p,
  c,
  point,
  close,
  stock = false,
  pain,
  chooseTime = false,
  suggested = '',
}: {
  suggested?: string
  chooseTime?: boolean
  p: App
  c: Card
  point?: Evidence
  close: () => void
  stock?: boolean
  pain?: import('../model').LeadRecord
}) {
  const [offset, seek] = useState('0')
  const [kind, choose] = useState<CreativeRequest['kind']>(pain ? 'painpoint' : stock ? 'stock' : 'remix')
  const [variable, setVariable] = useState(suggested),
    [body, setBody] = useState(pain?.painQuote || ''),
    [busy, lock] = useState(false)
  async function submit() {
    if (busy) return
    lock(true)
    const ok = await p.save((d) => {
      if (!capable(p.me, '运营复盘')) throw Error('无运营复盘权限')
      const source = currentCard(d, c)
      const remix = kind === 'remix'
      if (
        remix &&
        (!grantFor(source)?.allowRemix || !point || point.clipId !== latest(c)?.id || point.cardId !== c.id)
      )
        throw Error('请选择已授权定稿版本的证据')
      if (chooseTime && (!offset || !Number.isSafeInteger(Math.round(+offset * 1000)) || +offset < 0))
        throw Error('请填写有效证据时间')
      const evidence = point && chooseTime ? { ...point, startMs: Math.round(+offset * 1000) } : point
      const request: CreativeRequest = {
        id: uid(),
        businessLine: c.businessLine,
        kind,
        safeBrief: brief(body),
        sourceLeadId: pain?.id,
        status: 'submitted',
        parentCardId: remix ? c.id : undefined,
        parentClipId: remix ? point?.clipId : undefined,
        singleVariable: remix ? brief(variable) : undefined,
        evidenceRef: remix && evidence ? publicEvidence(evidence) : undefined,
      }
      const title =
        (remix ? '单变量二创 · ' : kind === 'stock' ? '补片 · ' : '痛点选题 · ') + (remix ? c.title : c.ip)
      const script = [
        request.singleVariable,
        request.safeBrief,
        remix ? '母片 ' + c.serialNo + ' · ' + stampMs(evidence!.startMs) : '',
      ]
        .filter(Boolean)
        .join('\n')
      const card = createCard(d, p.me, { title, body: script, caption: title, ip: c.ip, shots: [] })
      Object.assign(card, {
        businessLine: c.businessLine,
        parentId: request.parentCardId,
        parentClipId: request.parentClipId,
        requestId: request.id,
        writerId:
          d.members.find((m) => m.rights.includes('交稿') && m.id !== card.reviewer)?.id ||
          d.members.find((m) => m.rights.includes('交稿'))?.id,
        targets: d.accounts
          .filter((a) => a.active && a.businessLine === c.businessLine && (!a.ip || a.ip === c.ip))
          .map((a) => a.id),
      })
      request.createdCardId = card.id
      d.media.requests.push(request)
      log(card, p.me, '运营提交 · ' + title, 'request.created')
      d.cards.unshift(card)
    }, '已送至拍剪待审稿池')
    lock(false)
    if (ok) close()
  }
  return (
    <Shell title={stock ? '向拍剪提需求' : '发起二创'} close={close}>
      <div className="stack">
        <small>
          {lineName(c)} · {c.ip} {point && !chooseTime && ' · ' + stampMs(point.startMs)}
        </small>
        {chooseTime && (
          <label>
            母片证据时间（秒）
            <input type="number" min="0" step="0.001" value={offset} onChange={(e) => seek(e.target.value)} />
          </label>
        )}
        {pain ? (
          <b>脱敏痛点选题</b>
        ) : stock ? (
          <label>
            需求类型
            <select value={kind} onChange={(e) => choose(e.target.value as typeof kind)}>
              <option value="stock">补片</option>
              <option value="painpoint">痛点选题</option>
            </select>
          </label>
        ) : (
          <label>
            这次改哪一处？
            <input
              placeholder="例如只改前 3 秒问句"
              value={variable}
              onChange={(e) => setVariable(e.target.value)}
            />
          </label>
        )}
        <label>
          {stock ? '脱敏需求简报' : '想验证什么？'}
          <textarea value={body} onChange={(e) => setBody(e.target.value)} />
        </label>
        <button
          className="btn primary"
          disabled={busy || !body.trim() || (!stock && !variable.trim())}
          onClick={submit}
        >
          提交待审稿
        </button>
      </div>
    </Shell>
  )
}
