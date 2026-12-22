import {CreativeLab,LabTabs,labModes} from './CreativeLab'
import type {RefRow} from './creativeFacts'
import {ProductionRecord} from '../CrewDesk'
import { usePageState } from '../MediaNav'
import { useEffect, useState, useRef } from 'react'
import {current} from '../session'
import {adapter,allows,command,pathFor,runProduction,wb} from './commands'
import {checkIdentity} from '../lib/studio/submission.mjs'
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
  liveNotes,
} from './model'
import { capable, manages } from './permissions'
import { cover, frameThumb } from './media'
import { safeCloudUrl, demoCloudUrl } from './cloudUtils'
import { activeTasks, canPublishTask } from './core/publishing'
import { emptyBreakdown } from './core/seed'
import { Trail } from './shared'
import { readableTime } from './Roles'
import Breakdown, { newSegment } from './shared/Breakdown'
import MediaPlayer, { commentPoint, stampMs, type Point } from './shared/MediaPlayer'
import { FrameImage } from './Frames'
import { useDays } from './Roles'
import { SourceOnFile } from './ads-ops/SourceReport'
import { RelatedPlans } from './PlanView'
import './shared/dossier.css'
import './catalog.css'

function postHint(c: Card, p: App) {
  if (publicationComplete(c)) return '已发布'
  const pending = c.targets.filter((id) => !receiptFor(c, id))
  if (!pending.length || !receiptsFor(c).length) return '待发布'
  return '待发' + [...new Set(pending.map((id) => account(p.db, id)?.channel))].filter(Boolean).join('、')
}
function ready(p: App, c: Card) {
  if (!c.targets.length) return wb(c)?.allowedActions?.includes('publish.create') === true
  return activeTasks(c).some((t) => t.status !== 'blocked' && !receiptFor(c, t.accountId) &&
    (canPublishTask(p.me, c, t) || wb(t)?.allowedActions?.includes('publish.claim')))
}
function videoDate(c: Card) {
  return publishedAt(c) || master(c)?.reviewedAt || master(c)?.when || ''
}
export function Catalog({p,initial,refs=[]}:{p:App;initial:string;refs?:RefRow[]}) {
  const [panel,switchMode]=useState(labModes.includes(initial)?initial:'works')
  useEffect(()=>{window.scrollTo(0,0)},[panel])
  const choosePanel=(mode:string)=>{
    switchMode(mode)
    const qs=new URLSearchParams({page:'library'})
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
  const loaded=!!(active as any)?.loaded
  useEffect(()=>{ if(opened&&!loaded) p.ensure(opened).catch(e=>p.toast(e.message)) },[opened,loaded])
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
        {works.length>0 && <button className="vx-entry" onClick={()=>location.hash='#dossier/'+works[0].id}><IconMovie size={18}/>一视频一档 <IconArrowRight size={16}/></button>}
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
                    {c.targets.length ? '去发布' : '安排发布'} <IconArrowRight size={14} />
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
      {active && loaded && (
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
  const final = master(c)!,v=wb(c)
  const edit=allows(v,'lesson.write')
  const posted = publicationComplete(c)
  const [view, choose] = useState(direct ? '数据复盘' : '作品记录'),
    [point, seek] = useState<Point>({ cardId: c.id, clipId: final.id, startMs: 0 }),
    [draft, setDraft] = useState<Segment>()
  const [err,warn]=useState(''),[busy,wait]=useState(false)
  const lesson=current()?.lessons?.find((x:any)=>x.videoId===c.id)
  const [note,type]=useState(lesson?.fact??''),[next,test]=useState(lesson?.action??'')
  const [goal,setGoal]=useState(lesson?.goal??(v.performance?.length?'paid':'natural'))
  const days = useDays()
  const clip = c.clips.find((x) => x.id === point.clipId) || final
  const [saved,showSaved]=useState<any>(null)
  const [message,feedback]=useState('')
  const [retry,refresh]=useState(0)
  const pending=useRef<AbortController>()
  const endpoint=pathFor(c)+'/cuts/'+clip.id+'/breakdown'
  const playable=(clip as any).playbackAllowed && allows(wb(clip),'playback.issue')
  const permitted=edit && playable
  const valid=(entry:any)=>entry?.videoId===c.id && entry.cutVersionId===clip.id &&
    entry.version===v.version && entry.cutVersion===wb(clip).version
  const editable=permitted && valid(saved) && saved.enabled
  const data=editable && saved.breakdown || emptyBreakdown(c,clip.id)
  async function loadBreakdown(signal:AbortSignal){
    const result=await (p as any).api(endpoint,{signal})
    if(signal.aborted)return
    if(!valid(result))throw Error('作品版本已更改，请重新打开。')
    showSaved(result)
    feedback(result.enabled?'':'当前环境未安装拆解记录，暂时不能编辑。')
  }
  useEffect(()=>{
    showSaved(null)
    feedback('')
    if(view!=='画面拆解'||!permitted)return
    const controller=new AbortController()
    pending.current=controller
    loadBreakdown(controller.signal).catch(e=>{if(!controller.signal.aborted)feedback(e.message)})
    return ()=>{controller.abort();pending.current=undefined}
  },[view,clip.id,permitted,v.version,wb(clip).version,retry])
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
  async function save(b:VideoBreakdown){
    const signal=pending.current?.signal
    if(busy||!editable||!signal||signal.aborted||b.cardId!==c.id||b.clipId!==clip.id)return false
    wait(true);feedback('')
    try{
      await checkIdentity(adapter(p),signal)
      const result=await (p as any).api(endpoint,{method:'POST',body:{version:v.version,cutVersion:wb(clip).version,
        revision:saved.revision,breakdown:b},signal})
      if(signal.aborted)return false
      if(!valid(result)||result.revision!==saved.revision+1)throw Error('请重新读取已保存的版本。')
      await loadBreakdown(signal)
      if(signal.aborted)return false
      p.toast('拆解已保存 · 第 '+result.revision+' 版')
      return true
    }catch(e:any){
      if(!signal.aborted)feedback(e.status===409?'拆解或作品版本已变化，请重新读取，旧输入不会覆盖新版本。':e.message)
      return false
    }finally{wait(false)}
  }
  async function saveNote(){
    if(!edit||busy)return
    if(!note.trim()||!next.trim())return warn('请填写值得保留的经验和下一次行动。')
    wait(true);warn('')
    try{
      await runProduction({...p,c},api=>command(api,pathFor(c)+'/lessons',{
        version:v.version,revision:lesson?.revision??0,goal,fact:note.trim(),action:next.trim()
      }),'创作笔记已保存到知识库',warn)
    }finally{wait(false)}
  }
  const releases=receiptsFor(c)
  return (
    <div className="asset-overlay" role="dialog" aria-modal="true" aria-label="作品档案">
      <header className="asset-cap">
        <button className="r-link" onClick={close}>
          <IconChevronLeft size={17} />
          返回作品库
        </button>
        <h2>作品档案</h2>
        <button className="r-link" onClick={()=>location.hash='#dossier/'+c.id}>一视频一档 <IconArrowRight size={16}/></button>
        {ready(p, c) && !posted ? (
          <button className="btn primary" onClick={onTask}>
            {c.targets.length ? '去发布' : '安排发布'} <IconSend size={15} />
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
          {playable?<MediaPlayer
            mode={editable && view === '画面拆解' ? 'breakdown' : 'readonly'}
            clip={clip}
            data={data}
            point={point}
            locate={locate}
            mark={(ms) => {
              locate({ cardId: c.id, clipId: clip.id, startMs: ms })
              setDraft(newSegment(data, ms))
            }}
          />:<p className="notice">当前岗位没有本版成片的回放权限，可查看已授权的作品记录。</p>}
          {playable && clip.link && !demoCloudUrl(clip.link) && (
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
                        <small>{r ? '已发布' : postState(c, id)}</small>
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
              {!c.loopKey && v.canViewFunds && capable(p.me, '资金查看') && (
                <>
                  <RelatedPlans c={c} days={days} />
                  <SourceOnFile c={c} />
                </>
              )}
              <section className="asset-section notes-form">
                <h3>创作笔记</h3>
                {edit ? (
                  <>
                    <label>复盘口径<select value={goal} onChange={e=>setGoal(e.target.value)}>
                      <option value="natural">自然流</option><option value="paid">投流</option>
                    </select></label>
                    <label>
                      这条视频有什么值得保留？
                      <textarea
                        value={note}
                        maxLength={300}
                        rows={2}
                        onChange={(e) => type(e.target.value)}
                        placeholder="一句话记录有效的内容或手法"
                      />
                    </label>
                    <label>
                      下次想怎么改？
                      <textarea
                        value={next}
                        maxLength={300}
                        rows={2}
                        onChange={(e) => test(e.target.value)}
                        placeholder="记录下一次的尝试"
                      />
                    </label>
                    {err && <div role="alert">{err}</div>}
                    <div className="between">
                      {allows(v,'remake.submit')&&
                        <button className="r-link" onClick={()=>location.hash='#dossier/'+c.id+'/remake'}>发起二创</button>}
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
              {v.canViewFunds && capable(p.me,'资金查看') &&
                <button className="r-link" onClick={()=>location.hash='#dossier/'+c.id+'/data'}>自然表现 <IconArrowRight size={15}/></button>}
            </>
          )}
          {view === '画面拆解' && (
            <div className="asset-break">
              {!permitted&&<p className="notice">本版需要复盘和播放权限才能查看或编辑拆解。</p>}
              {message&&<div role="alert">{message} <button className="r-link" disabled={busy} onClick={()=>{setDraft(undefined);refresh(x=>x+1)}}>重新读取</button></div>}
              {permitted&&!editable&&!message&&<p>正在读取本版拆解…</p>}
              {editable&&<><small>拆解修订 {saved.revision} · 仅记录本版可见内容，请勿填写链接、金额或个人信息。</small>
              <Breakdown
                key={clip.id}
                c={c}
                b={data}
                edit={editable}
                locate={locate}
                draft={draft}
                setDraft={setDraft}
                save={save}
              /></>}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
