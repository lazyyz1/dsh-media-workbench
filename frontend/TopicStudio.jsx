import {published} from './bridge'
import {ProductionCrew} from './studio/Production'
import {scopes} from './studio/commands'
const drafts=new Map()
import { archive } from './dossiers'
import { verdictLabel, displayTitle } from './MediaNav'
import { useState, useEffect, useRef } from 'react'
import {
  IconArrowRight,
  IconBook2,
  IconSparkles,
  IconX,
  IconCheck,
  IconSend,
  IconArrowUpRight,
  IconLeaf,
  IconTargetArrow,
  IconFileText,

} from '@tabler/icons-react'
import { createCard, people, name, uid, log, has, activeCard, stage } from './studio/model'
import { safeText } from './studio/core/projection'
import { safeGet, probes, probeLabel } from './logic'
import {
  ns,
  names,
  refsFor,
  rankRefs,
  redact,
  makeURL,

  compose,
  uidLoop,

  getCard,
} from './bridge'
import './topic.css'

import { lessons, useLibrary, online, refresh } from './knowledge'

function startArgs() {
  const p = new URLSearchParams(location.hash.split('?')[1] || '')
  return {
    topic: p.get('topic') === '1',
    source: p.get('source')||'',
    example: false,
    goal: p.get('goal') === 'natural' ? 'natural' : 'paid',
    lesson: p.get('lesson') || '',
    useDraft: p.get('draft') === '1',
    fromDossier:false,
  }
}
const draftKey = (m, a) =>
  ns + 'draft/' + m.id + '/' + (a.example ? 'demo/' : 'local/') + (a.lesson || a.source || 'scratch') + (a.fromDossier?'/programming':'')
export function NewTopic({ p }) {
  const [args, set] = useState(() => startArgs())
  if (!has(p.me, '交稿')) return null
  const open = () => set({ topic: true, source: 0, goal: 'natural', example: false, lesson: '' })
  function close() {
    set({ topic: false })
    if (startArgs().topic)
      history.replaceState(null, '', makeURL(p.me.id, { page: p.me.boss ? 'home' : 'board' }))
  }
  return (
    <>
      <button className="btn idea-launch" onClick={open}>
        <IconSparkles size={16} />
        辅助写稿
      </button>
      {args.topic && <Composer key={p.me.id} p={p} args={args} close={close} />}
    </>
  )
}
function fresh(p, args) {
  const reviewers = people(p.db, '审稿')
  const reviewer =
    reviewers.find((m) => m.id !== p.me.id && m.boss) ||
    reviewers.find((m) => m.id !== p.me.id) ||
    reviewers[0]
  const v=published().find(t=>t.cardId===args.source||String(t.id)===args.source)||p.db.cards.find(t=>t.id===args.source)
  const old = lessons(args.example).find((e) => e.key === args.lesson)
  const draft =     args.useDraft && old?.draft
      ? {
          ...old.draft,
          goal:
            safeText(old.draft.goal) === old.draft.goal
              ? old.draft.goal
              : '只改一处，看看有效客户占比有没有提高。',
        }
      : null
  return {
    nonce: uidLoop(),
    question: draft?.title || old?.title || v?.title || '',
    goal: args.goal,
    example: args.example,
    style: 'case',
    ip: v?.ip||v?.owner||'',
    reviewer: reviewer?.id || '',
    turn: 0,
    refs: null,
    title: draft?.title || '',
    body: draft?.body || '',
    shot: draft?.shot||'',
    cover: '',
    action: draft?.goal || '',
    metric: old?.metric || '',
    why: [],
    manual: !!draft,
    ready: !!draft,
  }
}
const labelSource = (r) =>
  r.archived
    ? '飞书归档'
    : r.written
      ? '知识库 · ' + verdictLabel(r.verdict)
      : r.sales
        ? '复盘和销售反馈'
        : '作品观察'
function Composer({ p, args, close }) {
  const available=scopes(p)
  const [scopeIndex,setScope]=useState(0),[crew,setCrew]=useState({})
  const scope=available[scopeIndex]
  const dlg = useRef(null),
    writing = useRef(false),
    initial = draftKey(p.me, args)
  const [form, set] = useState(() => {
      const saved = !args.useDraft && drafts.get(initial)
      return saved && saved.example === args.example ? saved : fresh(p, args)
    }),
    [busy, wait] = useState(false),
    [err, warn] = useState(''),
    [msg, notice] = useState(''),
    [pickAll, expand] = useState(false)
  const { goal, question, example } = form
  const library = useLibrary(example)
  const store = draftKey(p.me, { ...args, example })
  useEffect(() => {
    const d = dlg.current
    d.showModal()
    return () => d.close()
  }, [])
  const sources = refsFor(example, goal).filter((r) => r.kind === goal)
  const pool = rankRefs(sources, question, goal)
  const pinned = pool.find((r) => r.key === args.lesson) || pool.find((r) => r.source === args.source)
  const defaults = [...new Map([...(pinned ? [pinned] : []), ...pool].map((r) => [r.key, r])).values()]
    .filter((r, i, list) => list.findIndex((y) => y.source === r.source) === i)
    .slice(0, 2)
  const refs =
    form.refs === null
      ? pinned?.archived
        ? [pinned]
        : defaults
      : form.refs.map((id) => pool.find((r) => r.key === id)).filter(Boolean)
  const menu = [...refs, ...pool.filter((r) => !refs.some(x=>x.source===r.source) && !pool.some(x=>x.source===r.source&&x.written&&!r.written))]
  const usable = menu.some((r) => r.sales)
  function patch(fields, save = false) {
    const x = { ...form, ...fields }
    set(x)
    warn('')
    notice('')
    if (save) persist(x)
  }
  function persist(x) {
    try {
      drafts.set(store,structuredClone(x))
      notice('草稿暂存于当前页面，刷新后清空')
    } catch {
      warn('浏览器无法保存草稿，请勿关闭窗口。')
    }
  }
  function modifySource(patchData) {
    if (patchData.goal === goal) return
    patch({
      ...patchData,
      dirty: form.ready,
      why: [],
      refs: patchData.refs === undefined ? null : patchData.refs,
    })
  }
  function selectRef(r) {
    const ids = refs.map((x) => x.key)
    if (!ids.includes(r.key) && ids.length >= 3) return warn('最多引用 3 条，先取消一条再选。')
    modifySource({ refs: ids.includes(r.key) ? ids.filter((k) => k !== r.key) : [...ids, r.key] })
  }
  function generate() {
    if (!question.trim() && !refs.length) return warn('先写一句想法或选一条复盘。')
    if (library.state === 'loading') return warn('正在读取知识库，请稍后起稿。')
    const draft = compose({ ...form, refs })
    patch({
      ...draft,
      manual: false,
      turn: form.turn + 1,
      refs: refs.map((r) => r.key),
      ready: true,
      dirty: false,
      backup: form.ready
        ? { title: form.title, body: form.body, action: form.action, shot: form.shot, cover: form.cover }
        : null,
    })
  }
  function submit() {
    if (writing.current) return
    if (!has(p.me, '交稿') || !form.title.trim() || !form.body.trim()) return warn('请补齐标题与口播正文。')
    if (!scope || !crew.destinationId || !crew.assignedShooterId || !crew.assignedEditorId ||
      crew.assignedShooterId===crew.assignedEditorId) return warn('请确认出镜账号，分别指定拍摄和剪辑。')
    if (form.dirty) return warn('参考来源已变化。重新起稿，或选择沿用现稿。')
    if (!form.action.trim()) return warn('写下发布后最想了解的结果。')
    if ([form.title, form.body, form.action, form.shot].some((x) => safeText(x) !== x))
      return warn('稿件暂不包含投放金额、客户信息或联系方式，请将它们留在复盘里。')
    const c = createCard(p.db, p.me, {
      title: form.title.trim(),
      ip: form.ip.trim(),
      body: form.body.trim(),
      caption: form.title.trim(),
      coverTitle: form.cover,
      shots: form.shot.trim()
        ? [{ duration: '开场', visual: form.shot, speech: form.body.split('\n')[0] }]
        : [],
    })
    c.businessLine = crew.destinationId === 'duanzong_c' ? 'C' : 'B'
    c.productionScope=scope
    c.productionCrew=crew
    c.reviewer=crew.assignedReviewerId||''
    c.worker=crew.assignedShooterId
    c.editor=crew.assignedEditorId
    c.approved = false
    c.goal = form.goal
    c.loopKey = form.nonce
    c.loop = {
      goal: form.goal,
      example,
      nonce: form.nonce,
      question: form.question,
      action: form.action,
      metric: form.metric || (goal === 'natural' ? 'organicHold' : 'quality'),
      refs: refs.map((r) => ({
        ...r,
        fact: redact(r.fact),
        action: redact(r.action),
        sales: r.sales ? true : false,
      })),
      from: args.source || null,
      via: form.manual ? '人工编辑' : '辅助起稿',
      createdAt: new Date().toISOString(),
      result: null,
    }
    c.history = []
    log(c, p.me, '提交审稿')
    writing.current = true
    wait(true)
    warn('')
    return p
      .save(
        (d) => {
          if (
            !d.members.find((m) => m.id === p.me.id && has(m, '交稿'))
          )
            throw Error('权限已变化，请重新选择')
          if (
            d.cards.some(
              (t) =>
                t.loopKey === c.loopKey || (activeCard(t) && t.title.trim() === c.title && t.ip === c.ip),
            )
          )
            throw Error('相同标题已经建卡，请检查待审稿或修改标题。')
          d.cards.unshift(c)
        },
        '已建卡，等待负责人审稿',
      )
      .then((ok) => {
        if (ok) {
          try {
            drafts.delete(store)
          } catch {}
          close()
          p.open(c.id)
        } else warn('未送审。请检查重复标题和当前权限，稿件仍在这里。')
      })
      .finally(() => {
        writing.current = false
        wait(false)
      })
  }
  return (
    <dialog
      className="idea-window"
      aria-label="知识库选题"
      ref={dlg}
      onCancel={(e) => {
        e.preventDefault()
        persist(form)
        close()
      }}
      onPaste={(e) => e.stopPropagation()}
    >
      <div className="idea-head">
        <div>
          <IconSparkles size={20} />
          <h2>写选题</h2>
          <span>
            {p.me.name} · {p.me.boss ? '老板' : '运营'}
          </span>
        </div>
        <div>
          <button
            aria-label="关闭选题"
            onClick={() => {
              persist(form)
              close()
            }}
          >
            <IconX size={19} />
          </button>
        </div>
      </div>
      <div className="idea-body">
        <div className="idea-left">
          <h3>参考哪类历史经验？</h3>
          <div className="idea-modes">
            {Object.keys(names).map((k) => (
              <button key={k} aria-pressed={goal === k} onClick={() => modifySource({ goal: k })}>
                {k === 'natural' ? <IconLeaf size={17} /> : <IconTargetArrow size={17} />}
                {names[k]}
              </button>
            ))}
          </div>
          <label>
            想讲什么？
            <textarea
              aria-label="选题想法"
              rows={3}
              placeholder="例如，校长怎么把一次试听变成有效的家长回访？"
              value={question}
              maxLength={360}
              onChange={(e) =>
                patch({ question: e.target.value, dirty: form.ready, refs: form.ready ? form.refs : null })
              }
            />
          </label>
          <div className="idea-between">
            <h3>参考过往经验</h3>
            <small>新媒体知识库</small>
          </div>
          <small>
            {example
              ? ''
              : goal === 'paid'
                ? !usable
                  ? '还没有销售反馈，先参考作品表现。'
                  : '参考销售反馈，帮你想清楚这条视频讲给谁听。'
                : '优先参考自然流视频。也可以直接写下自己的想法。'}
          </small>
          {library.state === 'error' && (
            <button className="idea-sub" onClick={() => refresh(example)}>
              知识库未连接，点此重试
            </button>
          )}
          <div className="idea-menu">
            {menu.slice(0, pickAll ? menu.length : Math.max(2, refs.length)).map((r) => (
              <button key={r.key} aria-pressed={refs.includes(r)} onClick={() => selectRef(r)}>
                <div>
                  <small>{labelSource(r)}</small>
                  <b>{displayTitle(r.title)}</b>
                  <span>{r.comment || r.action}</span>
                  {r.sales && <span className="idea-sales">销售反馈 · {r.sales}</span>}
                </div>
                <IconCheck size={15} />
              </button>
            ))}
          </div>
          {menu.length > 2 && (
            <button className="idea-sub" onClick={() => expand(!pickAll)}>
              {pickAll ? '收起参考' : '更换参考 · ' + menu.length + ' 条'}
            </button>
          )}
          <button className="idea-generate" onClick={generate}>
            <IconSparkles size={16} />
            {form.ready ? '根据参考重新起稿' : 'AI 起草选题稿'}
          </button>
          <small className="idea-center">根据参考经验整理初稿，请核对内容后送审。</small>
        </div>
        <div className="idea-right">
          <div className="idea-between">
            <h3>选题稿</h3>
            <button className="idea-sub" onClick={() => persist(form)}>
              保存草稿
            </button>
          </div>
          {form.ready ? (
            <>
              <label>
                标题
                <input
                  aria-label="选题标题"
                  value={form.title}
                  maxLength={76}
                  onChange={(e) => patch({ title: e.target.value })}
                />
              </label>
              <label>
                口播正文
                <textarea
                  rows={10}
                  className="idea-script"
                  value={form.body}
                  maxLength={10000}
                  onChange={(e) => patch({ body: e.target.value })}
                />
              </label>
              <label>
                拍摄提示
                <input value={form.shot} maxLength={280} onChange={(e) => patch({ shot: e.target.value })} />
              </label>
              <label>
                发布后看什么
                <input
                  value={form.action}
                  maxLength={280}
                  onChange={(e) => patch({ action: e.target.value })}
                />
              </label>
              {!!form.why.length && (
                <details className="idea-evidence" open>
                  <summary>起稿参考 · {refs.length} 条</summary>
                  {form.why.map((w, i) => (
                    <p key={i}>{w}</p>
                  ))}
                </details>
              )}
              {form.dirty && (
                <div className="idea-caution">
                  参考或目标已变化。
                  <button
                    className="idea-sub"
                    onClick={() =>
                      patch({
                        manual: true,
                        dirty: false,
                        metric: refs[0]?.metric || (goal === 'natural' ? 'organicHold' : 'quality'),
                        action:
                          refs[0]?.action && safeText(refs[0].action) === refs[0].action
                            ? refs[0].action
                            : goal === 'natural'
                              ? '观察首次发布后 24 小时的 3 秒留存率'
                              : '核对 有效客户占比',
                        refs: refs.map((r) => r.key),
                      })
                    }
                  >
                    沿用现稿并确认参考
                  </button>
                </div>
              )}
              {form.backup && (
                <button
                  className="idea-sub"
                  onClick={() => patch({ ...form.backup, backup: null, manual: true, dirty: true })}
                >
                  恢复上次正文
                </button>
              )}
            </>
          ) : (
            <div className="idea-empty">
              <IconFileText size={34} />
              <b>先写一句想法，或粘贴现成稿件</b>
              <p>起稿后可以修改标题和口播，确认后直接送审。</p>
              <button
                className="idea-sub"
                onClick={() =>
                  patch({
                    ready: true,
                    manual: true,
                    action: goal === 'natural' ? '观察首次发布后 24 小时的 3 秒留存率' : '核对 有效客户占比',
                  })
                }
              >
                自己写或粘贴现成稿件 <IconArrowRight size={15} />
              </button>
            </div>
          )}
        </div>
      </div>
      {form.ready&&<div className="topic-staff">
        <ProductionCrew p={p} scope={scope} value={crew} onChange={setCrew} includeIP/>
      </div>}
      <div className="idea-foot">
        <label>
          出镜人
          <input
            aria-label="选题出镜人"
            value={form.ip}
            maxLength={24}
            onChange={(e) => patch({ ip: e.target.value })}
          />
        </label>
        <label>
          发布账号
          <select aria-label="选题发布账号" value={scopeIndex}
            onChange={e=>{setScope(Number(e.target.value));setCrew({})}}>
            {available.map((s,i)=><option key={i} value={i}>{s.accountId} · {s.businessLine}</option>)}
          </select>
        </label>
        <small role="status">{err || msg}</small>
        <button className="btn primary" onClick={submit} disabled={busy || !form.ready}>
          <IconSend size={16} />
          建卡送审
        </button>
      </div>
    </dialog>
  )
}

export function CardIntent({ c, p, switchTo }) {

  if (!c.loopKey || !c.goal || !(has(p.me,'交稿')||has(p.me,'审稿'))) return null
  const manager = has(p.me, '审稿') || has(p.me, '交稿')
  const x = manager ? getCard(c.id)?.loop : null
  const person = p.db.members.find((m) => m.id === c.reviewer)
  return (
    <section className="idea-tag">
      <div className="idea-between">
        <strong>
          创作参考 · {names[c.goal]}

        </strong>
      </div>
      {x && (
        <>
          <p>发布后看什么 · {x.action}</p>
          {x.refs.length > 0 && (
            <details>
              <summary>参考了 {x.refs.length} 条经验</summary>
              {x.refs.map((r) => (
                <div key={r.key}>
                  <b>
                    《{displayTitle(r.title)}》 · {verdictLabel(r.verdict)}
                  </b>
                  <p>{r.comment || r.action}</p>
                  {r.sales && <small>已参考销售反馈{r.example ? '（模拟）' : ''}</small>}
                </div>
              ))}
            </details>
          )}
        </>
      )}
    </section>
  )
}
