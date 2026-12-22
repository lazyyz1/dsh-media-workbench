import { type ReactNode, useEffect, useRef, useState } from 'react'
import {inferTag} from './creativeFacts'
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
import {adapter,allows,command,pathFor,runProduction,wb} from './commands'
import {createPlayer} from '../lib/player.mjs'
import {checkIdentity} from '../lib/studio/submission.mjs'
import {frameBox,framePoint,region} from '../lib/studio/regions.mjs'
import {groups} from '../lib/studio/timeline.mjs'
import {addTasks} from './Publish'
import './review.css'
import './production-review.css'
type Draft = { category?: string; text: string; at: number | null; general: boolean; time: string }
const blank: Draft = { text: '', at: null, general: false, time: '' }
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
            data-timecode-ms={Math.round(n.at*1000)}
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
                <b title={n.who}>
                  <i className="avatar">{(wb(n)?.personLabels?.[n.authorId!]||'审')[0]}</i>
                  {wb(n)?.personLabels?.[n.authorId!]||'审片人'}
                </b>
                <small>
                  <em>{n.category||inferTag(n.text)}</em> {n.time.slice(5,16).replace('T',' ')}
                </small>
              </div>
              <p>{n.text}</p>
              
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
  const [collapsed, fold] = useState(false)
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
    return t && allows(wb(x),'review.note')&&t.kind==='精剪'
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
          {c.ip || '团队'} · {name(db, v.by)} 剪辑 · {v.when.slice(5,16).replace('T',' ')} 提交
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
        data-action="previous"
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
        data-action="next"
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
        data-video-id={c.id}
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
  const {c,db,me,toast}=p,cut=wb(v),card=wb(c),path=pathFor(c)+'/cuts/'+v.id
  const isLatest=card.latestCut?.cutVersionId===v.id
  const review=isLatest&&allows(cut,'review.note'),rough=v.kind==='初剪',playingHere=allows(cut,'playback.issue')
  const [records,showRecords]=useState(false),[rapid,quick]=useState(false)
  const [busy,lockUI]=useState(false),[error,warn]=useState('')
  const [draft,remember]=useState<Draft>(blank),[severity,level]=useState('suggestion')
  const [publishing,publish]=useState<string[]>([]),[returning,request]=useState(false),[reason,give]=useState('')
  const [at,tick]=useState(0),[len,duration]=useState(0),[playing,play]=useState(false)
  const [mute,silence]=useState(false),[rate,speed]=useState(1),[active,highlight]=useState('')
  const video=useRef<HTMLVideoElement>(null),area=useRef<HTMLTextAreaElement>(null),stage=useRef<HTMLDivElement>(null)
  const player=useRef<any>(),waiting=useRef<any>()
  const [mark,showMark]=useState<any>(),[pendingMark,annotate]=useState<any>(),[snap,marking]=useState(false)
  const [size,measure]=useState<any>(),pointer=useRef<any>()
  const [width,resizeTrack]=useState(0),[selectedGroup,chooseGroup]=useState('')
  const ready=len>0,timed=liveNotes(v).filter(n=>n.at>=0&&n.at<=len),point=draft.at??at
  const pins=groups(timed.map(note=>({note,timecodeMs:Math.round(note.at*1000)})),len,width)
  const group=pins.find((g:any)=>g.notes[0].note.id===selectedGroup)
  const total=liveNotes(v).length+Number(!!v.reason)
  const backTo=()=>focus({clip:latest(c)!.id})
  const backdrop=isLatest?cover(c.thumb):''
  const choices=card.reviewAccounts||[]
  const selected=choices.filter((a:any)=>publishing.includes(a.accountId))
  useEffect(()=>{
    const el=video.current
    if(!el||!playingHere)return
    const controller=new AbortController(),ctx=adapter(p,controller)
    const clip=createPlayer(el,async(url:any,options:any)=>{
      await checkIdentity(ctx)
      return ctx.api(url,options)
    },{videoId:c.id,cutVersionId:v.id},e=>warn(e.message))
    player.current=clip
    function resize(){
      measure(frameBox(el!.clientWidth,el!.clientHeight,el!.videoWidth,el!.videoHeight))
      resizeTrack(stage.current?.querySelector('.rv-seek')?.clientWidth||0)
    }
    const observer=new ResizeObserver(resize)
    observer.observe(el)
    const loaded=()=>{
      if(!ctx.current())return
      warn('')
      resize();duration(el.duration)
      const action=waiting.current
      waiting.current=null
      if(action)action()
    }
    el.addEventListener('loadedmetadata',loaded)
    return ()=>{controller.abort();el.removeEventListener('loadedmetadata',loaded);observer.disconnect();clip.close()}
  },[c.id,v.id,playingHere])
  async function requestVideo(callback:()=>void){
    const el=video.current
    if(!playingHere||!el)return warn('当前版本没有播放权限。')
    if(el.readyState>=1)return callback()
    if(waiting.current)return
    waiting.current=callback
    try{await player.current.renew()}catch(e:any){waiting.current=null;warn(e.message)}
  }
  const pause=()=>{video.current?.pause();return video.current?.currentTime||0}
  const toggle=()=>requestVideo(()=>{
    const el=video.current!
    if(el.paused){showMark(null);void el.play().catch(()=>warn('请再点一次播放。'))}
    else pause()
  })
  function jump(seconds:number,id=''){
    requestVideo(()=>{
      const el=video.current!
      pause();el.currentTime=Math.max(0,Math.min(el.duration,seconds))
      highlight(id);showMark(wb(v.notes.find(n=>n.id===id))?.mark)
    })
  }
  useEffect(()=>{if(target){const n=v.notes.find(n=>n.id===target);if(n)jump(n.at,n.id)}},[target])
  function pinTime(){if(ready&&draft.at==null)remember({...draft,at:pause()})}
  function quickNote(category:string,text:string){
    const when=pause()
    remember({...draft,category,text:draft.text?draft.text+'。'+text:text,at:draft.at??(ready?when:null)})
    quick(false)
  }
  function lock(text:string){remember({...draft,text,at:draft.at??(ready?pause():null)})}
  function keyboard(e:any){
    if(e.target.tagName!=='DIV')return
    if(e.key===' '){e.preventDefault();toggle()}
    if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();jump(at+(e.key==='ArrowRight'?5:-5))}
  }
  function coord(e:any){
    const rect=video.current!.getBoundingClientRect()
    return framePoint(size,e.clientX-rect.left,e.clientY-rect.top,!!pointer.current)
  }
  function stopRegion(){pointer.current=null;marking(false)}
  function draw(e:any,end=false){
    if(pointer.current?.pointer!==e.pointerId)return
    const last=coord(e);if(!last)return
    const next=region(pointer.current.point,last)
    showMark(next)
    if(end){annotate(next);remember({...draft,at:pause()});stopRegion();area.current?.focus()}
  }
  async function submit(decision?:'已看'|'需修改'|'通过'){
    if(busy||!review)return
    if(decision==='需修改'&&!reason.trim())return warn('请说明需要改剪的地方。')
    if(!decision&&!draft.text.trim())return warn('请先写下意见。')
    if((draft.text.trim()||decision==='已看')&&!ready)return warn('请先打开当前视频，核对播放位置。')
    if(decision==='通过'&&!confirm('确认通过精剪 V'+v.rev+'？'+(selected.length?'将为 '+selected.length+' 个账号创建发布任务。':'可稍后安排发布。')))return
    pause();warn('');lockUI(true);p.onBusy?.(true)
    const ok=await runProduction(p,async api=>{
      if(draft.text.trim()){
        const text=(draft.category?'【'+draft.category+'】':'')+draft.text.trim()
        await command(api,path+'/review-notes',{body:text,severity,timecodeMs:Math.round((draft.at??at)*1000),...pendingMark&&{mark:pendingMark}})
        remember(blank);annotate(null);showMark(null)
      }
      if(!decision)return '批注已发送'
      if(decision==='已看')return command(api,path+'/rough-seen',{version:cut.version})
      if(decision==='需修改')return command(api,path+'/request-changes',{version:cut.version,reason:reason.trim()})
      const approval=await command(api,path+'/approve',{version:cut.version})
      if(selected.length)return addTasks(p,selected,approval.approvalId,v.id)
    },decision==='通过'?'精剪已通过':decision==='已看'?'初剪已看':'已交回剪辑',warn)
    lockUI(false);p.onBusy?.(false)
    if(ok&&decision&&decision!=='已看')p.onDecision?.(decision)
  }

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
              {backdrop&&<img className="rv-ambient" alt="" src={backdrop}/>}
              <video ref={video} preload="metadata" playsInline poster={backdrop||undefined}
                onTimeUpdate={e=>tick(e.currentTarget.currentTime)} onPlay={()=>play(true)} onPause={()=>play(false)}
                onClick={toggle}/>
              {!playing&&!snap&&<button data-action="load-playback" className="rv-play" aria-label="从当前画面播放" onClick={toggle}><IconPlayerPlayFilled size={22}/></button>}
              {size&&(snap||mark)&&<svg className={'review-region'+(snap?' drawing':'')}
                onPointerDown={e=>{const point=coord(e);if(!point)return;e.currentTarget.setPointerCapture(e.pointerId);pointer.current={point,pointer:e.pointerId}}}
                onPointerMove={e=>draw(e)} onPointerUp={e=>draw(e,true)} onPointerCancel={stopRegion}>
                {mark&&(mark.w?<rect x={size.left+mark.x*size.w/10000} y={size.top+mark.y*size.h/10000}
                  width={mark.w*size.w/10000} height={mark.h*size.h/10000}/>:<circle r="10" cx={size.left+mark.x*size.w/10000} cy={size.top+mark.y*size.h/10000}/>)}
              </svg>}
              {review&&ready&&<button data-action="mark" className="btn region-switch" onClick={()=>{if(snap){stopRegion();showMark(null);annotate(null)}else{pause();marking(true)}}}>
                <IconCamera size={16}/>{snap?'取消标注':'画面标注'}</button>}
            </div>
            <div className="rv-player">
              <div className="rv-seek">
                <input aria-label="播放进度" type="range" min={0} max={len||1} disabled={!ready} step="0.001" value={at}
                  onChange={e=>jump(Number(e.target.value))}/>
                {len>0&&<svg className="review-pins" width="100%" height="26">
                  {pins.map(({fraction,notes}:any)=>{
                    const n=notes[0].note,x=Math.max(10,Math.min(width-10,fraction*width))
                    const select=()=>{jump(n.at,n.id);chooseGroup(notes.length>1&&n.id!==selectedGroup?n.id:'')}
                    return <g key={n.id} role="button" tabIndex={0} aria-label={'跳转至 '+timecode(n.at)+' '+n.text}
                      data-ms={Math.round(n.at*1000)} onClick={select} aria-expanded={notes.length>1?n.id===selectedGroup:undefined}
                      onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();select()}}}>
                      <circle cx={x} cy={12} r={notes.length>1?10:6} className={notes.every((a:any)=>a.note.done)?'resolved':''}/>
                      {notes.length>1&&<text x={x} y={16} textAnchor="middle">{notes.length}</text>}
                    </g>
                  })}
                </svg>}
              </div>
              {group&&<div className="review-picks">{group.notes.map(({note:n,timecodeMs}:any)=>
                <button key={n.id} data-ms={timecodeMs} onClick={()=>jump(n.at,n.id)}>{timecode(n.at)} · {n.text}</button>)}</div>}
              {ready&&liveNotes(v).length!==timed.length&&<small className="pin-warning">部分批注时间码异常，无法跳转。</small>}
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
        {!playingHere&&<div className="rv-attach">此版暂时无法播放。</div>}
        {desk&&<div className="desk-foot"><div className="desk-cloud"><small>{v.kind} V{v.rev} · {name(db,v.by)} 剪辑</small></div>{desk.foot}</div>}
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
                <div className="rv-label">
                  <button className="rv-pin" onClick={()=>{remember({...draft,at:pause()});annotate(null);showMark(null)}} disabled={!ready}>
                    <IconLock size={13}/>{timecode(point)}</button>
                  {pendingMark&&<button className="link3" onClick={()=>{annotate(null);showMark(null)}}>移除标注</button>}
                  <select aria-label="意见要求" name="severity" value={severity} onChange={e=>level(e.target.value)}>
                    <option value="suggestion">建议</option>{!rough&&<option value="must_fix">必改</option>}<option value="note">备注</option>
                  </select>
                </div>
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
        {error&&<div role="alert" className="review-error">{error}</div>}
        {!records&&review&&<>
          {!rough&&choices.length>0&&<details className="rv-accounts">
           <summary>发布账号 · 已选 {selected.length} 个，确认通过后安排</summary>
           {choices.map((a:any)=><label key={a.accountId} className="check"><input type="checkbox" value={a.accountId}
             checked={publishing.includes(a.accountId)} onChange={e=>publish(e.target.checked?[...publishing,a.accountId]:publishing.filter(id=>id!==a.accountId))}/>
             {a.platform==='douyin'?'抖音':'视频号'} · {a.accountId}</label>)}
           <small>只创建发布任务，仍需到平台发布。</small></details>}
          {returning&&<label>退回原因<textarea name="reason" maxLength={300} rows={2} value={reason} onChange={e=>give(e.target.value)}/></label>}
          <div className="actionbar sticky-actions">
            {desk&&<button className="lab-mobile-comment" data-action="mobile-comment" aria-label="定位批注输入框" onClick={()=>{
              if(!ready){
                warn('请先播放视频，再点写批注。')
                stage.current?.querySelector<HTMLButtonElement>('.rv-play')?.focus()
                return
              }
              pause();area.current?.focus();area.current?.scrollIntoView({block:'center'})
            }}><IconMessageCircle size={19}/></button>}
            {rough?cut.seenByMe?<small>初剪已看，可继续精剪。</small>:<button data-action="rough-seen" className="btn primary" disabled={busy||snap} onClick={()=>submit('已看')}>初剪已看</button>:
              returning?<><button className="btn" onClick={()=>request(false)}>取消</button>
                <button className="btn primary" disabled={busy||!reason.trim()} onClick={()=>submit('需修改')}>确认退回</button></>:
              <>
              {allows(cut,'review.return')&&<button data-action="return-cut" className="btn lab-return" disabled={busy||snap} onClick={()=>{pause();request(true)}}>退回改剪</button>}
              {allows(cut,'review.approve')?<button data-action="approve-cut" className="btn primary" disabled={busy||snap||!!(draft.text.trim()&&severity==='must_fix')}
                 onClick={()=>submit('通过')}><IconCheck size={15}/>{selected.length?'精剪通过，交发布':'精剪通过'}</button>:
                 <small>还有 {cut.openMustFixCount} 条必改待确认</small>}
              </>}
          </div>
        </>}
      </div>
    </div>
  )
}
function Resolution({p,v,n}:{p:DetailProps;v:Clip;n:Comment}){
  const [open,show]=useState(false),[reason,give]=useState(''),[error,warn]=useState('')
  const note=wb(n)
  if(!note)return null
  if(note.status!=='open')return <small>{note.status==='waived'?'已确认不用改 · '+note.waiverReason:'已解决'}</small>
  if(!allows(wb(v),'review.note'))return null
  const resolve=(waive=false)=>runProduction(p,api=>command(api,pathFor(p.c)+'/cuts/'+v.id+'/review-notes/'+n.id,
    waive?{status:'waived',waiverReason:reason.trim()}:{status:'resolved'},'PATCH'),'已更新意见',warn)
  return <div className="resolve">
    <button className="link3" onClick={()=>resolve()}>确认解决</button>
    <button className="link3" onClick={()=>show(!open)}>不用改了</button>
    {open&&<><input value={reason} placeholder="写明不用改的原因" onChange={e=>give(e.target.value)}/>
     <button className="link3" disabled={!reason.trim()} onClick={()=>resolve(true)}>确认不用改</button></>}
    {error&&<small role="alert">{error}</small>}
  </div>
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
          
          <small>
            {n.done ? name(p.db, n.doneBy || '') + ' 已处理' : '未处理'}　{n.reply}
          </small>
        </div>
      ))}
      {v.reason && <p>{v.reason}</p>}
    </details>
  )
}


