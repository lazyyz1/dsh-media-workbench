import { MediaNav, identify, usePageState, canOperate, destination } from '../MediaNav'
import { Department } from './boss-board/Department'
import { activityPrefix } from './ads-ops/operationLog'
import { BossHome, landing, routes } from './Roles'
import { OperationsFeedback } from './ads-ops/Feedback'
import { SourceReport } from './ads-ops/SourceReport'
import { boardAccess, capable } from './permissions'
import { Catalog } from './Catalog'
import {DailyButton} from './CreativeLab'
import {receiptAd} from './creativeFacts'
import HaitunBoard from './ads-ops/HaitunBoard'
import { demo } from './core/seed'
import { productionView, recoveryExport } from './core/projection'
import { productionAccess } from './core/permissions'
import { finishedStock } from './core/publishing'
import { countComments } from './Review'
import { useEffect, useRef, useState } from 'react'
import {SharedPlan,StatePill} from './SharedPlan'
import {currentTask} from './productionSchedule'
import {CrewDesk} from '../CrewDesk'
import {IntakeStrip} from '../FlowUI'
import { NewTopic } from '../TopicStudio'
import { ns } from '../bridge'
import {
  IconChevronDown,
  IconChevronRight,
  IconCheck,
  IconPlus,
  IconSearch,
  IconFileText,
  IconScissors,
  IconCamera,
  IconUpload,
  IconPlayerPlayFilled,
  IconVideo,
  IconSend,
  IconMessageCircle,
} from '@tabler/icons-react'
import {
  crewLabel,
  name,
  owners,
  editor,
  stage,
  stages,
  latest,
  has,
  date,
  label,
  postState,
  mine,
  roughPending,
  fmt,
  unposted,
  account,
  type App,
  type DB,
  type Script,
  type Card,
  type Member,
} from './model'
import { clearMedia } from './media'
import { queueFor } from './permissions'
import CardView, { ReviewQueue } from './CardView'
import Intake, { readFiles, decode } from './Intake'
import Settings from './Settings'
import { manages } from './permissions'
import { arrange, deliverBatch } from './scheduling'
import { currentCard } from './storage'
import { Shell, Slot, firstTime } from './shared'
import { Badge } from './Publish'
import './studio.css'
import './desk.css'
import './ads-ops/ops.css'
import { initial, readDB, commit, locked, key, saved, remember, normalizeDB } from './storage'
import {
  activeCard,
  inactive,
  pendingRaw,
  overdue,
  liveNotes,
  thisWeek,
  pastSlot,
  normalizeIP,
} from './model'
import { cover, frameThumb } from './media'
import './roles.css'
const params = () => new URLSearchParams(location.hash.split('?')[1] || '')
const pageOf = () => (params().get('page') === 'finished' ? 'library' : params().get('page') || 'auto')
const icons = [IconFileText, IconCamera, IconScissors, IconVideo, IconSend]
function Ticket({ c, p }: { c: Card; p: App }) {
  const { db, me } = p,
    s = stage(c),
    v = latest(c)
  const who = owners(db, c)
    .map((id) => name(db, id))
    .join('、')
  const hint = inactive(c)
    ? c.cancelReason || c.feedback
    : pendingRaw(c)
      ? '等 ' + who + ' 补原片'
      : pastSlot(c)
        ? '原定 ' + fmt(c.slot)
        : v?.decision === '需修改'
          ? '修改精剪 · 已处理 ' + liveNotes(v).filter((x) => x.done).length + '/' + liveNotes(v).length
          : s === '待审稿'
            ? c.feedback
              ? c.feedback
              : c.body
            : s === '待拍摄'
              ? c.slot
                ? fmt(c.slot) + (c.place ? ' · ' + c.place : '')
                : '等拍摄人或负责人定时间'
              : s === '剪辑中'
                ? v?.reason ||
                  (v
                    ? liveNotes(v).length
                      ? '有 ' + liveNotes(v).length + ' 条批注，继续精剪'
                      : v.decision === '已看'
                        ? '初剪已看，继续精剪'
                        : name(db, editor(c)) + ' 继续精剪，' + name(db, c.judge) + ' 可提前看'
                    : c.acceptedAt ? '已接收原片，等待初剪' : name(db,c.worker||c.rawProvidedBy)+' 已交云盘链接，等 '+name(db,editor(c))+' 接收')
                : s === '待审片'
                  ? '精剪 V' + v?.rev + '　·　' + (v?.when.slice(-5) || '') + ' 交片 · 等' + who + '审片'
                  : s === '待发布' && unposted(c).some((id) => postState(c, id) === '审核中')
                    ? '已提交平台，等待公开'
                    : s === '待发布' && unposted(c).length < c.targets.length
                      ? who +
                        ' 还需回填 ' +
                        unposted(c)
                          .map((id) => account(db, id)?.channel)
                          .join('、')
                      : ''
  const legacyAction = pendingRaw(c)
    ? '补原片'
    : s === '待审稿'
      ? c.feedback
        ? '改稿'
        : '审稿'
      : s === '待拍摄'
        ? c.slot
          ? '交原片'
          : '定时间'
        : s === '剪辑中'
          ? v
            ? '交精剪'
            : c.acceptedAt?'交初剪':'接收原片'
          : s === '待审片'
            ? '审精剪'
            : owners(db, c).includes(me.id) && unposted(c).some((id) => postState(c, id) !== '待发布')
              ? '回填链接'
              : '去发布'
  const action = c.approved && !inactive(c) ? currentTask(c) : legacyAction
  const early = roughPending(c) && c.judge === me.id && mine(db, c, me)
  const count = countComments(c)
  const thumb = cover(c.thumb) || frameThumb(c.thumb)
  return (
    <button className="ticket" data-card={c.id} onClick={() => p.open(c.id)}>
      {v && thumb && (
        <div className="cover">
          <img className="board-ambience" aria-hidden="true" src={thumb} alt="" />
          <img className="board-image" src={thumb} alt="" />
          <span>
            <IconPlayerPlayFilled size={13} />
            {v.kind} V{v.rev}
          </span>
        </div>
      )}
      <div className="ticket-text">
        {c.goal && has(me,'交稿') && <span className="topic-kind">已引用复盘</span>}
        <div className="between">
          <small>
            {c.ip || '团队'}
            {s === '待审稿' ? ' · 第 ' + c.revision + ' 稿' : ''}
          </small>
          <StatePill c={c} text={early?'初剪可看':inactive(c)?label(c):undefined}/>
        </div>
        <h3>{c.title}</h3>
        {c.requestId && (
          <small className="request-flag">
            运营 ·{' '}
            {
              { remix: '二创', stock: '补片需求', painpoint: '痛点选题' }[
                db.media.requests.find((r) => r.id === c.requestId)?.kind || 'stock'
              ]
            }
          </small>
        )}
        {c.approved && (c.worker !== editor(c) || me.id !== editor(c)) && (
          <small className="crew-note">{crewLabel(db, c)}</small>
        )}
        {(c.urgent || c.due) && (
          <div className="row flags">
            {c.urgent && <small className="late">加急</small>}
            {c.due && (
              <small className={overdue(c) ? 'late' : ''}>
                {overdue(c) ? (pendingRaw(c) ? '素材等待逾期' : '逾期') : '交期'} {fmt(c.due)}
              </small>
            )}
          </div>
        )}
        {hint && <p>{early ? name(db, editor(c)) + ' 可同时继续精剪' : hint}</p>}
        {c.parentId && (
          <small>二创 · {db.cards.find((x) => x.id === c.parentId)?.title || '母片暂不可用'}</small>
        )}
        {count > 0 && (
          <small className="note-flag">
            <IconMessageCircle size={14} />
            {count} 条意见 · {c.clips.length} 版
          </small>
        )}
        {s === '待发布' && (
          <div className="targets">
            {[...new Set(c.targets)].map((id) => {
              const a = account(db, id),
                state = postState(c, id)
              return (
                a && (
                  <span key={'channel:' + id} className={state === '已发布' ? 'sent' : 'post-mini'}>
                    <Badge channel={a.channel} />
                    {state === '已发布' ? (
                      <IconCheck size={13} />
                    ) : state !== '待发布' ? (
                      <small>{state}</small>
                    ) : null}
                  </span>
                )
              )
            })}
          </div>
        )}
        <footer>
          <span>
            <i className="avatar">{who.slice(0, 1)}</i>
            {who}
          </span>
          <b>
            {early
              ? '看初剪'
              : mine(db, c, me)
                ? action
                : s === '待拍摄' && me.boss
                  ? c.slot
                    ? '改时间'
                    : '定时间'
                  : '查看'}
            <IconChevronRight size={14} />
          </b>
        </footer>
      </div>
    </button>
  )
}
function Board({
  p,
  add,
  filtered,
  start,
  showPlan,
}: {
  showPlan:()=>void
  start: () => void
  p: App
  add: () => void
  filtered: Card[]
}) {
  const [filter, focus] = usePageState(
      p.me.id,
      'board.filter',
      (has(p.me, '拍摄') || has(p.me, '剪辑') || has(p.me, '发布')) && !has(p.me, '管理')
        ? '我的待办'
        : '进行中',
    ),
    [q, search] = usePageState(p.me.id, 'board.q', '')
  const { me, db } = p
  const [line, setLine] = usePageState(p.me.id, 'board.line', '')
  const [ip, setIP] = usePageState(p.me.id, 'board.ip', ''),
    [crew, setCrew] = usePageState(p.me.id, 'board.crew', ''),
    [shoot, setShoot] = usePageState(p.me.id, 'board.shoot', ''),
    [cut, setCut] = usePageState(p.me.id, 'board.cut', ''),
    [mode, scope] = useState(''),
    [panel, filters] = usePageState(p.me.id, 'board.open', false),
    [load, expand] = useState(false)
  const queue = queueFor(db, me)
  const list = filtered
    .filter((c) => stage(c) !== '已发布')
    .sort(
      (a, b) =>
        Number(mine(db, b, me)) - Number(mine(db, a, me)) ||
        Number(!!countComments(b)) - Number(!!countComments(a)),
    )
  const count = list.filter((c) => mine(db, c, me)).length
  const personal = filter === '我的待办',
    ignore = filter.startsWith('未采用')
  const metrics = ['进行中', '待审片', '加急 / 逾期']
  const stats = [
    list.length,
    list.filter((c) => stage(c) === '待审片').length,
    list.filter((c) => c.urgent || overdue(c)).length,
    filtered.filter(finishedStock).length,
    filtered.filter(thisWeek).length,
  ]
  function setTab(t: string) {
    focus(t)
    go(-1)
    scope('')
    setCrew('')
    setShoot('')
    setCut('')
    setIP('')
    setLine('')
    search('')
  }
  const visible = (ignore ? db.cards.filter(inactive) : list).filter(
    (c) =>
      (!line || c.businessLine === line) &&
      (!ip || normalizeIP(c.ip) === ip) &&
      (!crew || c.worker === crew || editor(c) === crew) &&
      (!shoot || c.worker === shoot) &&
      (!cut || editor(c) === cut) &&
      (!mode ||
        (mode === '待审片' && stage(c) === '待审片') ||
        (mode === '加急 / 逾期' && (c.urgent || overdue(c)))) &&
      (!personal || mine(db, c, me)) &&
      [
        c.title,
        c.ip,
        name(db, c.author),
        name(db, c.worker),
        name(db, editor(c)),
        ...owners(db, c).map((id) => name(db, id)),
      ]
        .join(' ')
        .includes(q.trim()),
  )
  const [choice, go] = useState(-1)
  const preferred = stages.findIndex((s) => visible.some((v) => stage(v) === s && mine(db, v, me)))
  const shown = stages
    .slice(0, 5)
    .map((s, i) => ({ s, i }))
    .filter(({ s }) => !personal || visible.some((c) => stage(c) === s))
  const index = shown.some((x) => x.i === choice)
    ? choice
    : Math.max(0, preferred >= 0 ? preferred : stages.findIndex((s) => visible.some((v) => stage(v) === s)))
  return (
    <main className={'board' + (personal ? ' personal-board' : '')}>
      <div className="top between">
        <div>
          <h1>{manages(me) ? '制作管理' : '我的任务'}</h1>
          <p>
            今天 {new Date().toLocaleDateString('zh-CN', { month: 'long', day: 'numeric', weekday: 'long' })}
            　·　{count ? '待我处理 ' + count + ' 项' : '暂时没有待办'}
          </p>
        </div>
        <div className="row">
          <OperationsFeedback p={p} />
          {manages(me)&&<DailyButton p={p}/>}
          <button className="btn" onClick={showPlan}>查看团队排期 <IconChevronRight size={15}/></button>
          <NewTopic p={p} />
          {queue.length >= 2 && (
            <button className="btn" onClick={start}>
              连续审片（{queue.length} 条）
            </button>
          )}

        </div>
      </div>
      {has(me,'交稿')&&!ignore && <IntakeStrip add={add} open={p.open} items={visible}/>}
      {me.boss && (
        <div className="stats">
          {metrics.map((t, i) => (
            <button
              key={'metric:' + t}
              className={mode === t ? 'selected' : ''}
              onClick={() => {
                setTab('进行中')
                if (t === '成片库存' || t === '本周已发') p.archive('', t === '成片库存')
                else if (i) scope(t)
              }}
            >
              {t} <b>{stats[i]}</b>
            </button>
          ))}
          {me.boss && (
            <button className="link3" onClick={() => expand(!load)}>
              查看分工 <IconChevronDown size={14} />
            </button>
          )}
        </div>
      )}
      {me.boss && load && (
        <div className="row workload">
          {db.members
            .filter((m) => has(m, '拍摄') || has(m, '剪辑'))
            .map((m) => (
              <button
                key={'workload:' + m.id}
                onClick={() => {
                  setTab('进行中')
                  setCrew(m.id)
                }}
              >
                <b>{m.name}</b>
                {has(m,'拍摄')&&<span>待拍 {list.filter(c=>c.worker===m.id&&stage(c)==='待拍摄').length}</span>}
                {has(m,'剪辑')&&<span>待剪 {list.filter(c=>editor(c)===m.id&&stage(c)==='剪辑中'&&!pendingRaw(c)).length}</span>}
              </button>
            ))}
        </div>
      )}
      <div className="filters between">
        <div className="row switch">
          {(manages(me) ? ['进行中', '我的待办', '未采用与取消'] : ['我的待办', '进行中']).map((t) => (
            <button key={'tab:' + t} className={filter === t ? 'chosen' : ''} onClick={() => setTab(t)}>
              {t} {t === '我的待办' ? count : t === '进行中' ? list.length : ''}
            </button>
          ))}
        </div>
        <button aria-expanded={panel} className="btn filter-toggle" onClick={() => filters(!panel)}>
          {panel ? '收起筛选' : '搜索与筛选'}
          {ip || crew || shoot || cut || q || line ? ' ·' : ''}
        </button>
        <div className={'row filters-panel ' + (panel ? 'show' : '')}>
          <select
            aria-label="筛选业务线"
            value={line}
            onChange={(e) => {
              setLine(e.target.value)
              go(-1)
            }}
          >
            <option value="">全部业务线</option>
            <option value="B">B 教培</option>
            <option value="C">C 天工</option>
            <option value="unknown">待确认</option>
          </select>
          <select
            aria-label="筛选出镜人"
            value={ip}
            onChange={(e) => {
              setIP(e.target.value)
              go(-1)
            }}
          >
            <option value="">全部出镜人</option>
            {Array.from(new Map(db.cards.filter((c) => c.ip).map((c) => [normalizeIP(c.ip), c.ip]))).map(
              ([id, n]) => (
                <option key={'ip:' + id} value={id}>
                  {n}
                </option>
              ),
            )}
          </select>
          {crew && (
            <button className="link3" onClick={() => setCrew('')}>
              {name(db, crew)} ×
            </button>
          )}
          {(['拍摄', '剪辑'] as const).map((role) => (
            <select
              key={'filter:' + role}
              aria-label={'筛选' + role + '人'}
              value={role === '拍摄' ? shoot : cut}
              onChange={(e) => {
                setCrew('')
                ;(role === '拍摄' ? setShoot : setCut)(e.target.value)
                go(-1)
              }}
            >
              <option value="">全部{role}</option>
              {db.members
                .filter((m) => has(m, role))
                .map((m) => (
                  <option key={'crew:' + m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
            </select>
          ))}
          <label className="search">
            <IconSearch size={16} />
            <input
              type="search"
              placeholder="搜标题、出镜人或负责人"
              value={q}
              onChange={(e) => {
                search(e.target.value)
                go(-1)
              }}
            />
          </label>
        </div>
      </div>
      {ignore ? (
        <div className="archive">
          {visible.map((c) => (
            <Ticket key={'inactive:' + c.id} c={c} p={p} />
          ))}
          {!visible.length && <div className="empty">没有未采用的稿件</div>}
        </div>
      ) : (
        <>
          <div className="mobile-stages">
            {shown.map(({ s, i }) => (
              <button key={'mobile:' + s} className={index === i ? 'active' : ''} onClick={() => go(i)}>
                {s} {visible.filter((c) => stage(c) === s).length}
              </button>
            ))}
          </div>
          {!shown.length && (
            <div className="r-block r-no-work">
              <h3>{q || ip || crew || cut || line || shoot ? '没有符合条件的任务' : '手上的任务都已处理'}</h3>
              <button className="r-link" onClick={() => setTab('进行中')}>
                查看全部进行中
              </button>
            </div>
          )}
          <div className="lanes">
            {shown.map(({ s, i }) => {
              const set = visible.filter((c) => stage(c) === s),
                I = icons[i]
              return (
                <section className={'lane lane' + i + (i === index ? ' active' : '')} key={'lane:' + s}>
                  <div className="lane-top">
                    <I size={18} />
                    <b>{s}</b>
                    <small>{set.length}</small>
                  </div>
                  {set.map((c) => (
                    <Ticket c={c} key={'ticket:' + c.id} p={p} />
                  ))}
                  {!set.length && <div className="empty">暂无{s}任务</div>}

                </section>
              )
            })}
          </div>
        </>
      )}
    </main>
  )
}
function Calendar({ p,focus }: { p: App;focus:string }) {
  const [selected, pick] = useState<Card[]>([]),
    [batch, open] = useState<Card[]>([]),
    [time, book] = useState(firstTime),
    [place, locate] = useState(''),
    [raw, link] = useState(''),
    [delivery, deliver] = useState(false),
    [error, warn] = useState('')
  const ids = selected.map((x) => x.id)
  function toggle(c: Card) {
    pick(ids.includes(c.id) ? selected.filter((x) => x.id !== c.id) : [...selected, c])
  }
  function start(rows: Card[], raw: boolean) {
    open(rows)
    pick(rows)
    deliver(raw)
    warn('')
    link('')
  }
  function cancel() {
    open([])
    pick([])
    warn('')
  }
  const [saving, setSaving] = useState(false)
  async function submit() {
    if (saving) return
    setSaving(true)
    try {
      if (
        await p.save(
          (d) => {
            const rows = selected.map((x) => currentCard(d, x))
            if (delivery) deliverBatch(rows, p.me, raw)
            else arrange(d, rows, p.me, time, place)
          },
          delivery ? '原片已交，分别转入剪辑' : '同场排期已保存',
        )
      )
        cancel()
      else warn('本次整批未保存，请核对提示或重新选择。')
    } finally {
      setSaving(false)
    }
  }
  return (
    <>
      <SharedPlan p={p} focus={focus} batch={(pool,raw)=>{start(pool,raw);if(!raw)pick([])}}/>
      {batch.length > 0 && (
        <Shell title={delivery ? '同场交原片' : '同场连拍'} close={cancel}>
          <div className="stack slim">
            {batch.map((c) => (
              <label className="check" key={'batch:' + c.id}>
                <input type="checkbox" checked={ids.includes(c.id)} onChange={() => toggle(c)} />
                {c.title} · {c.ip || '出镜人待定'} · {name(p.db, c.worker)} 拍 / {name(p.db, editor(c))} 剪
              </label>
            ))}
            {delivery ? (
              <label>
                本场云盘目录链接
                <input value={raw} onChange={(e) => link(e.target.value)} />
              </label>
            ) : (
              <Slot time={time} place={place} onTime={book} onPlace={locate} />
            )}
            {error && <small role="alert">{error}</small>}
            <button
              className="btn primary"
              disabled={saving || selected.length < (delivery ? 1 : 2)}
              onClick={submit}
            >
              {delivery ? '确认交付' : '一起拍摄'} {selected.length} 条
            </button>
          </div>
        </Shell>
      )}
    </>
  )
}
export function AppRoot() {
  const [snapshot, store] = useState(initial)
  if (!snapshot) return <Recovery reload={store} />
  return <Studio db={snapshot} store={store} />
}
function Recovery({ reload }: { reload: (d: DB) => void }) {
  const [error, warn] = useState('')
  function download() {
    try {
      const a = document.createElement('a')
      a.href = URL.createObjectURL(new Blob([recoveryExport(localStorage.getItem(key) ?? '')]))
      a.download = 'xsj-production.json'
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 5000)
    } catch {
      warn('本地存储不可用')
    }
  }
  function reset() {
    if (!window.confirm('确认重新开始？原来的卡片和设置将被覆盖。')) return
    try {
      const d = normalizeDB(demo())
      localStorage.setItem(key, JSON.stringify(d))
      remember(key + '-who', '')
      reload(d)
    } catch {
      warn('无法写入本地存储')
    }
  }
  return (
    <main>
      <section className="box stack">
        <h1>本地数据暂时无法读取</h1>
        <p>暂时读不到本机资料。请检查存储空间，或从备份中恢复。</p>
        <button className="btn" onClick={download}>
          导出脱敏稿件摘要
        </button>
        <button className="plain danger" onClick={reset}>
          重置本机资料
        </button>
        {error}
      </section>
    </main>
  )
}
function Studio({ db: raw, store }: { db: DB; store: (d: DB | null) => void }) {
  const [who, login] = useState(() => {
    const demoId = params().get('demo')
    if (demoId && raw.members.some((m) => m.id === demoId && m.rights.length)) return demoId
    return saved(key + '-who') || raw.members.find((m) => m.boss)?.id || ''
  })
  const me: Member = raw.members.find((m) => m.id === who && m.rights.length) || {
    id: '',
    name: '',
    rights: [],
  }
  const db = productionView(raw, manages(me))
  if (capable(me, '运营复盘') && has(me, '交稿') && !me.boss) db.media.adFeedback = raw.media.adFeedback || []
  else if (capable(me, '投放操作') && !me.boss)
    db.media.adFeedback = raw.media.adFeedback?.filter((f) => f.by === me.id) || []
  useEffect(() => {
    try {
      if (me.id) sessionStorage.setItem(key + '-who', me.id)
      if (has(me, '交稿')) sessionStorage.setItem(ns + 'writer', me.id)
    } catch {}
  }, [me.id])
  const current = useRef(who)
  current.current = me.id
  const [libraryFilter, setLibraryFilter] = useState('全部作品')
  const [assign, assigning] = useState(false)
  const [view, tab] = useState(pageOf),
    [detail, select] = useState(params().get('card') || ''),
    [menu, drop] = useState(false),
    [intake, load] = useState<Script[]>(),
    [reset, confirm] = useState(false),
    [message, say] = useState(''),
    timer = useRef(0)
  const [items, queue] = useState<ReturnType<typeof queueFor>>([])
  const [drag, over] = useState(false)
  const [focus, setFocus] = useState(params().get('focus') || '')

  const [clock, tick] = useState(0)
  useEffect(() => {
    const timer = window.setInterval(() => tick((n) => n + 1), 30000)
    return () => clearInterval(timer)
  }, [])
  const allowed = routes(me)
  const department = view === 'boss-board' && !!me.boss && boardAccess(me)
  const basis = view === 'ops-library' ? 'library' : view === 'boss-board' ? landing(me) : view
  const page =
    allowed.some((t) => t.page === basis) ||
    (basis === 'calendar' && productionAccess(me)) ||
    (basis === 'team' && manages(me))
      ? basis
      : landing(me)
  const isBoard = page === 'home'
  useEffect(() => {
    if (page === 'ops' && canOperate(me)) location.hash = '#ads'
  }, [page, me.id])

  useEffect(() => {
    document.title = department
      ? '老板看板 · 新媒体部'
      : (allowed.find((t) => t.page === page)?.text ?? (page === 'calendar' ? '拍剪排期' : '分工设置')) +
        ' · 鑫世界新媒体'
  }, [page, me.id, department])
  function toast(s: string) {
    clearTimeout(timer.current)
    say(s)
    timer.current = window.setTimeout(() => say(''), 2900)
  }
  function navigate(page: string, id = '', replace = false, target = '') {
    if (page === 'ops' && canOperate(me)) {
      location.hash = '#ads'
      return
    }
    const qs = new URLSearchParams({ page, demo: me.id })
    if (id) qs.set('card', id)
    if (target) qs.set('focus', target)
    setFocus(target)
    try {
      if (replace) history.replaceState(null, '', '#make?' + qs)
      else history.pushState(null, '', '#make?' + qs)
    } catch {}
    if (page !== view || (['library', 'ops-library'].includes(page) && !detail && !id))
      setLibraryFilter('全部作品')
    queue([])
    assigning(false)
    select(id)
    tab(page)
    drop(false)
    load(undefined)
    confirm(false)
  }
  const save: App['save'] = async (fn, msg) => {
    try {
      const next = await locked(() => commit(raw, me, fn, () => current.current === me.id, reset))
      store(next)
      if (msg) toast(msg)
      return true
    } catch (e) {
      try {
        store(readDB())
      } catch {
        store(null)
      }
      toast(
        e instanceof Error && !(e instanceof DOMException)
          ? e.message
          : '本地空间不足或存储不可用，本次操作未保存',
      )
      return false
    }
  }
  const p: App = {
    recordedAd: manages(me)&&capable(me,'资金查看')?(id,r)=>receiptAd(raw,me,id,r):undefined,
    previewAs: switchTo,
    jump: (type, id) => {
      if (type === 'file') navigate('library', '', false, 'result:' + id)
      if (type === 'video') navigate('library', '', false, id)
      if (type === 'm1') navigate('sources', '', false, id)
      if (type === 'plan') navigate('ops', '', false, id)
    },
    db,
    me,
    backLabel: ['library', 'ops-library'].includes(page)
      ? '作品库'
      : page === 'calendar'
        ? '排期'
        : page === 'team'
          ? '设置'
          : '看板',
    archive: (id, stock) => {
      navigate('library', id, true)
      setLibraryFilter(id ? '全部作品' : stock ? '库存待发' : '已发布')
    },
    open: (id, change = false) => {
      navigate(page, id)
      assigning(change)
    },
    save,
    toast,
  }
  const active = db.cards.filter(activeCard),
    c = db.cards.find((x) => x.id === detail)
  useEffect(() => {
    const keydown = (e: KeyboardEvent) => {
      if (
        e.key !== 'Escape' ||
        document.querySelector('.asset-overlay, dialog[open], .overlay3, .studio-desk[aria-busy=true]')
      )
        return
      if (items.length) {
        queue([])
      } else if (menu) drop(false)
      else if (reset) confirm(false)
      else if (intake) load(undefined)
      else if (c) navigate(page, '', true)
    }
    const back = () => {
      if (!location.hash.startsWith('#make?')) return
      queue([])
      assigning(false)
      select(params().get('card') || '')
      setFocus(params().get('focus') || '')
      tab(pageOf())
      load(undefined)
      drop(false)
    }
    const sync = (e: StorageEvent) => {
      if (e.key === key || e.key === null) {
        try {
          store(readDB())
        } catch {
          store(null)
        }
      }
    }
    window.addEventListener('keydown', keydown)
    window.addEventListener('popstate', back)
    window.addEventListener('storage', sync)
    return () => {
      window.removeEventListener('keydown', keydown)
      window.removeEventListener('popstate', back)
      window.removeEventListener('storage', sync)
    }
  })
  function switchTo(m: Member, cardId = '') {
    m = raw.members.find((x) => x.id === m.id) || m
    say('')
    try {
      sessionStorage.setItem(key + '-who', m.id)
    } catch {}
    if (has(m, '交稿')) sessionStorage.setItem(ns + 'writer', m.id)
    identify(m)
    if (!productionAccess(m) && canOperate(m)) {
      location.hash = destination(m, 'ops')
      return
    }
    login(m.id)
    navigate(cardId ? 'board' : page==='calendar' && productionAccess(m)?'calendar':landing(m), cardId, true)
    const nextQs = new URLSearchParams(location.hash.split('?')[1] || '')
    nextQs.set('demo', m.id)
    history.replaceState(null, '', '#make?' + nextQs)
  }
  useEffect(() => {
    const paste = (e: ClipboardEvent) => {
      if (
        document.querySelector('.idea-window[open],.lab-day') ||
        items.length ||
        department ||
        !['home', 'board'].includes(page) ||
        !has(me, '交稿') ||
        c ||
        intake ||
        reset ||
        menu ||
        ['INPUT', 'TEXTAREA', 'SELECT'].includes((e.target as HTMLElement)?.tagName)
      )
        return
      const value = e.clipboardData?.getData('text/plain')
      if (!value?.trim()) return
      e.preventDefault()
      const incoming = decode(value)
      if (incoming.length) load(incoming)
    }
    window.addEventListener('paste', paste)
    return () => window.removeEventListener('paste', paste)
  })
  useEffect(() => {
    if (!me.id) navigate('board', '', true)
  }, [me.id])
  useEffect(() => {
    if (
      me.id &&
      !reset &&
      !isBoard &&
      raw.media.leads.some(
        (x) => !x.isSimulation && !x.locked48hAt && Date.parse(x.cutoff48hAt) <= Date.now(),
      )
    )
      void save(() => {})
  }, [clock, me.id, isBoard, reset])
  if (!me.id)
    return (
      <main>
        <section className="box stack">
          <h1>当前身份已失效</h1>
          <p>请重新选择演示身份</p>
          {db.members
            .filter((m) => m.rights.length)
            .map((m) => (
              <button key={'identity:' + m.id} className="btn" onClick={() => switchTo(m)}>
                {m.name}
              </button>
            ))}
        </section>
      </main>
    )
  if (department) return <Department db={raw} me={me} home={() => navigate('home')} />
  const add = () => load([])
  const review = () => queue(queueFor(db, me))
  const allowDrop = !items.length && ['board', 'home'].includes(page) && has(me, '交稿') && !detail && !intake
  return (
    <div
      className="app review-app"
      onDragOver={(e) => {
        e.preventDefault()
        if (allowDrop && e.dataTransfer.types.includes('Files')) over(true)
      }}
      onDragLeave={(e) => {
        if (!e.relatedTarget) over(false)
      }}
      onDrop={async (e) => {
        e.preventDefault()
        over(false)
        if (!allowDrop) return
        try {
          const rows = await readFiles(Array.from(e.dataTransfer.files))
          if (rows.length) load(rows)
          else toast('没有识别到稿件')
        } catch (e) {
          toast((e as Error).message)
        }
      }}
    >
      <datalist id="ips">
        {[
          ...new Set([
            '林老师',
            '山石',
            '示例课堂',
            ...db.cards.map((c) => c.ip),
            ...db.accounts.map((a) => a.ip),
          ]),
        ]
          .filter(Boolean)
          .map((ip) => (
            <option key={'ipHint:' + ip} value={ip} />
          ))}
      </datalist>
      <MediaNav
        me={me}
        db={raw}
        active={page === 'library' && !productionAccess(me) ? 'sources' : page}
        menu={menu}
        drop={drop}
        selectPage={navigate}
        identity={switchTo}
        reset={() => {
          drop(false)
          confirm(true)
        }}
      />
      {isBoard ? (
        <BossHome p={p} go={navigate} add={add} review={review} />
      ) : page === 'board' ? (
        !manages(me) && !has(me,'交稿') && (has(me,'拍摄')||has(me,'剪辑')) ?
          <CrewDesk key={me.id} p={p} cards={active} calendar={(focus:string)=>navigate('calendar','',false,focus)}/> :
          <Board key={'board:' + me.id} p={p} start={review} filtered={active} add={add} showPlan={()=>navigate('calendar')}/>
      ) : page === 'calendar' ? (
        <Calendar p={p} focus={focus} key={'calendar:' + me.id} />
      ) : page === 'team' ? (
        <Settings p={p} key={'team:' + me.id} />
      ) : page === 'library' ? (
        <Catalog
          key={'assets:' + me.id}
          p={p}
          initial={focus || (libraryFilter === '全部作品' ? '' : libraryFilter)}
          refs={manages(me) ? raw.cards.filter(c=>c.loop).map(c=>({
            cardId:c.id,example:c.loop?.example,from:c.loop?.from,
            refs:(c.loop?.refs||[]).map(x=>({key:typeof x.key==='string'?x.key:undefined,source:typeof x.source==='number'?x.source:undefined}))
          })) : []}
        />
      ) : page === 'sources' ? (
        <SourceReport key={'source:' + me.id} p={p} />
      ) : (
        <main aria-busy="true" />
      )}
      {drag && (
        <div className="drop-page">
          <IconUpload />
          松开导入稿件
        </div>
      )}
      {items.length > 0 && <ReviewQueue app={p} items={items} close={() => queue([])} />}
      {intake && has(me, '交稿') && (
        <Intake
          key={'intake:' + JSON.stringify([me.id, me.rights])}
          p={p}
          initial={intake}
          close={() => load(undefined)}
        />
      )}
      {c && (
        <CardView
          assign={assign}
          key={'card:' + JSON.stringify([c.id, me.id])}
          c={c}
          app={p}
          close={() => navigate(page, '', true)}
        />
      )}
      {me.boss && reset && (
        <Shell title="恢复示例？" close={() => confirm(false)}>
          <div className="stack">
            <p>仅重置本版在当前浏览器里的卡片、账号设置和审片文件。</p>
            <button
              className="btn primary"
              onClick={async () => {
                if (await save((d) => Object.assign(d, demo()))) {
                  clearMedia()
                  try {
                    localStorage.removeItem('xsj-work-plan-links-preview-v1')
                    Object.keys(localStorage)
                      .filter(
                        (k) =>
                          k.startsWith('xsj-review-due/') ||
                          k.startsWith(activityPrefix) ||
                          k.startsWith('xsj-ops-observation-v1/'),
                      )
                      .forEach((k) => localStorage.removeItem(k))
                  } catch {}
                  try {
                    Object.keys(sessionStorage)
                      .filter((k) => k.startsWith('xsj-role-comment/') || k.startsWith('xsj-role-post/'))
                      .forEach((k) => sessionStorage.removeItem(k))
                  } catch {}
                  switchTo(db.members.find((m) => m.boss)!)
                  confirm(false)
                }
              }}
            >
              确认恢复
            </button>
          </div>
        </Shell>
      )}
      {message && (
        <div className="toast" role="status">
          {message}
        </div>
      )}
    </div>
  )
}
