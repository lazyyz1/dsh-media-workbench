import {url as dossierURL,sourceId as dossierSource} from './单片档案/record.mjs'
import {Brief,briefText} from './FlowUI'
import { archive, fromFeishu } from './dossiers'
import { CaseView, SavedDetails } from './CaseView'
import { useEffect, useMemo, useState } from 'react'
import {
  IconSearch,
  IconArrowRight,
  IconChevronRight,
  IconBook2,
  IconFilePencil,
  IconLeaf,
  IconTargetArrow,
  IconMovie,
  IconNotes,
  IconMessage,
  IconBulb,
  IconX,
  IconArrowLeft,
  IconExternalLink,
} from '@tabler/icons-react'
import { useLibrary, refresh } from './knowledge'
import { verdictLabel, displayTitle, bookRoute, canWrite, canOperate } from './MediaNav'
import { getEvidence, nextTopic } from './bridge'
import { probeLabel, probes } from './logic'
import { byId } from './main'

function examples() {
  return [
    [4, 'natural'],
    [6, 'paid'],
    [3, 'natural'],
    [1, 'paid'],
  ].map(([source, goal]) => {
    const v = byId(source)
    const { ev, ins } = getEvidence(v, true, goal)
    return {
      key: 'source-' + goal + '-' + source,
      goal,
      title: v.title,
      owner: v.owner,
      source,
      metric: ins.metric,
      baseline: ins.metrics[ins.metric],
      action: ins.action,
      fact: ins.reason,
      short: ins.title,
      proof: { channel: '视频号', m1: goal === 'paid' ? ev.m1 : null },
      verdict: '待验证',
      example: true,
    }
  })
}
function badge(r) {
  const paid = r.goal === 'paid'
  return (
    <span className={'kb-kind ' + (paid ? 'ispaid' : '')}>
      {paid ? <IconTargetArrow size={14} /> : <IconLeaf size={14} />}
      {paid ? '投流视频' : '自然流视频'}
    </span>
  )
}
function Poster({ v }) {
  return v?.src ? (
    <img src={v.src} alt="" />
  ) : (
    <span className="kb-fallback">
      <IconMovie size={20} />
    </span>
  )
}
const shortDate = (x) =>
  x ? new Date(x).toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' }) : ''
export function Knowledge({ me, page, go, report }) {
  const archived = page.collection === 'archive',
    demo = page.demo,
    { items, state } = useLibrary(demo)
  const [q, setQ] = useState(''),
    [type, filter] = useState('all')
  const [active, select] = useState(page.section || '')
  const [wide, seeDetail] = useState(!!page.section)
  const sample = useMemo(examples, [])
  const shown = archived
    ? archive
    : demo
      ? [...items, ...sample.filter((r) => !items.some((x) => x.goal === r.goal && x.source === r.source))]
      : items
  const matches = shown.filter(
    (r) =>
      (type === 'all' || type === r.goal) &&
      [
        r.owner,
        r.title,
        r.fact,
        r.action,
        r.comment,
        r.proof.m1?.feedback,
        r.short,
        r.code,
        r.reason,
        r.shoot,
        r.cut,
      ]
        .join(' ')
        .toLocaleLowerCase()
        .includes(q.trim().toLocaleLowerCase()),
  )
  const entry = matches.find((r) => r.key === active) || matches[0]
  useEffect(()=>{
    if(!page.exportBrief||!canWrite(me)||!page.section||entry?.key!==page.section)return
    history.replaceState(null,'',location.hash.replace(/\/brief$/,''))
    report('外部写稿参考',briefText(entry))
  },[page.section,page.exportBrief,entry?.key])
  const v = archived ? entry : entry && byId(entry.source)
  const channel = entry?.proof.channel || '视频号'
  const clear = () => {
    setQ('')
    filter('all')
    seeDetail(false)
  }
  function switchMode(next) {
    if (!archived && next === demo) return
    location.hash = bookRoute(next)
  }
  const openSource = (r) => go('review', r.source, demo, '', r.goal)
  const use = (r) => nextTopic(v || { id: r.source }, r.goal, demo, r.key)
  const title = entry?.short || entry?.action
  const ready = state !== 'loading' && state !== 'error'
  return (
    <div className={'knowledge-page' + (wide && entry ? ' kb-read' : '')}>
      <div className="kb-top">
        <div>
          <h1>知识库</h1>
          <p>
            {archived
              ? '一视频一档 · 林老师 · 2026 年 12 月 11 日发布'
              : demo
                ? '示例和团队经验分开保存。'
                : '从复盘里找经验，用到下一条视频。'}
          </p>
        </div>
        <div className="kb-toggle">
          <button aria-pressed={!demo && !archived} onClick={() => switchMode(false)}>
            团队经验
          </button>
          <button aria-pressed={archived} onClick={() => (location.hash = fromFeishu(''))}>
            飞书归档
          </button>
          <button aria-pressed={demo} onClick={() => switchMode(true)}>
            示例
          </button>
        </div>
      </div>
      {state === 'error' && (
        <div className="kb-retry">
          暂时读不到最新内容。<button onClick={() => refresh(demo)}>重新加载</button>
        </div>
      )}
      {!shown.length ? (
        <section className="kb-start">
          <div className="kb-emptycopy">
            <div className="kb-emblem">
              <IconBook2 size={25} />
            </div>
            <h2>{ready ? '还没有保存的复盘' : '正在读取知识库'}</h2>
            <p>{ready ? '复盘时点「存到知识库」，下次写稿就能直接参考。' : '请稍等片刻。'}</p>
            <div>
              {canOperate(me) && (
                <button className="btn primary" onClick={() => go('video')}>
                  选一条视频复盘 <IconArrowRight size={16} />
                </button>
              )}
              <button className="btn" onClick={() => location.hash = fromFeishu('')}>从历史案例写稿</button>
            </div>
          </div>
          <div className="kb-preview">
            <div>
              <strong>一视频一档</strong>
              <small>飞书归档</small>
            </div>
            {archive.slice(0, 2).map((r) => (
              <button key={r.key} onClick={() => (location.hash = fromFeishu(r.key))}>
                <Poster v={r.archived ? r : byId(r.source)} />
                <div>
                  {badge(r)}
                  <b>{r.short}</b>
                  <p>{r.action}</p>
                </div>
                <IconChevronRight size={16} />
              </button>
            ))}
          </div>
        </section>
      ) : (
        <div className="kb-layout">
          <section className="kb-list">
            <div className="kb-list-top">
              <label>
                <IconSearch size={17} />
                <input
                  type="search"
                  aria-label="搜索知识库"
                  value={q}
                  placeholder="搜标题、复盘内容、销售反馈"
                  onChange={(e) => {
                    setQ(e.target.value)
                    seeDetail(false)
                  }}
                />
              </label>
              <div className="kb-mini">
                {(archived
                  ? [['all', '全部档案']]
                  : [
                      ['all', '全部'],
                      ['natural', '自然流'],
                      ['paid', '投流'],
                    ]
                ).map(([id, name]) => (
                  <button
                    key={id}
                    aria-pressed={type === id}
                    onClick={() => {
                      filter(id)
                      seeDetail(false)
                    }}
                  >
                    {name}
                  </button>
                ))}
                <span>{matches.length} 条</span>
              </div>
            </div>
            <div className="kb-scroll">
              {matches.map((r) => (
                <button
                  key={r.key}
                  aria-pressed={entry === r}
                  className="kb-item"
                  onClick={() => {
                    select(r.key)
                    seeDetail(true)
                    history.replaceState(null, '', archived ? fromFeishu(r.key) : bookRoute(demo, r.key))
                  }}
                >
                  <Poster v={r.archived ? r : byId(r.source)} />
                  <div>
                    <div>
                      {badge(r)}
                      <time>{archived ? r.status : shortDate(r.created)}</time>
                    </div>
                    <b>{r.short || r.action}</b>
                    <small>{displayTitle(r.title)}</small>
                  </div>
                </button>
              ))}
              {!entry && (
                <div className="kb-no">
                  <b>没找到相关经验</b>
                  <button onClick={clear}>清除筛选</button>
                </div>
              )}
            </div>
          </section>
          {entry ? (
            <article className="kb-detail" key={entry.key}>
              <button
                className="kb-list-back"
                onClick={() => {
                  seeDetail(false)
                  history.replaceState(null, '', archived ? fromFeishu('') : bookRoute(demo))
                }}
              >
                <IconArrowLeft size={15} />
                全部经验
              </button>
              <div className="kb-by">
                {badge(entry)}
                <span>{archived ? entry.status : entry.example ? '示例' : verdictLabel(entry.verdict)}</span>
                {entry.created && <span>{new Date(entry.created).toLocaleDateString('zh-CN')} 保存</span>}
              </div>
              <h2>{title}</h2>
              {entry.source===dossierSource&&!demo&&canOperate(me)&&<button className="vx-entry" onClick={()=>location.hash=dossierURL}><IconMovie size={17}/>打开完整视频档案 · 原片与逐段拆解 <IconArrowRight size={15}/></button>}
              {archived ? (
                <CaseView r={entry} />
              ) : (
                <>
                  <div className="kb-source">
                    <Poster v={v} />
                    <div>
                      <b>{displayTitle(entry.title)}</b>
                      <span>
                        {entry.owner} · {channel}
                      </span>
                    </div>
                    {v && canOperate(me) && (
                      <button onClick={() => openSource(entry)}>
                        查看复盘
                        <IconChevronRight size={14} />
                      </button>
                    )}
                  </div>
                  <div className="kb-notes">
                    <section>
                      <h3>
                        <IconNotes size={17} />
                        这条视频表现怎么样
                      </h3>
                      <p>{entry.fact}</p>
                      {entry.baseline != null && (
                        <small>
                          {probes[entry.metric]}　<b>{probeLabel(entry.metric, entry.baseline)}</b>
                        </small>
                      )}
                    </section>
                    {entry.proof.m1 && (
                      <section>
                        <h3>
                          <IconMessage size={17} />
                          销售反馈
                        </h3>
                        <p>{entry.proof.m1.feedback || entry.proof.m1.tag}</p>
                        <small>
                          新增 {entry.proof.m1.total} 人　有效 {entry.proof.m1.valid} 人　
                          {entry.proof.m1.won != null ? '成交 ' + entry.proof.m1.won + ' 人' : ''}
                        </small>
                      </section>
                    )}
                    <section className="kb-take">
                      <h3>
                        <IconBulb size={18} />
                        {entry.comment ? '后来效果如何' : entry.short ? '下一条可以这样试' : '下次重点看'}
                      </h3>
                      <p>
                        {entry.comment ||
                          (entry.short
                            ? entry.action
                            : '发布后看看「' + probes[entry.metric] + '」有没有改善。')}
                      </p>
                    </section>
                  </div>
                  <SavedDetails proof={entry.proof} />
                </>
              )}
              {canWrite(me) && (
                <div className="kb-next">
                  <Brief entry={entry} report={report}/><button className="btn" onClick={() => use(entry)}>
                    <IconFilePencil size={17} />
                    在工作台写选题
                  </button>
                </div>
              )}
            </article>
          ) : (
            <section className="kb-no kb-nodetail">
              <IconBook2 size={33} />
              换个关键词，或切换视频类型
            </section>
          )}
        </div>
      )}
    </div>
  )
}
