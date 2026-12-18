import {url as dossierURL} from '../单片档案/record.mjs'
import {CreativeLab,LabTabs,labModes} from './CreativeLab'
import type {RefRow} from './creativeFacts'
import {ProductionRecord} from '../CrewDesk'
import { usePageState } from '../MediaNav'
import { useEffect, useState } from 'react'
import {
  IconChevronRight,
  IconX,
  IconBrandWechat,
  IconBrandTiktok,
  IconMovie,
  IconSearch,
  IconAdjustmentsHorizontal,
  IconPlayerPlayFilled,
  IconChevronLeft,
  IconArrowUpRight,
  IconArrowRight,
  IconSend,
} from '@tabler/icons-react'
import {
  activeCard,
  master,
  publicationComplete,
  publishedAt,
  thisWeek,
  receiptsFor,
  receiptFor,
  postState,
  name,
  editor,
  account,
  has,
  type App,
  type Card,
  type Segment,
  type VideoBreakdown,
  log,
  liveNotes,
} from './model'
import { capable, manages } from './permissions'
import { currentCard } from './storage'
import { cover, frameThumb } from './media'
import { safeCloudUrl, demoCloudUrl } from './cloudUtils'
import { organicFor, retroFor, RequestForm } from './shared/Insights'
import { grantFor, activeTasks, canPublishTask } from './core/publishing'
import { emptyBreakdown } from './core/seed'
import { Trail } from './shared'
import { readableTime } from './Roles'
import Breakdown, { newSegment } from './shared/Breakdown'
import MediaPlayer, { commentPoint, stampMs, type Point } from './shared/MediaPlayer'
import { Natural } from './shared/Performance'
import { FrameImage } from './Frames'
import { useDays } from './Roles'
import { SourceOnFile } from './ads-ops/SourceReport'
import { RelatedPlans } from './PlanView'
import './shared/dossier.css'
import './catalog.css'

function postHint(c: Card, p: App) {
  const pending = c.targets.filter((id) => !receiptFor(c, id))
  if (!pending.length) return '已发布'
  if (!receiptsFor(c).length) return '待发布'
  return '待发' + [...new Set(pending.map((id) => account(p.db, id)?.channel))].filter(Boolean).join('、')
}
function ready(p: App, c: Card) {
  return activeTasks(c).some((t) => canPublishTask(p.me, c, t) && t.status !== 'blocked')
}
function videoDate(c: Card) {
  return publishedAt(c) || master(c)?.reviewedAt || master(c)?.when || ''
}
export function Catalog({p,initial,refs=[]}:{p:App;initial:string;refs?:RefRow[]}) {
  const [panel,switchMode]=useState(labModes.includes(initial)?initial:'works')
  useEffect(()=>{window.scrollTo(0,0)},[panel])
  const choosePanel=(mode:string)=>{
    switchMode(mode)
    const qs=new URLSearchParams({demo:p.me.id,page:'library'})
    if(mode!=='works')qs.set('focus',mode)
    history.replaceState(null,'','#make?'+qs)
  }
  const modes = ['全部作品', '待发布', '已发布']
  const [recentMode, rememberMode] = usePageState(p.me.id, 'catalog.mode', 0)
  const [mode, tab] = useState(
    initial === 'stock' || initial === '库存待发'
      ? 1
      : initial === 'published' || initial === '已发布' || initial === 'week'
        ? 2
        : initial
          ? 0
          : recentMode,
  )
  useEffect(() => {
    if (!initial) rememberMode(mode)
  }, [mode, initial])
  const [recentTerm, storeTerm] = usePageState(p.me.id, 'catalog.q', '')
  const [term, setTerm] = useState(initial ? '' : recentTerm),
    [more, show] = useState(initial === 'week'),
    [ip, setIP] = useState(''),
    [cut, setCut] = useState(''),
    [platform, setPL] = useState(''),
    [week, setWeek] = useState(initial === 'week')
  useEffect(() => {
    if (!initial) storeTerm(term)
  }, [term, initial])
  const incoming = initial.startsWith('result:') ? initial.slice(7) : initial
  const [opened, open] = useState(() => (p.db.cards.some((x) => x.id === incoming) ? incoming : ''))
  const [direct, enter] = useState(initial.startsWith('result:'))
  const works = p.db.cards
    .filter((c) => activeCard(c) && !!master(c))
    .sort(
      (a, b) =>
        Number(publicationComplete(a)) - Number(publicationComplete(b)) ||
        Date.parse(videoDate(b)) - Date.parse(videoDate(a)),
    )
  const list = works.filter(
    (c) =>
      (!ip || c.ip === ip) &&
      (!cut || editor(c) === cut) &&
      (!platform || c.targets.some((id) => account(p.db, id)?.channel === platform)) &&
      (!week || thisWeek(c)) &&
      [c.title, c.ip, name(p.db, editor(c)), ...receiptsFor(c).map((r) => r.name)]
        .join(' ')
        .toLowerCase()
        .includes(term.trim().toLowerCase()),
  )
  const sets = [list, list.filter((c) => !publicationComplete(c)), list.filter(publicationComplete)]
  const reset = () => {
    setIP('')
    setCut('')
    setPL('')
    setWeek(false)
    setTerm('')
  }
  const active = works.find((c) => c.id === opened)
  const filters = [ip, cut, platform, week].filter(Boolean).length
  const operator =
    !has(p.me, '剪辑') &&
    !has(p.me, '拍摄') &&
    !manages(p.me) &&
    (capable(p.me, '运营复盘') || capable(p.me, '投放操作'))
  return (
    <main className="r-catalog">
      <div className="r-page-title">
        <div>
          <h1>{operator ? '作品复盘' : '作品库'}</h1>
          <p>
            {works.length} 条成片 · {works.filter((c) => !publicationComplete(c)).length} 条尚未全部发布
          </p>
        </div>
        {capable(p.me,'资金查看')&&<button className="vx-entry" onClick={()=>location.hash=dossierURL}><IconMovie size={18}/>一视频一档 · 林老师案例 <IconArrowRight size={16}/></button>}
      </div>
      <LabTabs choose={choosePanel} mode={panel}/>
      {panel!=='works'?<CreativeLab key={panel} p={p} refs={refs} mode={panel} inspect={c=>{
        if(master(c)){enter(false);open(c.id)}else p.open(c.id)
      }}/>:<>
      <div className="catalog-bar">
        <div className="catalog-tabs">
          {modes.map((label, i) => (
            <button key={label} aria-pressed={i === mode} onClick={() => tab(i)}>
              {label}
              <span>{sets[i].length}</span>
            </button>
          ))}
        </div>
        <div className="catalog-search">
          <label className="search">
            <IconSearch size={16} />
            <input
              type="search"
              placeholder="搜索作品、出镜人或剪辑"
              value={term}
              onChange={(e) => setTerm(e.target.value)}
            />
          </label>
          <button className="btn" aria-expanded={more} onClick={() => show(!more)}>
            <IconAdjustmentsHorizontal size={16} />
            筛选{filters > 0 ? ' ' + filters : ''}
          </button>
        </div>
      </div>
      {more && (
        <div className="catalog-filters">
          <select aria-label="出镜人" value={ip} onChange={(e) => setIP(e.target.value)}>
            <option value="">全部出镜人</option>
            {[...new Set(works.map((c) => c.ip).filter(Boolean))].map((a) => (
              <option key={a}>{a}</option>
            ))}
          </select>
          <select aria-label="剪辑" value={cut} onChange={(e) => setCut(e.target.value)}>
            <option value="">全部剪辑</option>
            {[...new Set(works.map(editor))].map((a) => (
              <option key={a} value={a}>
                {name(p.db, a)}
              </option>
            ))}
          </select>
          <select aria-label="发布平台" value={platform} onChange={(e) => setPL(e.target.value)}>
            <option value="">全部平台</option>
            <option>视频号</option>
            <option>抖音</option>
          </select>
          <label className="check">
            <input type="checkbox" checked={week} onChange={(e) => setWeek(e.target.checked)} />
            本周发布
          </label>
          <button className="link3" onClick={reset}>
            清空筛选
          </button>
        </div>
      )}
      <div className="catalog-grid">
        {sets[mode].map((c) => {
          const poster = cover(c.thumb) || frameThumb(c.thumb),
            posted = publicationComplete(c)
          return (
            <article className="film-card" key={c.id}>
              <button className="film-open" aria-label={'打开作品 ' + c.title} onClick={() => open(c.id)}>
                <div className="film-cover">
                  {poster ? (
                    <>
                      <img src={poster} className="mn-film-bg" aria-hidden="true" alt="" />
                      <img src={poster} alt="" />
                    </>
                  ) : (
                    <span className="film-placeholder">
                      <IconMovie size={28} />
                      {c.title}
                    </span>
                  )}
                  <span className="film-play">
                    <IconPlayerPlayFilled size={16} />
                  </span>
                  <span className="film-version">第 {master(c)!.rev} 版</span>
                </div>
                <h3>{c.title}</h3>
                <small>
                  {[c.ip, name(p.db, editor(c)) + ' 剪辑', readableTime(videoDate(c))]
                    .filter(Boolean)
                    .join(' · ')}
                </small>
              </button>
              <div className="film-bottom">
                <span className={posted ? 'is-posted' : ''}>
                  <i />
                  {postHint(c, p)}
                </span>
                {ready(p, c) && !posted ? (
                  <button className="r-link" onClick={() => p.open(c.id)}>
                    去发布 <IconArrowRight size={14} />
                  </button>
                ) : (
                  <span className="film-platforms">
                    {[...new Set(receiptsFor(c).map((r) => r.platform))].map((n) => (
                      <span key={n} title={n} aria-label={n}>
                        {n === '视频号' ? <IconBrandWechat size={17} /> : <IconBrandTiktok size={16} />}
                        {n}
                      </span>
                    ))}
                  </span>
                )}
              </div>
            </article>
          )
        })}
      </div>
      {sets[mode].length === 0 && (
        <div className="catalog-empty">
          <IconMovie size={32} />
          <h3>{!works.length ? '精剪通过后，作品会自动入库' : '找不到符合条件的作品'}</h3>
          <button
            className="r-link"
            onClick={() => {
              reset()
              tab(0)
            }}
          >
            查看全部作品
          </button>
        </div>
      )}
      </>}
      {active && (
        <Asset
          key={active.id}
          direct={direct}
          p={p}
          c={active}
          close={() => {
            open('')
            enter(false)
          }}
          onTask={() => {
            open('')
            p.open(active.id)
          }}
        />
      )}
    </main>
  )
}
function Asset({
  p,
  c,
  close,
  onTask,
  direct,
}: {
  direct: boolean
  p: App
  c: Card
  close: () => void
  onTask: () => void
}) {
  const final = master(c)!,
    edit = capable(p.me, '运营复盘') && !p.me.boss && has(p.me, '交稿'),
    posted = publicationComplete(c)
  const [view, choose] = useState(direct ? '数据复盘' : '作品记录'),
    [point, seek] = useState<Point>({ cardId: c.id, clipId: final.id, startMs: 0 }),
    [draft, setDraft] = useState<Segment>()
  const [request, ask] = useState(false),
    [err, warn] = useState(''),
    [busy, wait] = useState(false)
  const retro = retroFor(p.db, c),
    [note, type] = useState(retro?.oneLineSummary || ''),
    [next, test] = useState(retro?.nextVerify || '')
  const days = useDays()
  const clip = c.clips.find((x) => x.id === point.clipId) || final
  const data =
    p.db.media.breakdowns.find((x) => x.cardId === c.id && x.clipId === clip.id) || emptyBreakdown(c, clip.id)
  const comments = c.clips.flatMap((x) => liveNotes(x).map((n) => ({ clip: x, n })))
  const locate = (v: Point) => {
    if (v.clipId !== point.clipId) setDraft(undefined)
    seek({ ...v })
    if (window.innerWidth < 820) document.querySelector('.asset-video')?.scrollIntoView({ block: 'nearest' })
  }
  const setView = (s: string) => {
    choose(s)
    document.querySelector('.asset-side')?.scrollTo(0, 0)
  }
  useEffect(() => {
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const stop = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.querySelector('.scrim,.fe-full,dialog[open]')) close()
    }
    window.addEventListener('keydown', stop)
    return () => {
      document.body.style.overflow = overflow
      window.removeEventListener('keydown', stop)
    }
  }, [])
  async function save(b: VideoBreakdown) {
    return p.save((d) => {
      const x = currentCard(d, c)
      if (!edit || !x.clips.some((v) => v.id === b.clipId)) throw Error('请重新核对作品版本')
      d.media.breakdowns = d.media.breakdowns
        .filter((o) => o.cardId !== x.id || o.clipId !== b.clipId)
        .concat(b)
      log(x, p.me, '更新画面拆解 · V' + clip.rev, 'breakdown.saved')
    }, '已保存拆解')
  }
  async function saveNote() {
    if (!note.trim()) return warn('写一句值得留下的经验再保存。')
    wait(true)
    const ok = await p.save((d) => {
      const x = currentCard(d, c)
      if (!edit || master(x)?.id !== final.id) throw Error('作品已更新，请重开')
      const old = d.media.retros.find((r) => r.cardId === x.id && r.clipId === final.id)
      const entry = {
        verdict: '观察',
        causes: [],
        sampleTag: null,
        improvements: [],
        evidenceBasis: '',
        reusablePractices: [],
        ...old,
        cardId: x.id,
        clipId: final.id,
        oneLineSummary: note.trim(),
        nextVerify: next.trim(),
        depth: old && old.depth !== 'auto' ? old.depth : ('quick' as const),
        updatedBy: p.me.id,
        updatedAt: new Date().toISOString(),
      }
      d.media.retros = d.media.retros.filter((r) => r !== old).concat(entry)
      log(x, p.me, '保存创作笔记', 'retro.saved')
    }, '笔记已保存')
    if (ok) warn('')
    wait(false)
  }
  const releases = receiptsFor(c),
    organic = organicFor(p.db, c)
  return (
    <div className="asset-overlay" role="dialog" aria-modal="true" aria-label="作品档案">
      <header className="asset-cap">
        <button className="r-link" onClick={close}>
          <IconChevronLeft size={17} />
          返回作品库
        </button>
        <h2>作品档案</h2>
        {ready(p, c) && !posted ? (
          <button className="btn primary" onClick={onTask}>
            去发布 <IconSend size={15} />
          </button>
        ) : (
          <button className="icon-btn" aria-label="关闭作品" onClick={close}>
            <IconX size={21} />
          </button>
        )}
      </header>
      <div className="asset-stage">
        <aside className="asset-video">
          <div className="asset-versions">
            {c.clips.map((v) => (
              <button
                key={v.id}
                aria-pressed={clip.id === v.id}
                onClick={() => locate({ cardId: c.id, clipId: v.id, startMs: 0 })}
              >
                {v.kind} V{v.rev}
              </button>
            ))}
          </div>
          <MediaPlayer
            mode={edit && view === '画面拆解' ? 'breakdown' : 'readonly'}
            clip={clip}
            data={data}
            point={point}
            locate={locate}
            mark={(ms) => {
              locate({ cardId: c.id, clipId: clip.id, startMs: ms })
              setDraft(newSegment(data, ms))
            }}
          />
          {clip.link && !demoCloudUrl(clip.link) && (
            <a href={safeCloudUrl(clip.link)} target="_blank" rel="noopener noreferrer">
              打开本版云盘文件 <IconArrowUpRight size={14} />
            </a>
          )}
        </aside>
        <div className="asset-side">
          <div className="asset-tabs">
            {['作品记录', '数据复盘', '画面拆解'].map((t) => (
              <button key={t} aria-pressed={view === t} onClick={() => setView(t)}>
                {t === '数据复盘' ? '作品笔记' : t}
              </button>
            ))}
          </div>
          {view === '作品记录' && (
            <>
              <div className="asset-text">
                <small>
                  {[
                    c.ip,
                    c.worker === editor(c)
                      ? name(p.db, c.worker) + ' 拍剪'
                      : name(p.db, c.worker) + ' 拍摄 · ' + name(p.db, editor(c)) + ' 剪辑',
                  ]
                    .filter(Boolean)
                    .join('　·　')}
                </small>
                <h2>{c.title}</h2>
              </div>
              <ProductionRecord p={p} c={c}/>
              <section className="asset-section">
                <div className="between">
                  <h3>发布记录</h3>
                  {(manages(p.me) || releases.some((r) => r.by === p.me.id)) && (
                    <button className="r-link" onClick={onTask}>
                      查看发布卡 <IconChevronRight size={14} />
                    </button>
                  )}
                </div>
                {c.targets.map((id) => {
                  const dest = account(p.db, id),
                    r = receiptFor(c, id),
                    task = activeTasks(c).find((t) => t.accountId === id)
                  return (
                    <div className="asset-post" key={id}>
                      {dest?.channel === '视频号' ? (
                        <IconBrandWechat size={21} color="#148566" />
                      ) : (
                        <IconBrandTiktok size={20} />
                      )}
                      <span>
                        <b>{r?.name || dest?.name}</b>
                        <small>
                          {dest?.channel} ·{' '}
                          {r
                            ? readableTime(r.at, true) + '　' + name(p.db, r.by)
                            : name(p.db, task?.assigneeId || editor(c)) + ' 负责'}
                        </small>
                      </span>
                      {r && safeCloudUrl(r.url) && !demoCloudUrl(r.url) && !r.url.includes('XSJdemo') ? (
                        <a href={safeCloudUrl(r.url)} target="_blank" rel="noopener noreferrer">
                          查看作品 <IconArrowUpRight size={14} />
                        </a>
                      ) : (
                        <small>{r ? '已发布 · 示例' : postState(c, id)}</small>
                      )}
                    </div>
                  )
                })}
              </section>
              <section className="asset-section">
                <h3>
                  审片意见 <small>{comments.length} 条</small>
                </h3>
                {!comments.length && <p className="r-none">这条作品没有留下修改意见。</p>}
                {comments.map(({ clip: v, n }) => (
                  <div className="asset-note" key={n.id}>
                    <button onClick={() => locate(commentPoint(c.id, v, n))}>
                      V{v.rev} · {n.scope === 'all' ? '整片' : stampMs(n.at * 1000).slice(0, -2)}
                    </button>
                    <div>
                      <small>
                        {n.who}　{readableTime(n.time, true)}
                      </small>
                      <p>{n.text}</p>
                      <FrameImage c={n} />
                    </div>
                  </div>
                ))}
              </section>
              <details className="asset-fold">
                <summary>拍摄稿件</summary>
                <p>{c.body || '临时拍摄 · 没有单独稿件'}</p>
              </details>
              <Trail c={c} />
            </>
          )}
          {view === '数据复盘' && (
            <>
              {!c.loopKey && capable(p.me, '资金查看') && (
                <>
                  <RelatedPlans c={c} days={days} />
                  <SourceOnFile c={c} />
                </>
              )}
              {!c.loopKey && organic.length > 0 && (
                <div className="organic-hl">
                  {organic
                    .filter((o) => o.window === '24h')
                    .slice(0, 1)
                    .map((o) => (
                      <section className="asset-section" key={o.receiptId}>
                        <h3>
                          发布后 24 小时{' '}
                          <small>
                            {releases.find((r) => r.id === o.receiptId)?.platform} ·{' '}
                            {c.id.startsWith('case-') ? '演示数据' : '自然表现'}
                          </small>
                        </h3>
                        <div className="home-counts">
                          {[
                            ['自然播放', o.plays.toLocaleString('zh-CN')],
                            ['3 秒留存', o.hold3s == null ? '—' : o.hold3s + '%'],
                            ['完播率', o.finishRate == null ? '—' : o.finishRate + '%'],
                          ].map(([k, v]) => (
                            <div key={k}>
                              <small>{k}</small>
                              <b>{v}</b>
                            </div>
                          ))}
                        </div>
                      </section>
                    ))}
                </div>
              )}
              <section className="asset-section notes-form">
                <h3>创作笔记</h3>
                {edit ? (
                  <>
                    <label>
                      这条视频有什么值得保留？
                      <textarea
                        value={note}
                        rows={2}
                        onChange={(e) => type(e.target.value)}
                        placeholder="一句话记录有效的内容或手法"
                      />
                    </label>
                    <label>
                      下次想怎么改？
                      <textarea
                        value={next}
                        rows={2}
                        onChange={(e) => test(e.target.value)}
                        placeholder="选填，记录下一次的尝试"
                      />
                    </label>
                    {err && <div role="alert">{err}</div>}
                    <div className="between">
                      {grantFor(c)?.allowRemix && (
                        <button
                          className="r-link"
                          onClick={() => {
                            if (clip.id !== final.id) locate({ cardId: c.id, clipId: final.id, startMs: 0 })
                            ask(true)
                          }}
                        >
                          发起二创
                        </button>
                      )}
                      <button className="btn primary" disabled={busy} onClick={saveNote}>
                        保存笔记
                      </button>
                    </div>
                  </>
                ) : (
                  <p>
                    {note || '还没有创作笔记。'}
                    {next && (
                      <>
                        <br />
                        下次尝试　{next}
                      </>
                    )}
                  </p>
                )}
              </section>
              {!c.loopKey && (
                <details className="asset-fold">
                  <summary>自然表现 · {organic.length ? '查看已录数据' : '暂无记录'}</summary>
                  <Natural p={p} c={c} edit={edit} />
                </details>
              )}
            </>
          )}
          {view === '画面拆解' && (
            <div className="asset-break">
              <Breakdown
                key={clip.id}
                c={c}
                b={data}
                edit={edit}
                locate={locate}
                draft={draft}
                setDraft={setDraft}
                save={save}
              />
            </div>
          )}
        </div>
      </div>
      {request && <RequestForm p={p} c={c} point={point} suggested={next} close={() => ask(false)} />}
    </div>
  )
}
