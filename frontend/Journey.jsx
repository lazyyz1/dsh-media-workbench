import { readSales } from './ad-reader.mjs'
import { linkedCard } from './bridge'
import {ReceiptTrend} from './NextFilm'
import { buildDetails, VideoFile, ImportBreakdown } from './CaseView'
import { bookRoute } from './MediaNav'
import { OrganicPanel, ConversionPanel, Verdict, LoopTrace } from './Purpose'
import {
  naturalSeries,
  naturalDiagnosis,
  names,
  naturalMetrics,
  lessonGoal,
  goalFor,
  storeLens, decideRelease,
  nextTopic,
  makeURL,
} from './bridge'
import { useState, useEffect, useRef } from 'react'
import {
  IconSparkles,
  IconArrowRight,
  IconChevronRight,
  IconChartLine,
  IconDatabase,
  IconBook2,
  IconBookUpload,
  IconArrowLeft,
  IconFileText,
  IconEdit,
  IconCheck,
  IconDownload,
  IconShare3,
  IconInfoCircle,
  IconCircleCheck,
  IconPhotoPlus,
  IconUsers,
  IconPencil,
  IconHistory,
  IconPlus,
  IconVideo,
  IconX,
  IconClock,
  IconBolt,
  IconTargetArrow,
  IconBulb,
  IconRepeat,
  IconCaretRightFilled,
} from '@tabler/icons-react'
import {
  Modal,
  PlayArea,
  Growth,
  TabSet,
  lib,
  noteFor,
  reviewKey,
  dataFor,
  watchType,
  prompts,
  showMetric,
  byId,
  dateShort,
  time,
  money,
  count,
  percent,
  readTime,
} from './main.jsx'
import {
  flowKey,
  realKey,
  safeGet,
  simulated,
  readMetrics,
  buildEvidence,
  judge,
  percentText,
  ratio,
  probes,
  probeLabel,
  stampCN,
  fieldName,
} from './logic.js'
import { adKey } from './logic'
import { online, saveLesson, useLibrary, refresh } from './knowledge'
import { sampleFor, sufficient, formatM1 } from './bridge'
function SalesEntry({ film, existing, save, close }) {
  const [raw, writeRaw] = useState(''),
    [reading, read] = useState(false),
    [edit, show] = useState(false)
  const file = useRef(null)
  function parse(words, text = '') {
    const result = readSales(words, text)
    if (!Object.keys(result).length) {
      warn(
        text
          ? '还没认出人数。试试“新增 8， 有效 3，非目标 2，待核实 3”。'
          : '图片没有读清，试试只截客户统计区域。',
      )
      return
    }
    const tag = /个人学习|非目标人群|不匹配|人群不符/.test(text)
      ? '人群不符'
      : /明确想|有意向/.test(text)
        ? '需求明确'
        : '待跟进'
    const feedback = (text.match(/(?:反馈|备注|原因)[：: ]+([^\n]+)/)?.[1] || '').slice(0, 180)
    const now = new Date()
    set((old) => ({
      ...old,
      total: '',
      valid: '',
      invalid: '',
      pending: '',
      won: '',
      ...result,
      tag,
      feedback,
      full: false,
      direct: false,
      asOf: new Date(+now - now.getTimezoneOffset() * 60000).toISOString().slice(0, 16),
    }))
    warn('')
    show(false)
  }
  async function scan(image) {
    if (!image || reading) return
    if (!/^image\/(png|jpeg|webp)$/.test(image.type) || image.size > 15 * 1024 * 1024)
      return warn('请使用 15 MB 以内的后台截图。')
    read(true)
    warn('')
    try {
      const { words } = await reader.scan(image)
      writeRaw('')
      parse(words)
    } catch {
      warn('没有读清截图，请换一张或粘贴文字。')
    } finally {
      read(false)
    }
  }
  useEffect(() => {
    const paste = (e) => {
      const f = e.clipboardData?.files?.[0]
      if (f) {
        e.preventDefault()
        scan(f)
      }
    }
    window.addEventListener('paste', paste)
    return () => window.removeEventListener('paste', paste)
  })
  const [x, set] = useState(
    existing || {
      direct: false,
      total: '',
      valid: '',
      invalid: '',
      pending: '',
      won: '',
      tag: '待跟进',
      feedback: '',
      asOf: '',
      full: false,
    },
  )
  const [error, warn] = useState('')
  const update = (k, val) => {
    set((old) => ({ ...old, [k]: val }))
    warn('')
  }
  const names = {
    total: '新增客户（人）',
    valid: '有效',
    invalid: '非目标',
    pending: '待核实',
    won: '已成交',
  }
  function submit(e) {
    e.preventDefault()
    const r = { ...x }
    for (const k of Object.keys(names)) {
      if (k === 'won' && (x[k] === '' || x[k] == null)) {
        r.won = null
        continue
      }
      if (String(x[k]) === '' || !Number.isSafeInteger(+x[k]) || +x[k] < 0)
        return warn('还缺客户分类人数，请换一张更完整的截图或展开修改。')
      r[k] = +x[k]
    }
    if (r.valid + r.invalid + r.pending !== r.total || r.won > r.valid)
      return warn('请检查人数，三类客户合计应等于新增人数，成交人数不能超过有效人数。')
    if (
      !r.asOf ||
      r.asOf.slice(0, 16) < film.published.replace(' ', 'T').slice(0, 16) ||
      Date.parse(r.asOf) > Date.now()
    )
      return warn('请选择从发布到现在的有效反馈时间。')
    if (r.direct && film.flight?.start && r.asOf < film.flight.start.replace(' ', 'T'))
      return warn('反馈时间早于该计划开始时间。')
    if (r.direct && !r.full) return warn('请确认这些客户来自这次投放。')
    if (/1[3-9]\d{9}|https?:|@|微信号|手机号/.test(r.feedback))
      return warn('只记录匿名总结，去掉姓名、联系方式和链接。')
    save(r)
  }
  return (
    <form className="kb-form" onSubmit={submit}>
      <p className="dim">只统计《{film.title}》带来的新客户。同一个人只算一次。</p>
      <div
        className="sales-import"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault()
          scan(e.dataTransfer.files[0])
        }}
      >
        <input
          type="file"
          accept="image/*"
          hidden
          ref={file}
          aria-label="销售汇总截图"
          onChange={(e) => {
            scan(e.target.files[0])
            e.target.value = ''
          }}
        />
        <button type="button" className="btn" disabled={reading} onClick={() => file.current.click()}>
          <IconPhotoPlus size={16} />
          {reading ? '正在识别…' : '放入销售汇总截图'}
        </button>
        <textarea
          rows={2}
          value={raw}
          aria-label="粘贴销售反馈"
          onChange={(e) => {
            const t = e.target.value
            writeRaw(t)
            if (t.trim()) parse([], t)
          }}
          placeholder="也可直接粘贴，例如 新增 6，有效 2，非目标 3，待核实 1，成交 1。反馈：个人学习者偏多"
        />
      </div>
      {!edit && x.total !== '' && (
        <div className="readouts">
          {Object.entries(names).map(([k, n]) => (
            <div key={k}>
              <span>{n}</span>
              <strong>{x[k] == null || x[k] === '' ? '—' : x[k]}</strong>
            </div>
          ))}
        </div>
      )}
      {!edit && x.feedback && <p>{x.feedback}</p>}
      <label>
        客户从哪里来？
        <select
          value={x.direct ? 'plan' : 'work'}
          onChange={(e) => update('direct', e.target.value === 'plan')}
        >
          <option value="work">能确认来自这条视频</option>
          {film.totals.spend != null && <option value="plan">能确认来自这次投放，已去掉重复客户</option>}
        </select>
      </label>
      {x.direct && (
        <label className="j-ck">
          <input type="checkbox" checked={!!x.full} onChange={(e) => update('full', e.target.checked)} />
          确认这批客户对应 {money(film.totals.spend)} 的投放
        </label>
      )}
      <button className="link" type="button" aria-expanded={edit} onClick={() => show(!edit)}>
        {edit ? '收起修改' : '修改数字或补充说明'}
      </button>
      <div className="manual-sales" hidden={!edit}>
        <label>
          统计到
          <input type="datetime-local" value={x.asOf} onChange={(e) => update('asOf', e.target.value)} />
        </label>
        <div className="j-fields">
          {Object.entries(names).map(([k, label]) => (
            <label key={k}>
              {label}
              <input
                type="number"
                min="0"
                max="99999"
                value={x[k] ?? ''}
                onChange={(e) => update(k, e.target.value)}
              />
            </label>
          ))}
        </div>
        <label>
          客户情况
          <select value={x.tag} onChange={(e) => update('tag', e.target.value)}>
            {['待跟进', '人群不符', '需求明确', '资料咨询', '入口问题', '其他'].map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
        </label>
        <label>
          销售反馈摘要
          <textarea
            value={x.feedback}
            maxLength={180}
            onChange={(e) => update('feedback', e.target.value)}
            placeholder="只填客户共性问题，不填个人资料"
          />
        </label>
      </div>
      {error && (
        <p role="alert" className="warning">
          {error}
        </p>
      )}
      <button className="btn dark" disabled={reading || x.total === ''}>
        确认保存反馈
      </button>
    </form>
  )
}
const libraryName = (d) => (d ? '示例知识库' : online ? '新媒体知识库' : '浏览器知识库')
const label = (g) => (g === 'natural' ? '自然流' : '投流')
function Lesson({ goal, v, ins, ev, org, prior, demo, update, busy, handoff, note, context }) {
  const unchanged =
    prior &&
    prior.proof.observed === context.observed &&
    JSON.stringify(prior.proof.metrics) === JSON.stringify(context.metrics) &&
    prior.proof.m1?.feedback === context.m1?.feedback &&
    prior.proof.m1?.tag === context.m1?.tag
  const [revision] = useState(prior?.revision || 0)
  const [fact, describe] = useState(note.what || (unchanged ? prior.fact : ins.reason))
  const [action, write] = useState(note.next || (unchanged ? prior.action : ins.action))
  const [metric, select] = useState(unchanged ? prior.metric : ins.metric)
  const baseline = ins.metrics[metric] ?? null
  const size = sampleFor(metric, ev, org)
  function save(e) {
    e.preventDefault()
    const entry = {
      key: 'review-' + goal + '-' + v.id,
      revision,
      source: v.id,
      goal,
      title: v.title,
      owner: v.owner,
      published: v.published,
      demo,
      round: prior?.round || 1,
      verdict: '待验证',
      metric,
      baseline,
      sampleSize: size,
      enough: baseline != null && sufficient(metric, size),
      fact: fact.trim(),
      action: action.trim(),
    }
    update(entry, handoff)
  }
  return (
    <form className="kb-form" onSubmit={save}>
      <label>
        复盘发现
        <textarea
          required
          maxLength={800}
          aria-label="复盘发现"
          value={fact}
          onChange={(e) => describe(e.target.value)}
        />
      </label>
      <label>
        下一条怎么做
        <textarea
          required
          maxLength={800}
          aria-label="下一条怎么做"
          value={action}
          onChange={(e) => write(e.target.value)}
        />
      </label>
      <label>
        以后看哪个指标
        <select value={metric} onChange={(e) => select(e.target.value)}>
          {Object.keys(ins.metrics).map((k) => (
            <option value={k} key={k}>
              {probes[k]}
            </option>
          ))}
        </select>
      </label>
      <div className="kb-cite">
        <b>
          {context.source} · {probeLabel(metric, baseline)}
        </b>
        {context.m1 && <p>销售反馈 · {formatM1(context.m1)}</p>}
        {demo && <p>这条内容会存入示例。</p>}
      </div>
      <button disabled={busy || !fact.trim() || !action.trim()} className="btn dark">
        {busy ? '保存中…' : handoff ? '保存并写选题' : prior ? '确认更新' : '确认保存'}
      </button>
    </form>
  )
}
export function Review({ v, goal, go, origin, upload, obs, zoom, report, toast, canDraft, demo = false }) {
  const { items: book, state } = useLibrary(demo)
  const [panel, view] = useState(''),
    [error, warn] = useState(''),
    [busy, wait] = useState(false)
  const [m1, setM1] = useState(() => (demo ? null : safeGet(realKey(v))))
  const organic = goal === 'natural'
  const all = demo ? [] : dataFor(v, obs)
  const org = naturalSeries(v, demo, all)
  const ev = demo ? simulated(v) : buildEvidence(v, all, 'all', m1)
  const ins = organic ? naturalDiagnosis(org) : judge(v, ev)
  const hasMetrics = organic ? org.length > 0 : !!(ev.capture || ev.contentRow || ev.ad.spend != null)
  const context = {
    channel: v.channel || '视频号',
    metrics: ins.metrics,
    source: demo
      ? '模拟数据'
      : organic
        ? '自然流作品截图'
        : ev.capture
          ? '海豚单条素材截图'
          : v.planUnknown
            ? '作品后台截图'
            : '海豚报表',
    observed: organic
      ? org.at(-1)?.at
      : ev.capture?.at || ev.contentRow?.at || (demo ? '示例' : '2026-12-17T14:09'),
  }
  if (!organic)
    Object.assign(context, {
      spend: ev.ad.spend,
      visitors: ev.ad.visitors,
      adds: ev.ad.adds,
      views: ev.ad.views,
      m1: ev.m1,
    })
  const prior = book.find((x) => x.key === 'review-' + goal + '-' + v.id)
  const related = book.find(
    (r) =>
      r.goal === goal &&
      r.owner === v.owner &&
      r.source !== v.id &&
      r.metric === ins.metric &&
      r.proof.channel === (v.channel || '视频号') &&
      ['初步支持', '需要修正'].includes(r.verdict),
  )
  const close = () => {
    if (!busy) {
      view('')
      warn('')
    }
  }
  const nk = flowKey + (demo ? 'demo' : 'real') + '/notes/' + goal + '/' + v.id
  const [note, set] = useState(() => safeGet(nk, {})),
    [point, pin] = useState(''),
    [saved, done] = useState(true),
    pl = useRef()
  const write = (entry) => {
    set(entry)
    try {
      localStorage.setItem(nk, JSON.stringify(entry))
      done(true)
    } catch {
      done(false)
    }
  }
  const revise = (key, x) => write({ ...note, [key]: x })
  const attach = () => {
    if (pl.current) {
      pl.current.pause()
      const seconds = Math.floor(pl.current.currentTime * 10) / 10
      pin({ seconds, label: time(seconds) + '.' + Math.round((seconds % 1) * 10) })
      document.querySelector('#pinbox')?.scrollIntoView({ block: 'nearest' })
    }
  }
  const marks = note.marks || []
  const available = hasMetrics || !!note.what || !!note.next || marks.length > 0
  const card = linkedCard(v)
  context.details = buildDetails(v, card, org, ev, goal, marks)
  async function update(entry, handoff = false) {
    if (busy) return false
    if (
      /1[3-9]\d{9}|https?:|@|微信号|手机号|身份证|电话号/i.test(
        [entry.action, entry.fact, entry.comment].join(' '),
      )
    ) {
      warn('请移除个人信息和链接。')
      return false
    }
    wait(true)
    warn('')
    try {
      const stored = await saveLesson({ ...entry, proof: context })
      if (handoff) nextTopic(v, goal, demo, stored.key)
      else if (!entry.key.startsWith('verify-')) {
        view('')
      }
      return true
    } catch (e) {
      warn(e.message)
      return false
    } finally {
      wait(false)
    }
  }
  const share = () =>
    [
      demo ? '示例复盘' : '单片复盘',
      label(goal) + ' · ' + v.title,
      v.owner + ' · ' + context.channel,
      context.source,
      ins.title,
      ins.reason,
      ins.action,
      ...Object.entries(ins.metrics)
        .filter(([k, x]) => x != null)
        .map(([k, x]) => probes[k] + ' ' + probeLabel(k, x)),
      !organic && ev.m1 ? '销售反馈 · ' + formatM1(ev.m1) : '',
      ...marks.map((m) => m.at + ' ' + m.text),
    ]
      .filter(Boolean)
      .join('\n')
  const selectGoal = async (k) => {
    if (goal === k && !v.pending) return
    try {
      if (!demo && v.cardId) await decideRelease(v,k)
      else if(!demo) storeLens(v,k)
      go('review', v.id, demo, '', k)
    } catch(e){toast(e.message)}
  }
  const dataButton = () => upload(v.id, organic ? 'organic' : 'ad')
  const retry = (
    <button className="link" onClick={() => refresh(demo)}>
      重新加载
    </button>
  )
  return (
    <div className={'journey goal-review ' + goal}>
      <div className="heading j-title">
        <div className="j-row">
          <h1>一视频一档</h1>
          <select
            aria-label="选择复盘视频"
            value={v.id}
            onChange={(e) => {
              const t = byId(e.target.value)
              go('review', t.id, demo, '', goalFor(t))
            }}
          >
            {lib.map((x) => (
              <option key={x.id} value={x.id}>
                {x.channel || '视频号'} · {dateShort(x.published)} · {x.title}
              </option>
            ))}
          </select>
        </div>
        <div className="j-row j-tools">
          {!v.modeDemo && (
            <TabSet
              items={[
                ['real', '作品数据'],
                ['demo', '完整示例'],
              ]}
              active={demo ? 'demo' : 'real'}
              pick={(s) => go('review', v.id, s === 'demo', '', goal)}
            />
          )}

          <button className="btn" onClick={() => report('单片复盘', share())}>
            <IconShare3 size={15} />
            复盘摘要
          </button>
        </div>
      </div>
      {demo && (
        <div className="demo-ribbon">
          <IconInfoCircle size={16} />
          当前使用示例数据，保存的内容只在「示例」里显示。
        </div>
      )}
      {state === 'error' && <p className="warning">暂时读不到知识库。{retry}</p>}
      {error && panel !== 'sales' && (
        <p className="warning" role="alert">
          {error}
        </p>
      )}
      <div className="reviewgrid">
        <aside className="media-pane">
          <PlayArea v={v} videoRef={pl} attach={attach} zoom={zoom} />
          <div className="j-clip-title revname">
            <h2>{v.title}</h2>
            <small>
              {v.owner} · {v.channel || '视频号'} · {v.published} 发布
            </small>
          </div>
          <div className="markzone" id="pinbox">
            {point && (
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  const text = e.target.mark.value.trim()
                  if (!text) return
                  revise('marks', [...marks, { text, at: point.label, seconds: point.seconds }])
                  pin('')
                }}
              >
                <span>{point.label}</span>
                <input
                  autoFocus
                  maxLength={250}
                  name="mark"
                  aria-label="时间点意见"
                  placeholder="记下这里要改的地方"
                />
                <button className="icon" aria-label="保存标记">
                  <IconCheck size={16} />
                </button>
                <button type="button" className="icon" aria-label="取消标记" onClick={() => pin('')}>
                  <IconX size={14} />
                </button>
              </form>
            )}
            {marks.map((m, i) => (
              <div className="mark" key={i}>
                <button
                  className="link"
                  onClick={() => {
                    if (!pl.current) return toast('先载入对应成片')
                    pl.current.pause()
                    const [min, sec] = m.at.split(':')
                    pl.current.currentTime = m.seconds ?? +min * 60 + +sec
                  }}
                >
                  {m.at}
                </button>
                <span>{m.text}</span>
                <button
                  className="icon"
                  aria-label="删除标记"
                  onClick={() =>
                    revise(
                      'marks',
                      marks.filter((_, j) => j !== i),
                    )
                  }
                >
                  <IconX size={14} />
                </button>
              </div>
            ))}
          </div>

          {canDraft && v.cardId && (
            <button
              className="bound-entry"
              onClick={() =>
                (location.hash = makeURL(sessionStorage.getItem('xsj-idea-loop-13/writer') || 'ops', {
                  card: v.cardId,
                }))
              }
            >
              查看选题卡 <IconChevronRight size={16} />
            </button>
          )}
          {!saved && <p className="warning">本机笔记未保存</p>}
        </aside>
        <div
          className="j-main sheet"
          onDragOver={(e) => {
            if (!demo && e.dataTransfer.types.includes('Files')) e.preventDefault()
          }}
          onDrop={(e) => {
            if (!demo && e.dataTransfer.files?.[0]?.type.startsWith('image/')) {
              e.preventDefault()
              upload(v.id, organic ? 'organic' : 'ad', Array.from(e.dataTransfer.files))
            }
          }}
        >
          {v.cardId && !demo && <div className="x-handoff"><span><b>{v.channel}</b>　{v.owner}　·　{v.published.slice(5,16)}</span><a href={v.url} target="_blank" rel="noopener noreferrer">查看已发作品 ↗</a></div>}
          <div className="focusmode">
            {v.pending && !demo && <small>待确认</small>}
            {v.modeDemo ? <b>示例 · {label(goal)}视频</b> : (
              <TabSet
                items={[
                  ['natural', '自然流视频'],
                  ['paid', '投流视频'],
                ]}
                active={v.pending && !demo ? '' : goal}
                pick={selectGoal}
              />
            )}
            {!demo && (
              <button className="btn primary" onClick={dataButton}>
                <IconPhotoPlus size={16} />
                截图复盘
              </button>
            )}
          </div>
          {!demo && !available && (
            <button
              className="capture-hint"
              aria-label="拖入作品截图"
              onClick={dataButton}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault()
                e.stopPropagation()
                upload(v.id, organic ? 'organic' : 'ad', Array.from(e.dataTransfer.files))
              }}
            >
              <IconPhotoPlus size={22} />
              <span>
                <b>{organic ? '视频号或抖音作品后台' : '海豚单条素材或作品后台'}</b>
                <small>拖入图片或直接 Ctrl + V 粘贴，核对数字后生成复盘</small>
              </span>
              <IconChevronRight size={16} />
            </button>
          )}
          {['next', 'save'].includes(panel) ? (
            <section className="paper mn-save">
              <div className="p-heading">
                <h3>{panel === 'next' ? '保存后写选题' : prior ? '更新这条经验' : '存到知识库'}</h3>
                <button className="icon" disabled={busy} aria-label="取消编辑" onClick={close}>
                  <IconX size={17} />
                </button>
              </div>
              <Lesson
                {...{ goal, v, ins, ev, org, prior, demo, update, busy, note, context }}
                handoff={panel === 'next'}
              />
            </section>
          ) : (
            available && (
              <Verdict
                canDraft={canDraft}
                related={related}
                available={available}
                goal={goal}
                ins={
                  note.what || note.next
                    ? {
                        ...ins,
                        reason: note.what || ins.reason,
                        action: note.next || ins.action,
                        title: '这条视频的复盘记录',
                      }
                    : ins
                }
                demo={demo}
                prior={prior}
                libraryState={state}
                openSave={() => view('save')}
                next={() => view('next')}
              />
            )
          )}
          {!available && prior && (
            <section className="paper verdict">
              <div className="small-cap">上次保存的经验</div>
              <h2>{prior.action}</h2>
              <p>{prior.fact}</p>
              <button className="p-link" onClick={() => (location.hash = bookRoute(demo, prior.key))}>
                查看已保存的经验 <IconArrowRight size={15} />
              </button>
            </section>
          )}
          {organic ? (
            <OrganicPanel v={v} natural={org} obs={[]} demo={demo} upload={upload} />
          ) : (
            <ConversionPanel v={v} ev={ev} demo={demo} salesOpen={() => view('sales')} />
          )}
          {!demo&&<ReceiptTrend key={goal} observations={all} goal={goal}/>}
          <VideoFile {...{ v, card, org, ev, goal, marks }}>
            {!demo && <ImportBreakdown note={note} write={write} goal={goal} />}
            {note.what && <p>{note.what}</p>}
            {note.next && <p>下次试试 · {note.next}</p>}
          </VideoFile>
          <LoopTrace
            v={v}
            metrics={ins.metrics}
            toast={toast}
            demo={demo}
            goal={goal}
            obs={org}
            evidence={ev}
            update={update}
            book={book}
          />
          {!demo && all.some((o) => (organic ? o.type === 'organic' : o.type !== 'organic')) && (
            <details className="capture-list">
              <summary>
                数据记录 · {all.filter((o) => (organic ? o.type === 'organic' : o.type !== 'organic')).length}{' '}
                份
              </summary>
              {all
                .filter((o) => (organic ? o.type === 'organic' : o.type !== 'organic'))
                .map((x) => (
                  <p key={x.at + x.type}>
                    {x.at.replace('T', ' ')} · {x.type === 'ad' ? '海豚素材' : '作品后台'} ·{' '}
                    {Object.keys(x.vals).length} 项指标
                  </p>
                ))}
              <small>每个平台只看最近一张截图。</small>
            </details>
          )}
        </div>
      </div>
      {panel === 'sales' && (
        <Modal title="销售反馈" close={close}>
          {error && (
            <p role="alert" className="warning">
              {error}
            </p>
          )}
          <SalesEntry
            film={{ ...v, totals: ev.ad }}
            existing={ev.mismatched ? { ...m1, direct: false, full: false } : m1}
            save={(s) => {
              try {
                const data = { ...s, match: adKey(ev.capture) }
                localStorage.setItem(realKey(v), JSON.stringify(data))
                setM1(data)
                close()
              } catch {
                warn('浏览器没能保存，请重试。')
              }
            }}
          />
        </Modal>
      )}
    </div>
  )
}
