import React, { useState } from 'react'
import { IconArrowUpRight, IconPlayerPlayFilled, IconPhoto, IconChevronDown } from '@tabler/icons-react'
import { archive, fromFeishu } from './dossiers'
const num = (n) => (n == null ? '—' : n.toLocaleString('zh-CN'))
const yuan = (n) => '¥' + n.toFixed(2)
export function CaseView({ r }) {
  const [which, pick] = useState(0)
  const item = r.frames[which]
  return (
    <div className="file-panel">
      <div className="file-line">
        <span>
          {r.code} · {r.owner} · {r.duration}
        </span>
        <a href={r.url} target="_blank" rel="noopener noreferrer">
          飞书原文 <IconArrowUpRight size={14} />
        </a>
      </div>
      <h3>{r.title}</h3>
      <div className="file-stats">
        {[
          ['投放消耗', yuan(r.spend)],
          ['净客资', r.adds + ' 人'],
          ['每人获客成本', yuan(r.spend / r.adds)],
          ['每万次付费播放', ((r.adds * 10000) / r.paid).toFixed(2) + ' 人'],
        ].map(([t, n]) => (
          <div key={t}>
            <small>{t}</small>
            <strong>{n}</strong>
          </div>
        ))}
      </div>
      <details>
        <summary>
          投放明细 · 付费播放 {num(r.paid)} 次 · 已用预算 {r.progress}%
        </summary>
        <p>
          总播放 {num(r.plays)} · 总客资 {num(r.leads)} · 组件点击 {r.clicks} 次 / {r.visitors} 人 · 点击率{' '}
          {r.ctr}% · 千次展示 {yuan(r.cpm)} · 空耗 {yuan(r.idle)} · 关注 {r.follows} · 转发 {r.shares}
        </p>
        <p>
          2026 年 12 月 11 日 {r.date} 发布。面向 30 至 49 岁的教培老板，推广 AI
          线下课程。净客资按海豚成功添加人数统计，销售有效人数暂无。
          {r.source === 26121101
            ? '飞书原文写的是每万次 2.00 人，这里按 8 ÷ 40,500 × 10,000 直接计算，保留两位小数。'
            : ''}
          {r.progress === 11 ? '只取 12 月 12 日 19:14 的截图。' : ''}
        </p>
      </details>
      <div className="file-focus">
        <section>
          <b>为什么会停下来看？</b>
          <p>{r.reason}</p>
        </section>
        <section>
          <b>看完会愿意咨询吗？</b>
          <p>{r.intent}</p>
        </section>
      </div>
      <div className="file-clips">
        <img alt={item[2] + '画面'} src={DATA.dossierFrames[item[1]]} />
        <div>
          <h3>回看关键片段</h3>
          {r.frames.map(([at, img, name, msg], i) => (
            <button key={at} aria-pressed={i === which} onClick={() => pick(i)}>
              <time>{at}</time>
              <b>{name}</b>
              {which === i && <span>{msg}</span>}
            </button>
          ))}
        </div>
      </div>
      <div className="file-how">
        {[
          ['拍摄', r.shoot],
          ['剪辑', r.cut],
          ['下条试试', r.action],
        ].map(([k, s]) => (
          <div key={k}>
            <b>{k}</b>
            <span>{s}</span>
          </div>
        ))}
      </div>
    </div>
  )
}
export function SavedDetails({ proof }) {
  const x = proof.details
  if (!x) return null
  return (
    <section className="saved-context">
      <h3>发布和复盘记录</h3>
      <p>{x.line}</p>
      {x.script && (
        <details>
          <summary>看选题稿</summary>
          <p>{x.script}</p>
        </details>
      )}
      {x.points?.map((point, i) => (
        <p key={i}>
          {point.at}　{point.text}
        </p>
      ))}
      {x.sourceNote && <p>{x.sourceNote}</p>}
    </section>
  )
}
export function VideoFile({ v, card, org, ev, goal, marks, children }) {
  const x = buildDetails(v, card, org, ev, goal, marks)
  return (
    <section className="paper file-summary">
      <div className="file-line">
        <h3>视频档案</h3>
        <button onClick={() => (location.hash = fromFeishu(''))}>
          看飞书案例 <IconArrowUpRight size={14} />
        </button>
      </div>
      <details>
        <summary>查看这次的完整数据</summary>
        <p>{x.line}</p>
        {x.sourceNote && <p>{x.sourceNote}</p>}
      </details>
      {goal === 'paid' && ev.ad.paidViews > 0 && ev.ad.adds != null && (
        <p>每万次付费播放带来 {((ev.ad.adds * 10000) / ev.ad.paidViews).toFixed(2)} 人添加。</p>
      )}
      {x.script && (
        <details>
          <summary>选题稿和拍摄提示</summary>
          <p>{x.script}</p>
        </details>
      )}
      {x.points.length > 0 && (
        <details>
          <summary>视频标记和审片意见 · {x.points.length}</summary>
          {x.points.map((point, i) => (
            <p key={i}>
              {point.at}　{point.text}
            </p>
          ))}
        </details>
      )}
      {children}
    </section>
  )
}
export function buildDetails(v, card, org, ev, goal, marks = []) {
  const a = ev.ad || {},
    natural = goal === 'natural',
    video = natural ? org.at(-1)?.vals : ev.content
  const stats = natural
    ? []
    : [
        ['消耗', a.spend == null ? null : yuan(a.spend / 100)],
        ['净客资', a.adds == null ? null : a.adds + ' 人'],
        ['每人', a.cost == null ? null : yuan(a.cost / 100)],
        ['付费播放', a.paidViews],
        [
          '每万次付费播放',
          a.paidViews && a.adds != null ? ((10000 * a.adds) / a.paidViews).toFixed(2) + ' 人' : null,
        ],
        ['组件点击', a.clicks == null ? null : a.clicks + ' 次'],
        ['点击人数', a.visitors],
        ['千次展示', a.cpm == null ? null : yuan(a.cpm / 100)],
        ['空耗', a.idle == null ? null : yuan(a.idle / 100)],
        ['点击率', a.ctr == null ? null : a.ctr + '%'],
        ['总客资', a.leads],
        ['总播放', a.totalPlays],
        ['已用预算', a.progress == null ? null : a.progress + '%'],
      ]
  for (const [k, n] of [
    ['plays', '播放'],
    ['hold3s', '3 秒留存'],
    ['finishRate', '完播率'],
    ['shares', '转发'],
    ['likes', '点赞'],
    ['comments', '评论'],
    ['newFollows', '关注'],
    ['saves', '收藏'],
  ])
    if (video?.[k] != null) stats.push([n, video[k] + (k === 'hold3s' || k === 'finishRate' ? '%' : '')])
  const line = [
    v.channel || '视频号',
    v.published.slice(0, 16) + ' 发布',
    ...stats.filter(([k, x]) => x != null).map(([k, x]) => k + ' ' + x),
  ].join(' · ')
  const notes = (card?.clips || []).filter(c=>!c.withdrawnAt).flatMap((c) =>
    (c.notes || c.comments || [])
      .filter((x) => x.text && !x.withdrawnAt)
      .map((x) => ({
        at:
          c.kind + ' V' + c.rev +
          ' ' +
          (x.scope === 'all'
            ? '整片'
            : Math.floor((x.at || 0) / 60) + ':' + String(Math.floor(x.at || 0) % 60).padStart(2, '0')),
        text: x.text,
      })),
  )
  return {
    line,
    script: [card?.body, card?.shots?.[0]?.visual].filter(Boolean).join('\n').slice(0, 1800),
    points: [...marks, ...notes]
      .slice(0, 15)
      .map((m) => ({ at: String(m.at || '').slice(0, 32), text: String(m.text || '').slice(0, 220) })),
    sourceNote: natural
      ? ''
      : a.paidViews == null
        ? '后台没有单独列出付费播放量，暂时不算每万次付费播放带来的人数。'
        : '',
  }
}
export function ImportBreakdown({ note, write, goal }) {
  const [text, setText] = useState('')
  const [message, say] = useState('')
  const found = {}
  const points = []
  for (const raw of text.replace(/：/g, ':').split(/\r?\n/)) {
    const line = raw
      .replace(/^[#>\-*\s|]+/, '')
      .replace(/[|*]+/g, ' ')
      .trim()
    const point = line.match(/^(\d{1,2}):([0-5]\d)(?:\s*[-~—–至]\s*\d{1,2}:\d\d)?[\s:，,]+(.+)/)
    if (point) {
      points.push({
        at: point[1].padStart(2, '0') + ':' + point[2],
        seconds: +point[1] * 60 + +point[2],
        text: point[3].slice(0, 220),
      })
      continue
    }
    const match = line.match(
      /^(开头|亮点|复盘发现|拍摄建议|剪辑建议|下条建议|下一条怎么做|下次改进|下条怎么拍|留资原因|销售反馈|为什么停留)\s*:\s*(.+)/,
    )
    if (match) found[match[1]] = match[2]
  }
  const what = Object.entries(found)
    .filter(([k]) => !k.startsWith('下') && (goal === 'paid' || !['留资原因', '销售反馈'].includes(k)))
    .map(([k, v]) => k + ' · ' + v)
    .join('\n')
  const next = Object.entries(found)
    .filter(([k]) => k.startsWith('下'))
    .map(([, v]) => v)
    .join('\n')
  const apply = () => {
    if (/1[3-9]\d{9}|https?:|@|微信号|手机号|电话号|身份证/.test(text)) return say('请先去掉联系方式和链接。')
    if (!points.length && !what && !next)
      return say('没有找到时间点或建议。可以用“00:03 开场”“下条建议：…”这样的写法。')
    const marks = [...(note.marks || [])]
    for (const p of points)
      if (!marks.some((x) => x.seconds === p.seconds && x.text === p.text)) marks.push(p)
    write({ ...note, marks, what: what.slice(0, 800) || note.what, next: next.slice(0, 800) || note.next })
    setText('')
    say('已整理到这条视频。保存到知识库后，下一次写选题可以直接引用。')
  }
  return (
    <details className="transcript-box">
      <summary>已有字幕或 AI 复盘稿？粘贴到这里</summary>
      <textarea
        rows="4"
        placeholder={'00:03 先讲家长的问题\n拍摄建议：展示一张匿名回访表\n下条建议：先给结果，再讲方法'}
        aria-label="已有复盘稿"
        value={text}
        onChange={(e) => {
          setText(e.target.value)
          say('')
        }}
      />
      <div>
        <span>
          {text.trim()
            ? '找到 ' + points.length + ' 个时间点、' + Object.keys(found).length + ' 条建议'
            : message}
        </span>
        <button type="button" className="btn" disabled={!text.trim()} onClick={apply}>
          放进档案
        </button>
      </div>
      {message && text.trim() && <p role="alert">{message}</p>}
    </details>
  )
}
