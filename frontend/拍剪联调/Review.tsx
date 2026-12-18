import { type ReactNode, useEffect, useRef, useState } from 'react'
import {inferTag} from './creativeFacts'
import { demoCloudUrl, safeCloudUrl } from './cloudUtils'
import {
  IconCamera,
  IconLayoutSidebar,
  IconMovie,
  IconMessageCircle,
  IconChevronLeft,
  IconChevronRight,
  IconLock,
  IconCloud,
  IconFileText,
  IconCheck,
  IconPlayerPauseFilled,
  IconPlayerPlayFilled,
  IconRewindBackward5,
  IconRewindForward5,
  IconVolume,
  IconVolumeOff,
  IconMaximize,
  IconSend,
  IconArrowUpRight,
  IconArrowLeft,
} from '@tabler/icons-react'
import { FrameEditor, FrameImage } from './Frames'
import {
  type Card,
  type Clip,
  type DetailProps,
  type Comment,
  editor,
  latest,
  log,
  name,
  stamp,
  uid,
  timecode,
  clock,
} from './model'
import { saved, remember as cache } from './storage'
import { activeCard, stage, roughPending, liveNotes, matchesIP, defaultAccounts, now } from './model'
import { frameThumb, cover } from './media'
import {
  canFinalReview,
  manages,
  canComment,
  canDecide,
  canResolveComment,
  canWithdrawComment,
} from './permissions'
import { Copy, Drive } from './shared'
import { routeValid, routeNames, ensureTasks, grantMaster } from './core/publishing'
import MediaPlayer, { useMediaSource, Timeline, seek } from './shared/MediaPlayer'
import './review.css'

type Draft = { category?: string; text: string; at: number | null; general: boolean; time: string }
const blank: Draft = { text: '', at: null, general: false, time: '' }
function draftFor(key: string) {
  try {
    return (JSON.parse(sessionStorage.getItem(key) || 'null') || blank) as Draft
  } catch {
    return blank
  }
}
function marker(n: Comment) {
  return n.scope === 'all' ? '整片' : timecode(n.at)
}
function byTime(a: Comment, b: Comment) {
  return (a.scope === 'all' ? Infinity : a.at) - (b.scope === 'all' ? Infinity : b.at)
}
export const countComments = (c: Card) =>
  c.clips.reduce((sum, x) => sum + liveNotes(x).length + Number(!!x.reason), 0)
function ReviewList({
  p,
  v,
  jump,
  active,
}: {
  p: DetailProps
  v: Clip
  jump: (n: Comment) => void
  active: string
}) {
  return (
    <div className="rv-list">
      {liveNotes(v)
        .sort(byTime)
        .map((n) => (
          <div
            className={'rv-note ' + (n.id === active ? 'selected' : '')}
            key={'note:' + n.id}
            data-comment={n.id}
          >
            <button
              type="button"
              className="rv-pin"
              disabled={n.scope === 'all'}
              title={n.scope === 'all' ? '整片意见' : '定位到 ' + marker(n)}
              onClick={() => jump(n)}
            >
              {n.scope !== 'all' && <IconPlayerPlayFilled size={11} />}
              {marker(n)}
            </button>
            <div>
              <div className="rv-by">
                <b>
                  <i className="avatar">{n.who[0]}</i>
                  {n.who}
                </b>
                <small>
                  <em>{n.category||inferTag(n.text)}</em> {n.time.slice(5)}
                </small>
              </div>
              <p>{n.text}</p>
              <FrameImage c={n} />
              <Resolution {...{ p, v, n }} />
            </div>
          </div>
        ))}
      {v.reason && (
        <div className="rv-note">
          <span className="rv-pin">整片</span>
          <p>{v.reason}</p>
        </div>
      )}
    </div>
  )
}
type Focus = { clip: string; note?: string }
export function Viewing(p: DetailProps & { compact?: boolean }) {
  const { c } = p
  const last = latest(c)!
  const [selected, show] = useState<Focus>({ clip: last.id }),
    [expanded, toggle] = useState(!p.compact)
  const v = c.clips.find((x) => x.id === selected.clip) || last
  const summary = c.clips
    .slice()
    .reverse()
    .filter((x) => liveNotes(x).length || x.reason)
  const count = countComments(c)
  const pane = useRef<HTMLDivElement>(null)
  function focus(target: Focus) {
    show(target)
    toggle(true)
    requestAnimationFrame(() => pane.current?.scrollIntoView({ block: 'nearest' }))
  }
  return (
    <div ref={pane} className={'rv ' + (expanded ? 'open' : 'closed')}>
      {!expanded ? (
        <div className="rv-summary">
          <div className="between">
            <b>
              审片记录 · {c.clips.length} 版 · {count} 条意见
            </b>
            <button className="link3" onClick={() => focus({ clip: last.id })}>
              回看视频 <IconArrowUpRight size={15} />
            </button>
          </div>
          {summary.map((t) => (
            <div key={'snippet:' + t.id} className="rv-snippet">
              <small>
                {t.kind} V{t.rev} ·{' '}
                {t.withdrawnAt ? '已撤回' : t.supersededBy ? '已替换' : t.decision || '未下结论'}
                {t.reviewedBy ? ' · ' + name(p.db, t.reviewedBy) : ''}
              </small>
              {liveNotes(t).length > 0 && canResolveComment(c, p.me, t, liveNotes(t)[0]) && (
                <p>还有 {liveNotes(t).filter((n) => !n.done).length} 条意见未处理</p>
              )}
              {liveNotes(t)
                .sort(byTime)
                .map((n) => (
                  <div key={'summary:' + n.id}>
                    <button className="rv-quote" onClick={() => focus({ clip: t.id, note: n.id })}>
                      <span className="rv-pin">{marker(n)}</span>
                      <span>{n.text}</span>
                      {frameThumb(n.frame) && <img src={n.frame} alt="画面标记" />}
                    </button>
                    <Resolution {...{ p, v: t, n }} />
                  </div>
                ))}
              {t.reason && <p>{t.reason}</p>}
            </div>
          ))}
        </div>
      ) : (
        <>
          <div className="rv-head">
            <div className="versions">
              {c.clips.map((t) => (
                <button
                  key={'version:' + t.id}
                  aria-pressed={v.id === t.id}
                  className={v.id === t.id ? 'active' : ''}
                  onClick={() => show({ clip: t.id })}
                >
                  {t.kind} V{t.rev}
                  {liveNotes(t).length ? ' · ' + liveNotes(t).length + ' 条' : ''}
                </button>
              ))}
            </div>
            {p.compact ? (
              <button className="link3" onClick={() => toggle(false)}>
                <IconArrowLeft size={15} />
                收起回看
              </button>
            ) : (
              <small>共 {count} 条意见</small>
            )}
          </div>
          {v === last && c.clips.length > 1 && <Compare p={p} v={c.clips.at(-2)!} focus={focus} />}
          <Preview key={'preview:' + v.id} p={p} v={v} target={selected.note} focus={focus} />
        </>
      )}
    </div>
  )
}
export type FixedQueue = {
  items: { cardId: string; clipId: string }[]
  index: number
  busy: boolean
  results: Record<string, string>
  jump: (index: number) => void
  move: (step: number) => void
}
type DeskProps = {
  p: DetailProps
  close: () => void
  queue?: FixedQueue
  tools: ReactNode
  records: ReactNode
  delivery: ReactNode
}
type DeskLayout = Pick<DeskProps, 'records' | 'delivery'> & { head: ReactNode; foot: ReactNode }

export function ReviewDesk({ p, close, queue, tools, records, delivery }: DeskProps) {
  const { db, c, me } = p
  const last = latest(c)!
  const [selected, focus] = useState<Focus>({ clip: last.id })
  const v = c.clips.find((t) => t.id === selected.clip) || last
  const [collapsed, fold] = useState(() => saved('xsj-review-collapsed') === 'yes')
  const [drawer, expand] = useState(false)
  const [working, wait] = useState(false)
  const busy = working || queue?.busy || p.busy
  const board = useRef<HTMLElement>(null)
  useEffect(() => {
    board.current?.focus({ preventScroll: true })
    board.current?.querySelector('.desk-entry.current')?.scrollIntoView({ block: 'nearest' })
  }, [c.id])
  const pending = db.cards.filter((x) => {
    const t = latest(x)
    return t && canDecide(x, me, t)
  })
  const rows = queue
    ? queue.items.map((t) => db.cards.find((x) => x.id === t.cardId))
    : db.cards.filter(
        (x) =>
          x.id === c.id ||
          (activeCard(x) &&
            (stage(x) === '待审片' || roughPending(x)) &&
            (pending.includes(x) || editor(x) === me.id || manages(me))),
      )
  const index = queue?.index ?? rows.findIndex((x) => x?.id === c.id)
  const jump = (i: number) => {
    if (busy || document.querySelector('.overlay3')) return
    expand(false)
    if (index === i) return
    if (queue) queue.jump(i)
    else if (rows[i]) p.open(rows[i]!.id)
  }
  function toggle() {
    if (matchMedia('(max-width:920px)').matches) return expand(!drawer)
    cache('xsj-review-collapsed', collapsed ? '' : 'yes')
    fold(!collapsed)
  }
  const progress = index + 1 + ' / ' + rows.length
  const head = (
    <div className="desk-head">
      <div className="desk-title">
        <button
          className="icon-btn desk-toggle"
          aria-label={collapsed ? '展开队列' : '切换队列'}
          onClick={toggle}
        >
          <IconLayoutSidebar size={19} />
        </button>
        <button className="link3 desk-back" aria-label="关闭" disabled={busy} onClick={close}>
          <IconArrowLeft size={17} />
          返回{p.backLabel || '看板'}
        </button>
        <h2 title={c.title}>{c.title}</h2>
        <span className="desk-state">
          {v === last ? (v.kind === '初剪' ? (v.decision ? '初剪已看' : '初剪可看') : '精剪待审') : '历史版'}
        </span>
      </div>
      <div className="desk-sub">
        <small>
          {c.ip || '团队'} · {name(db, v.by)} 剪辑 · {v.when.slice(5)} 提交
        </small>
        {tools}
      </div>
      <div className="versions">
        {c.clips.map((t) => (
          <button
            key={'version:' + t.id}
            disabled={busy}
            className={v === t ? 'active' : ''}
            aria-pressed={v === t}
            onClick={() => focus({ clip: t.id })}
          >
            {t.kind} V{t.rev}
            {liveNotes(t).length ? ' · ' + liveNotes(t).length + ' 条' : ''}
          </button>
        ))}
      </div>
    </div>
  )
  const foot = (
    <div className="desk-step">
      <button
        aria-label="上一条"
        disabled={busy || rows.length < 2 || (!queue && index === 0)}
        onClick={() => (queue ? queue.move(-1) : jump(index - 1))}
      >
        <IconChevronLeft size={16} />
        上一条
      </button>
      <small>
        {queue ? '待审队列 ' : ''}
        {progress}
      </small>
      <button
        aria-label="下一条"
        disabled={busy || rows.length < 2 || (!queue && index === rows.length - 1)}
        onClick={() => (queue ? queue.move(1) : jump(index + 1))}
      >
        下一条
        <IconChevronRight size={16} />
      </button>
    </div>
  )
  return (
    <div className="scrim studio-scrim">
      <section
        ref={board}
        tabIndex={-1}
        className={'sheet studio-desk' + (collapsed ? ' collapsed' : '') + (drawer ? ' drawer' : '')}
        role="dialog"
        aria-modal="true"
        aria-label={c.title}
        aria-busy={!!busy}
      >
        {drawer && <button className="desk-shade" aria-label="关闭队列" onClick={() => expand(false)} />}
        <aside className="desk-rail">
          <div className="rail-top">
            <IconMovie size={20} />
            <strong>{queue ? '连续审片' : '审片队列'}</strong>
            <button className="icon-btn" aria-label="收起队列" onClick={toggle}>
              <IconLayoutSidebar size={19} />
            </button>
          </div>
          <small className="rail-count">
            {queue ? '待审队列 ' + progress : '待我审 ' + pending.length + ' 条'}
          </small>
          <div className="desk-entries">
            {rows.map((row, i) => {
              if (!row) return null
              const clip = latest(row)!
              const done =
                queue?.results[row.id] ||
                (queue && (clip?.id !== queue.items[i].clipId || !canFinalReview(row, me)) ? '已变更' : '')
              const img = cover(row.thumb) || frameThumb(row.thumb)
              return (
                <button
                  key={'entry:' + row.id}
                  aria-current={i === index}
                  disabled={busy || !!done}
                  className={'desk-entry' + (i === index ? ' current' : '')}
                  onClick={() => jump(i)}
                >
                  {img ? (
                    <img src={img} alt="" />
                  ) : (
                    <span className="rail-empty">
                      <IconMovie size={18} />
                    </span>
                  )}
                  <span className="rail-info">
                    <span className="rail-meta">
                      <span className={'desk-state ' + (clip?.kind === '初剪' ? 'rough' : '')}>
                        {done ||
                          (clip?.kind === '初剪' ? (clip.decision ? '初剪已看' : '初剪可看') : '精剪待审')}
                      </span>
                      <small>V{clip?.rev}</small>
                    </span>
                    <strong>{row.title}</strong>
                    <span className="rail-meta">
                      <small>
                        {row.ip || '团队'} · {name(db, editor(row))}
                      </small>
                      <small>
                        <IconMessageCircle size={13} />
                        {countComments(row)}
                      </small>
                    </span>
                  </span>
                </button>
              )
            })}
          </div>
        </aside>
        <div className="rv desk-view">
          <Preview
            key={'preview:' + v.id}
            p={{
              ...p,
              onBusy: (b) => {
                wait(b)
                p.onBusy?.(b)
              },
            }}
            v={v}
            target={selected.note}
            focus={focus}
            desk={{ head, foot, records, delivery }}
          />
        </div>
      </section>
    </div>
  )
}

function Preview({
  desk,
  p,
  v,
  target,
  focus,
}: {
  p: DetailProps
  v: Clip
  desk?: DeskLayout
  target?: string
  focus: (t: Focus) => void
}) {
  const { c, db, me, update, toast } = p
  const [records, showRecords] = useState(false)
  const [rapid,quick]=useState(false)
  function quickNote(kind:string,text:string){
    if(busy||snap||!review)return
    const here=ready?pause():null
    remember({...draft,category:kind, text:draft.text.trim()?draft.text.trim()+'。'+text:text,
      general:ready?false:draft.general,at:ready?(draft.text&&draft.at!==null?draft.at:here):draft.at})
    quick(false)
  }
  const isLatest = latest(c)!.id === v.id
  const review = canComment(c, me, v),
    decide = canDecide(c, me, v)
  const [adAllowed, authorize] = useState(false),
    [shareAllowed, share] = useState(false),
    [allowRemix, remix] = useState(false)
  const [ad, recommend] = useState(false),
    [privacy, verify] = useState(false),
    [kind, tag] = useState<Clip['returnKind']>()
  const [busy, lockUI] = useState(false),
    pending = useRef(false)
  function waiting(b: boolean) {
    pending.current = b
    lockUI(b)
    p.onBusy?.(b)
  }
  const rough = v.kind === '初剪'
  const key = ['xsj-comment', me.id, c.id, v.id].join('/')
  const [draft, write] = useState<Draft>(() => draftFor(key))
  const [still, setStill] = useState('')
  const [source, load] = useState(''),
    [bad, fail] = useState(false),
    [ready, setReady] = useState(false)
  const [playing, play] = useState(false),
    [mute, silence] = useState(false),
    [rate, speed] = useState(() => {
      const r = Number(saved('xsj-studio-rate/' + me.id))
      try {
        const n = Number(localStorage.getItem('xsj-studio-rate/' + me.id)) || r
        return [0.75, 1, 1.25, 1.5, 2].includes(n) ? n : 1
      } catch {
        return 1
      }
    }),
    [at, time] = useState(0),
    [len, duration] = useState(0)
  const [active, pick] = useState(target || ''),
    [checked, seen] = useState(false),
    [error, warn] = useState(''),
    [snap, capture] = useState(false)
  useEffect(() => {
    if (!snap) return
    p.onBusy?.(true)
    return () => p.onBusy?.(false)
  }, [snap])
  const [publish, targets] = useState(() => defaultAccounts(db, c))
  const accountStamp = JSON.stringify(db.accounts)
  useEffect(() => targets(defaultAccounts(db, c)), [accountStamp, c.ip])
  function option(a: (typeof db.accounts)[number]) {
    return (
      <label className="check" key={'account:' + a.id}>
        <input
          type="checkbox"
          checked={publish.includes(a.id)}
          onChange={() =>
            targets(publish.includes(a.id) ? publish.filter((id) => id !== a.id) : [...publish, a.id])
          }
        />
        {a.channel} · {a.name}
        {a.ip ? ' · ' + a.ip : ''} · {routeNames(db, c, [a.id])}
      </label>
    )
  }
  const video = useRef<HTMLVideoElement>(null),
    stage = useRef<HTMLDivElement>(null),
    area = useRef<HTMLTextAreaElement>(null)
  const start = useRef(v.notes.find((n) => n.id === target && n.scope !== 'all')?.at ?? draft.at ?? 0)
  const [temporary, selectFile] = useState<File>()
  useEffect(() => {
    if (!temporary) return
    const url = URL.createObjectURL(temporary)
    load(url)
    fail(false)
    setReady(false)
    time(0)
    pick('')
    warn('')
    return () => URL.revokeObjectURL(url)
  }, [temporary])
  useEffect(() => {
    const el = video.current
    return () => {
      el?.pause()
    }
  }, [source])
  const externalLink = safeCloudUrl(v.link)
  const verified = ready || (!!externalLink && checked)
  const playingHere = !!source && !bad,
    point = draft.at ?? at
  const timed = liveNotes(v)
    .filter((n) => n.scope !== 'all')
    .sort(byTime)
  function remember(next: Draft) {
    write(next)
    warn('')
    try {
      if (next.text || next.time || next.category) sessionStorage.setItem(key, JSON.stringify(next))
      else sessionStorage.removeItem(key)
    } catch {}
  }
  useMediaSource(v, load, fail, temporary)
  function pause() {
    const el = video.current
    if (!el) return at
    el.pause()
    time(el.currentTime)
    return el.currentTime
  }
  function toggle() {
    const el = video.current
    if (!ready || !el) return
    if (el.paused) void el.play().catch(() => warn('暂时无法播放，请检查文件是否可用。'))
    else pause()
  }
  function jump(s: number, note?: string) {
    const el = video.current
    if (!ready || !el) {
      start.current = s
      pick(note || '')
      toast('请在云盘定位到 ' + timecode(s))
      return
    }
    pause()
    if (note && s > len) {
      warn('意见超出当前视频时长，请核对版本。')
      return
    }
    const next = Math.max(0, Math.min(len, s))
    seek(el, next * 1000)
    time(next)
    pick(note || '')
    if (note) {
      const node = document.querySelector<HTMLElement>('[data-comment="' + CSS.escape(note) + '"]')
      node?.scrollIntoView({ block: 'nearest' })
      stage.current?.scrollIntoView({ block: 'nearest' })
    }
  }
  function pinTime() {
    if (!ready) return
    const pos = pause()
    if (!draft.general && draft.at === null) remember({ ...draft, at: pos })
  }
  function lock(value: string) {
    const pos = ready ? pause() : null
    remember({ ...draft, text: value, at: value && !draft.general ? (draft.at ?? pos) : null })
  }
  function setPoint() {
    const pos = pause()
    remember({ ...draft, at: draft.text ? pos : null, general: false })
    area.current?.focus()
  }
  async function save(n: Comment, decision?: Clip['decision']) {
    n = { ...n, rev: v.rev, cardId: c.id, clipId: v.id, authorId: me.id, created: new Date().toISOString() }
    if (pending.current) return false
    waiting(true)
    const ok = await update(
      (x) => {
        const cur = latest(x)
        if (!cur || cur.id !== v.id || !canComment(x, me, cur)) throw Error('卡片已更新')
        cur.notes.push(n)
        log(x, me, v.kind + ' V' + v.rev + ' · ' + marker(n) + ' · 新增意见', 'comment.added', { note: n.id })
        if (decision) apply(cur, x, decision)
      },
      decision ? notice(decision) : '评论已保存 · ' + marker(n),
    )
    waiting(false)
    if (!ok && snap) p.onBusy?.(true)
    if (ok) {
      if (decision && decision !== '已看') p.onDecision?.(decision)
      remember(blank)
      capture(false)
      pick(n.id)
      if (!decision)
        requestAnimationFrame(() => {
          const node = document.querySelector<HTMLElement>('[data-comment="' + n.id + '"]'),
            list = node?.parentElement
          if (!node || !list) return
          const box = node.getBoundingClientRect(),
            bounds = list.getBoundingClientRect()
          if (desk && innerWidth > 920) node.scrollIntoView({ block: 'nearest' })
          else if (box.top < bounds.top || box.bottom > bounds.bottom) list.scrollTop += box.top - bounds.top
        })
    }
    return ok
  }
  function notice(decision: NonNullable<Clip['decision']>) {
    return decision === '通过'
      ? '精剪已通过，交给 ' + routeNames(db, c, publish) + ' 发布'
      : decision === '已看'
        ? '初剪已看，可继续精剪'
        : '已交回 ' + name(db, editor(c)) + ' 修改精剪'
  }
  function apply(clip: Clip, x: Card, decision: NonNullable<Clip['decision']>) {
    if (!canDecide(x, me, clip) || (!verified && decision !== '需修改')) throw Error('请核对审片版本和权限')
    if (
      decision === '通过' &&
      (!publish.length || publish.some((id) => !db.accounts.some((a) => a.active && a.id === id)))
    )
      throw Error('请核对发布目标')
    if (decision === '需修改') clip.returnKind = kind
    if (decision === '通过') {
      x.adReady = ad
      x.complianceChecked = privacy
    }
    clip.reviewedAt = now()
    clip.decision = decision
    clip.reviewedBy = me.id
    clip.reason = ''
    if (decision === '通过') {
      x.targets = publish
      grantMaster(x, { publicAllowed: true, adAllowed, shareAllowed, allowRemix })
      ensureTasks(db, x)
    }
    log(
      x,
      me,
      v.kind +
        ' V' +
        v.rev +
        ' ' +
        decision +
        (decision === '通过' ? '，交给 ' + routeNames(db, c, publish) + ' 发布' : ''),
    )
  }
  async function submit(decision?: Clip['decision']) {
    if (!review || pending.current || (decision && !decide)) return
    const pos = pause(),
      text = draft.text.trim()
    if (decision && decision !== '需修改' && !verified)
      return warn(externalLink ? '请先在云盘查看本版并确认' : '请先加载同版视频')
    if (decision === '需修改' && !text && !liveNotes(v).length)
      return warn('请写明需要改哪里，或先留下截帧批注')
    if (
      decision === '通过' &&
      (!publish.length || publish.some((id) => !db.accounts.some((a) => a.id === id && a.active)))
    )
      return warn('请勾选至少一个启用的发布账号')
    if (decision === '通过' && !routeValid(db, c, publish))
      return warn(routeNames(db, c, publish) + ' 没有发布权限，请管理员在「调整本卡分工」指定本片发布人')
    if (!text && !decision) return warn('请写一条具体意见')
    if (text) {
      if (!ready && draft.time && !/^\d{1,3}:[0-5]\d(?:\.\d{1,3})?$/.test(draft.time.trim()))
        return warn('时间码请用分:秒，例如 01:25')
      const [min, sec] = draft.time.split(':').map(Number)
      const general = ready ? draft.general : !draft.time.trim() && draft.at === null
      const at = general ? 0 : ready ? (draft.at ?? pos) : draft.time.trim() ? min * 60 + sec : draft.at!
      if (ready && at > len) return warn('这条意见的位置超出本机视频长度，请核对版本。')
      await save(
        {
          category: draft.category,
          id: uid(),
          who: me.name,
          time: stamp(),
          text,
          at,
          rev: v.rev,
          scope: general ? 'all' : 'time',
          done: false,
        },
        decision,
      )
      return
    }
    if (!decision) return
    waiting(true)
    const ok = await update((x) => {
      const cur = latest(x)
      if (!cur || cur.id !== v.id || cur.decision || x.judge !== me.id) throw Error('卡片已更新')
      apply(cur, x, decision)
    }, notice(decision))
    waiting(false)
    if (ok) {
      remember(blank)
      if (decision !== '已看') p.onDecision?.(decision)
    }
  }
  async function shot() {
    if (!ready || !video.current) return
    pause()
    if (document.fullscreenElement === stage.current && document.fullscreenElement)
      await document.exitFullscreen().catch(() => {})
    if (!video.current) return
    if (draft.text && draft.at !== null && Math.abs(video.current.currentTime - draft.at) > 0.001)
      jump(draft.at)
    capture(true)
  }
  function keyboard(e: React.KeyboardEvent) {
    if (
      e.target instanceof HTMLButtonElement ||
      e.target instanceof HTMLInputElement ||
      e.target instanceof HTMLSelectElement ||
      e.target instanceof HTMLTextAreaElement
    )
      return
    if (e.key === ' ') {
      e.preventDefault()
      toggle()
    }
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault()
      jump(at + (e.key === 'ArrowRight' ? 5 : -5))
    }
  }
  const backTo = () => focus({ clip: latest(c)!.id })
  const backdrop = still || cover(c.thumb) || frameThumb(c.thumb)
  const strip =
    /^media\/[123]\.mp4$/.test(v.source) && !temporary
      ? cover('media/film' + v.source.slice(6, 7) + '.jpg')
      : ''
  // Each bundled strip has 30 cells with trailing empty frames.
  const stripCells: Record<string, number> = { 'media/1.mp4': 22, 'media/2.mp4': 27, 'media/3.mp4': 26 }
  const total = liveNotes(v).length + Number(!!v.reason)
  return (
    <div className={'rv-grid' + (!playingHere ? ' external' : '')+(desk&&review?' lab-review':'')}>
      <div className="rv-screen">
        {desk?.head}
        {playingHere && (
          <div
            className="watch"
            ref={stage}
            tabIndex={0}
            onKeyDown={keyboard}
            aria-label="视频预览，空格暂停，左右方向键前后五秒"
          >
            <div className="rv-picture">
              {backdrop && <img className="rv-ambient" alt="" src={backdrop} />}
              <MediaPlayer
                mode="review"
                key={'video:' + v.id}
                videoProps={{
                  ref: video,
                  playsInline: true,
                  preload: 'auto',
                  src: source,
                  onClick: toggle,
                  onLoadedMetadata: (e) => {
                    const el = e.currentTarget
                    el.playbackRate = rate
                    duration(el.duration || 0)
                    if (start.current > 0) el.currentTime = Math.min(start.current, el.duration)
                  },
                  onLoadedData: (e) => {
                    setReady(true)
                    // Only a small, transient local still is needed for the surrounding blur.
                    const video = e.currentTarget
                    if (!video.videoWidth) return
                    const frame = document.createElement('canvas')
                    frame.width = 96
                    frame.height = Math.min(256, Math.round((96 * video.videoHeight) / video.videoWidth))
                    frame.getContext('2d')?.drawImage(video, 0, 0, frame.width, frame.height)
                    setStill(frame.toDataURL('image/jpeg', 0.65))
                  },
                  onTimeUpdate: (e) => time(e.currentTarget.currentTime),
                  onPlay: () => {
                    play(true)
                    pick('')
                  },
                  onPause: (e) => {
                    play(false)
                    time(e.currentTarget.currentTime)
                  },
                  onSeeked: (e) => time(e.currentTarget.currentTime),
                  onError: () => {
                    fail(true)
                    setReady(false)
                    play(false)
                  },
                }}
              />
              {!playing && ready && at === 0 && !active && (
                <button className="rv-play" aria-label="从当前画面播放" onClick={toggle}>
                  <IconPlayerPlayFilled size={22} />
                </button>
              )}
              {review && (
                <button className="btn" disabled={!ready} onClick={shot}>
                  <IconCamera size={16} />
                  截帧批注
                </button>
              )}
            </div>
            <div className="rv-player">
              <div className={'rv-seek' + (strip && desk ? ' strip' : '')}>
                {strip && desk && (
                  <span
                    className="strip-frames"
                    style={{ '--strip-width': 3000 / stripCells[v.source] + '%' } as React.CSSProperties}
                  >
                    <img src={strip} alt="" />
                  </span>
                )}
                <Timeline at={at} len={len} jump={jump} />
                {len > 0 &&
                  timed.map((n) => (
                    <button
                      key={'marker:' + n.id}
                      aria-label={'跳转至 ' + timecode(n.at) + ' ' + n.text}
                      title={timecode(n.at) + ' · ' + n.text}
                      className={(active === n.id ? 'selected ' : '') + (n.done ? 'resolved' : '')}
                      style={{ left: Math.min(100, (100 * n.at) / len) + '%' }}
                      onClick={() => jump(n.at, n.id)}
                    />
                  ))}
              </div>
              <div className="rv-controls">
                <button aria-label={playing ? '暂停' : '播放'} onClick={toggle}>
                  {playing ? <IconPlayerPauseFilled size={18} /> : <IconPlayerPlayFilled size={18} />}
                </button>
                <button aria-label="后退五秒" onClick={() => jump(at - 5)}>
                  <IconRewindBackward5 size={19} />
                </button>
                <button aria-label="前进五秒" onClick={() => jump(at + 5)}>
                  <IconRewindForward5 size={19} />
                </button>
                <span>
                  {timecode(at)} <i>/ {clock(len)}</i>
                </span>
                <select
                  aria-label="播放速度"
                  value={rate}
                  onChange={(e) => {
                    speed(+e.target.value)
                    try {
                      localStorage.setItem('xsj-studio-rate/' + me.id, e.target.value)
                    } catch {}
                    if (video.current) video.current.playbackRate = Number(e.target.value)
                  }}
                >
                  {[0.75, 1, 1.25, 1.5, 2].map((x) => (
                    <option value={x} key={'rate:' + x}>
                      {x}×
                    </option>
                  ))}
                </select>
                <button
                  aria-label={mute ? '取消静音' : '静音'}
                  onClick={() => {
                    silence(!mute)
                    if (video.current) video.current.muted = !mute
                  }}
                >
                  {mute ? <IconVolumeOff size={17} /> : <IconVolume size={17} />}
                </button>
                <button
                  aria-label="切换全屏"
                  onClick={() => {
                    if (document.fullscreenElement) void document.exitFullscreen()
                    else if (stage.current?.requestFullscreen)
                      void stage.current.requestFullscreen().catch(() => toast('此浏览器不支持全屏'))
                    else toast('此浏览器不支持全屏')
                  }}
                >
                  <IconMaximize size={16} />
                </button>
              </div>
            </div>
          </div>
        )}
        {bad && <div role="alert">本机预览不可用，请更换文件或打开云盘核对本版。</div>}
        {!playingHere && (
          <div className="rv-attach">
            {desk && (
              <>
                <IconCloud size={40} />
                <b>
                  {v.kind} V{v.rev} · 云盘审片
                </b>
                {externalLink && !demoCloudUrl(v.link) && (
                  <a href={externalLink} target="_blank" rel="noopener noreferrer">
                    打开云盘核对本版 <IconArrowUpRight size={16} />
                  </a>
                )}
              </>
            )}
            <label className="link3">
              选择同版视频在本机定位
              <input
                hidden
                type="file"
                accept="video/*"
                aria-label="本机同版视频"
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  if (!file) return
                  const code = draft.time.trim()
                  if (code && !/^\d{1,3}:[0-5]\d(?:\.\d{1,3})?$/.test(code)) return warn('请先核对时间码')
                  const [m, s] = code.split(':').map(Number)
                  start.current = code ? m * 60 + s : (draft.at ?? start.current)
                  if (draft.text)
                    remember({
                      ...draft,
                      at: code ? start.current : draft.at,
                      general: !code && draft.at === null,
                    })
                  selectFile(file)
                }}
              />
            </label>
            <small>请核对版本。仅本次临时播放，不上传文件。</small>
          </div>
        )}
        {temporary && playingHere && <small>本机对照 · {temporary.name}，关闭后释放</small>}
        {desk ? (
          <div className="desk-foot">
            <div className="desk-cloud">
              {externalLink ? (
                <>
                  <IconCloud size={17} />
                  {demoCloudUrl(v.link) ? (
                    <small>演示云盘</small>
                  ) : (
                    <a href={externalLink} target="_blank" rel="noopener noreferrer">
                      打开云盘
                    </a>
                  )}
                  <Copy text={externalLink} toast={toast} />
                </>
              ) : (
                <small>本机视频</small>
              )}
            </div>
            {desk.foot}
          </div>
        ) : (
          <>
            <div className="rv-meta">
              <small>
                {name(db, v.by)} 提交　{v.when}　{v.file}
              </small>
              <b>
                {v.withdrawnAt
                  ? '已撤回'
                  : v.supersededBy
                    ? '已由新版替换'
                    : v.decision || (!isLatest ? '历史版' : '待审阅')}
              </b>
            </div>
            {v.link &&
              (playingHere ? (
                <details className="rv-drive">
                  <summary>云盘文件</summary>
                  <Drive label={v.kind + ' V' + v.rev} url={v.link} toast={toast} />
                </details>
              ) : (
                <Drive label={v.kind + ' V' + v.rev} url={v.link} toast={toast} />
              ))}
          </>
        )}
      </div>
      <div className="rv-panel">
        {desk && (
          <div className="desk-tabs">
            <button aria-pressed={!records} onClick={() => showRecords(false)}>
              <IconMessageCircle size={17} />
              批注 ({total})
            </button>
            <button
              aria-pressed={records}
              onClick={() => {
                pause()
                showRecords(true)
              }}
            >
              <IconFileText size={16} />
              稿件与记录
            </button>
          </div>
        )}
        {desk && records ? (
          <div className="desk-records stack">{desk.records}</div>
        ) : (
          <>
            <div className="rv-discussion">
              {desk && isLatest && c.clips.length > 1 && <Compare p={p} v={c.clips.at(-2)!} focus={focus} />}
              {!isLatest && (
                <div className="rv-info">
                  历史版仅供对照。
                  <button className="link3" onClick={backTo}>
                    回到最新版
                  </button>
                </div>
              )}
              {v.returnKind && <small>退回类型 · {v.returnKind}</small>}
              {rough && review && <div className="rv-info">初剪先看方向，剪辑可同步进行。</div>}
              {!desk && (
                <div className="rv-section">
                  <b>本版意见 · {total}</b>
                </div>
              )}
              {!total && (
                <div className="rv-empty">
                  <IconMessageCircle size={24} />
                  <small>
                    {review
                      ? playingHere
                        ? '暂停视频即可在当前时间点留意见'
                        : '核对云盘视频后，在下方留意见'
                      : '这版没有留下意见'}
                  </small>
                </div>
              )}
              <ReviewList p={p} v={v} active={active} jump={(n) => jump(n.at, n.id)} />
              {isLatest && desk?.delivery}
            </div>
            {review && (
              <div className="rv-compose">
                {desk&&<div className="lab-quick">
                  <button className="lab-quick-btn" type="button" aria-expanded={rapid} disabled={busy||snap} onClick={()=>{pause();quick(!rapid)}}><IconMessageCircle size={15}/>快捷批注</button>
                  <span>{draft.text&&!draft.category?'建议分类 · '+inferTag(draft.text):'选一句后可继续编辑'}</span>
                  {rapid&&<div className="lab-presets">
                   {([['画面','换成画面特写'],['字幕','核对字幕和错字'],['节奏','这段节奏再快一点'],['声音','背景音乐调低'],['内容','把案例放到开头'],['节奏','这里停半秒']] as const).map(([k,s])=>
                    <button key={s} onClick={()=>quickNote(k,s)}>{s}</button>)}
                  </div>}
                </div>}
                {!playingHere ? (
                  <div className="rv-cloud">
                    {externalLink && (
                      <label className="check">
                        <input type="checkbox" checked={checked} onChange={() => seen(!checked)} />
                        我已打开云盘核对本版视频
                      </label>
                    )}
                    <input
                      placeholder="外部时间码（选填，如 01:25）"
                      aria-label="时间码"
                      value={draft.time || (draft.at !== null ? timecode(draft.at) : '')}
                      onChange={(e) => remember({ ...draft, time: e.target.value, at: null })}
                    />
                    <small>云盘外看不能读取播放位置。留空会记为整片意见。</small>
                  </div>
                ) : (
                  <div className="rv-label">
                    <button
                      title="切换时间点或整片"
                      className={'rv-pin ' + (draft.general ? 'general' : '')}
                      disabled={!ready}
                      onClick={() =>
                        remember({
                          ...draft,
                          general: !draft.general,
                          at: draft.general && draft.text ? pause() : null,
                        })
                      }
                    >
                      <IconLock size={13} />
                      {draft.general ? '整片' : timecode(point)}
                    </button>
                    {draft.at !== null && Math.abs(at - point) > 0.08 ? (
                      <button className="link3" onClick={setPoint}>
                        改用当前时间
                      </button>
                    ) : null}
                  </div>
                )}
                <div className="rv-categories" role="group" aria-label="意见分类">
                  {['画面', '字幕', '节奏', '声音','内容'].map((cat) => (
                    <button
                      key={'category:' + cat}
                      type="button"
                      aria-pressed={draft.category === cat}
                      onClick={() => remember({ ...draft, category: draft.category === cat ? '' : cat })}
                    >
                      {cat}
                    </button>
                  ))}
                </div>
                <div className="rv-write">
                  <textarea
                    ref={area}
                    aria-label="审片意见"
                    placeholder={rough ? '写下初剪建议…' : '写下意见，Enter 发送…'}
                    rows={2}
                    value={draft.text}
                    onFocus={pinTime}
                    onClick={pinTime}
                    onChange={(e) => lock(e.target.value)}
                    onKeyDown={(e) => {
                      if (
                        e.key === 'Enter' &&
                        !e.shiftKey &&
                        !e.nativeEvent.isComposing &&
                        e.keyCode !== 229
                      ) {
                        e.preventDefault()
                        submit()
                      }
                    }}
                  />
                  <button
                    className="btn primary"
                    disabled={busy || !draft.text.trim()}
                    onClick={() => submit()}
                  >
                    <IconSend size={15} />
                    发送
                  </button>
                </div>
              </div>
            )}
          </>
        )}
        {!records && (
          <>
            {review && !rough && (
              <details className="rv-accounts">
                <summary>
                  发布账号 · 通过后由 {routeNames(db, c, publish)} 发布至　
                  {[...new Set(db.accounts.filter((a) => publish.includes(a.id)).map((a) => a.channel))].join(
                    '、',
                  ) || '请选择账号'}
                </summary>
                {db.accounts.filter((a) => a.active && matchesIP(a, c)).map(option)}
                {db.accounts.some((a) => a.active && !matchesIP(a, c)) && (
                  <details>
                    <summary>其他出镜人账号</summary>
                    <small>请核对账号归属，确认可以跨出镜人发布。</small>
                    {db.accounts.filter((a) => a.active && !matchesIP(a, c)).map(option)}
                  </details>
                )}
                <small>通过后允许在所选账号公开。推荐标签不授予其他用途。</small>
                <div className="review-flags">
                  <label className="check">
                    <input type="checkbox" checked={ad} onChange={() => recommend(!ad)} />
                    推荐投流
                  </label>
                  <label className="check">
                    <input type="checkbox" checked={privacy} onChange={() => verify(!privacy)} />
                    隐私与字幕已核对
                  </label>
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={adAllowed}
                      onChange={(e) => authorize(e.target.checked)}
                    />
                    允许投放
                  </label>
                  <label className="check">
                    <input type="checkbox" checked={shareAllowed} onChange={(e) => share(e.target.checked)} />
                    允许外发
                  </label>
                  <label className="check">
                    <input type="checkbox" checked={allowRemix} onChange={(e) => remix(e.target.checked)} />
                    允许二创
                  </label>
                </div>
              </details>
            )}
            {error && <div role="alert">{error}</div>}
            {decide && !rough && (
              <>
                <div className="review-flags">
                  <small>退回原因</small>
                  {(['剪辑调整', '方向调整'] as const).map((t) => (
                    <button
                      aria-pressed={kind === t}
                      key={'cause:' + t}
                      onClick={() => tag(kind === t ? undefined : t)}
                    >
                      {t}
                    </button>
                  ))}
                </div>
              </>
            )}
            {decide && (
              <div className="actionbar sticky-actions">
                {desk&&<button className="lab-mobile-comment" aria-label="定位批注输入框" disabled={busy||snap} onClick={()=>{pause();area.current?.focus();area.current?.scrollIntoView({block:'center'})}}><IconMessageCircle size={19}/></button>}
                {rough ? (
                  <button className="btn primary" disabled={busy || snap} onClick={() => submit('已看')}>
                    初剪已看{draft.text.trim() ? '，附上建议' : ''}
                  </button>
                ) : (
                  <>
                    <button className="btn lab-return" disabled={busy || snap} onClick={() => submit('需修改')}>
                      退回改剪
                    </button>
                    <button className="btn primary" disabled={busy || snap} onClick={() => submit('通过')}>
                      <IconCheck size={15} />
                      精剪通过，交发布
                    </button>
                  </>
                )}
              </div>
            )}
          </>
        )}
      </div>
      {snap && review && video.current && (
        <FrameEditor
          video={video.current}
          v={{ rev: v.rev, source: v.source, title: c.title, seconds: video.current.duration }}
          who={me.name}
          initial={draft.text}
          close={() => capture(false)}
          save={(n) => save({ ...n, scope: 'time' })}
        />
      )}
    </div>
  )
}

function Resolution({ p, v, n }: { p: DetailProps; v: Clip; n: Comment }) {
  const { c, me, db, update } = p
  const key = ['xsj-comment', me.id, c.id, v.id, n.id, 'reply'].join('/')
  const [reply, set] = useState(() => saved(key) || n.reply || '')
  async function commit(done: boolean) {
    if (
      await update((x) => {
        const t = latest(x)!,
          note = t.notes.find((i) => i.id === n.id)
        if (!note || t.id !== v.id || !canResolveComment(x, me, t, note)) throw Error('该意见已冻结')
        if (note.done !== done) {
          note.done = done
          note.doneBy = done ? me.id : undefined
          note.doneAt = done ? now() : undefined
        }
        note.reply = reply.trim()
        log(
          x,
          me,
          'V' +
            v.rev +
            ' · ' +
            marker(note) +
            (done ? ' 已处理' : ' 未完成') +
            (note.reply ? ' · 已回复' : ''),
          'comment.resolved',
          { note: n.id, done, reply: note.reply },
        )
      }, '已更新处理记录')
    )
      cache(key, '')
  }
  if (canResolveComment(c, me, v, n))
    return (
      <div className="resolve">
        <label className="check">
          <input
            type="checkbox"
            aria-label={'已处理 ' + n.text}
            checked={n.done}
            disabled={p.busy}
            onChange={() => commit(!n.done)}
          />
          {n.done ? name(db, n.doneBy || '') + ' 已处理' : '已处理'}
        </label>
        <input
          aria-label={'回复 ' + n.text}
          value={reply}
          placeholder="处理说明（选填）"
          onChange={(e) => {
            set(e.target.value)
            cache(key, e.target.value)
          }}
        />
        <button className="link3" disabled={p.busy} onClick={() => commit(n.done)}>
          保存回复
        </button>
      </div>
    )
  return (
    <>
      {(n.done || n.reply) && (
        <small>
          {n.done ? name(db, n.doneBy || '') + ' 已处理' : '未处理'} {n.reply}
        </small>
      )}
      {canWithdrawComment(c, me, v, n) && (
        <button
          className="link3 withdraw"
          disabled={p.busy}
          onClick={() =>
            update((x) => {
              const t = latest(x)!,
                note = t.notes.find((i) => i.id === n.id)
              if (!note || t.id !== v.id || !canWithdrawComment(x, me, t, note))
                throw Error('意见已处理或版本已变化')
              note.withdrawnBy = me.id
              note.withdrawnAt = now()
              log(x, me, '撤回本人意见 · ' + marker(n), 'comment.withdrawn', { note: n.id })
            }, '意见已撤回')
          }
        >
          撤回意见
        </button>
      )}
    </>
  )
}
function Compare({ p, v, focus }: { p: DetailProps; v: Clip; focus: (t: Focus) => void }) {
  const notes = liveNotes(v)
  if (!notes.length && !v.reason) return null
  return (
    <details className="compare">
      <summary>
        核对上版 V{v.rev} 意见 · 已处理 {notes.filter((n) => n.done).length}/{notes.length}
      </summary>
      {notes.map((n) => (
        <div key={'compare:' + n.id} className="line">
          <button className="link3" onClick={() => focus({ clip: v.id, note: n.id })}>
            {marker(n)} · {n.text}
          </button>
          <FrameImage c={n} />
          <small>
            {n.done ? name(p.db, n.doneBy || '') + ' 已处理' : '未处理'}　{n.reply}
          </small>
        </div>
      ))}
      {v.reason && <p>{v.reason}</p>}
    </details>
  )
}
