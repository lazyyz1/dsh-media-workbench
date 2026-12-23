import {Review} from './Journey'
import {current,dayCN,refresh,detail,enrich} from './session'
import {productionAccess} from './studio/permissions'
import {FetchPanel,HaitunSync,daily,applyReports} from './connection'
import {HaitunArchive,VideoSources} from './HaitunArchive'
import {MaterialSync} from './MaterialSync'
import {routeFor,statusOf,statusNames,sourceRows,linkedCard,accountKey as scopeKey} from './haitun.mjs'
import {Dossier} from './dossier/Dossier'
import { AppRoot } from './studio/main.tsx'
import { makeURL, published, goalFor, ns, names } from './bridge'
import { storeLens } from './bridge'
import {RecentAds} from './NextFilm'
import {needsMetrics,needsDecision} from './followUp.mjs'
import {AdChart,WorkInbox,StatusBar} from './FlowUI'
import { MediaNav, canOperate, canWrite, userContext, destination, usePageState } from './MediaNav'
import { Knowledge } from './LibraryPage'
import React, { useState, useEffect, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import {
  IconArrowRight,
  IconArrowUpRight,
  IconArrowDownRight,
  IconChevronRight,
  IconChevronLeft,
  IconChevronDown,
  IconCheck,
  IconX,
  IconSearch,
  IconPhotoPlus,
  IconFileText,
  IconCopy,
  IconChartBar,
  IconPlayerPlayFilled,
  IconMessage,
  IconEye,
  IconBookmark,
  IconThumbUp,
  IconUserPlus,
  IconClock,
  IconCalendar,
  IconDots,
  IconInfoCircle,
  IconReportAnalytics,
  IconVideo,
  IconMovie,
  IconArrowsMaximize,
  IconEdit,
  IconTrash,
  IconPlus,
  IconUpload,
  IconPlayerPlay,
  IconArrowLeft,
  IconShare3,
  IconAlertCircle,
  IconArrowUp,
  IconDownload,
  IconFileAnalytics,
  IconClipboardText,
  IconCircleCheck,
  IconPin,
  IconDeviceFloppy,
  IconDatabase,
} from '@tabler/icons-react'

let lib=[]
const money = (v) =>
  v == null
    ? '—'
    : '¥' + (v / 100).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const count = (n) => (n == null ? '—' : n.toLocaleString('zh-CN'))
const percent = (n, d) => (n == null || !d ? '—' : ((n / d) * 100).toFixed(1) + '%')
const per = (n) => (n == null ? '—' : n + '%')
const dateShort = (s) => s.slice(5, 16).replace('-', '/').replace('T', ' ')
const byId = (id) => lib.find((f) => f.id === Number(id))
const added = (r) => (r?.adds ? '添加 ' + r.adds + ' 人' : '暂无添加')
const time = (t) =>
  String(Math.floor(t / 60)).padStart(2, '0') + ':' + String(Math.floor(t % 60)).padStart(2, '0')
const readTime='所选日期'
const dataFor=(v,obs)=>obs.filter(x=>x.id===v.id)
const labelKey = {
  plays: '播放量',
  hold3s: '3 秒留存率',
  finishRate: '完播率',
  avgWatchSec: '平均播放时长',
  likes: '点赞',
  shares: '转发',
  comments: '评论',
  saves: '收藏',
  newFollows: '新增关注',
}
const rateKeys = ['hold3s', 'finishRate', 'ctr', 'progress']
function showMetric(k, x) {
  if (x == null) return '—'
  if (rateKeys.includes(k)) return per(x)
  if (k === 'avgWatchSec') return x + ' 秒'
  return count(x)
}
const watchType = { all: '平台总量', organic: '自然流量' }
function Modal({ title, close, children, wide = false }) {
  const ref = useRef()
  useEffect(() => {
    const d = ref.current
    d.showModal()
    return () => d.close()
  }, [])
  return (
    <dialog
      ref={ref}
      className={wide ? 'wide' : ''}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onClick={(e) => {
        if (e.target === ref.current) close()
      }}
    >
      <section>
        <div className="heading">
          <h2>{title}</h2>
          <button className="icon" aria-label="关闭" onClick={close}>
            <IconX size={20} />
          </button>
        </div>
        {children}
      </section>
    </dialog>
  )
}
function Poster({ v, cls = '' }) {
  if (!v.src)
    return (
      <span className="no-art">
        <IconMovie size={20} />
        {v.channel || '视频号'}
      </span>
    )
  return <img className={cls} src={v.src} alt={v.title + ' 封面'} />
}
function Cost({ amount }) {
  return (
    <span className="amount">
      {amount != null ? (
        <>
          <i>¥</i>
          {money(amount).slice(1)}
        </>
      ) : (
        '—'
      )}
    </span>
  )
}
function Gift({ num: n }) {
  return (
    <span className="amount">
      {n??"—"}
      <small>人</small>
    </span>
  )
}
function Delta({ value, fn, after = '' }) {
  return (
    <small className="delta">
      {value > 0 ? '新增 ' : value < 0 ? '减少 ' : '无变化'}
      {value ? fn(Math.abs(value)) + after : ''}
    </small>
  )
}
function TabSet({ items, active, pick }) {
  return (
    <div className="pickset">
      {items.map(([id, label]) => (
        <button key={id} aria-pressed={id === active} onClick={() => pick(id)}>
          {label}
        </button>
      ))}
    </div>
  )
}
function Ads({go,report,zoom,upload,obs,snapshot,day,pickDay,select,account,reload,toast}) {
  const sourceOnly=snapshot.reports.sources.some(s=>s.sourceOnly)&&!snapshot.db.cards.length
  const [scope, setScope] = usePageState(null, 'ads.filter', 'all')
  const [order, sort] = usePageState(null, 'ads.order', 'leads')
  const {paid,today,focus,pending,label,source,observation,accounts,accountKey}=daily(snapshot,day,account)
  const dailyText=()=>[day+' · '+label,'消耗 '+money(today.spend)+'，平台添加 '+count(today.adds)+' 人，平均添加成本 '+money(today.cost),...paid.map(v=>v.title+'　'+money(v.daily.spend)+'　添加 '+count(v.daily.adds)+' 人')].join('\n')
  const list = paid
    .filter((v) => scope === 'all' || (scope === 'added') === !!v.daily.adds)
    .sort((a, b) =>
      order === 'spend'
        ? b.daily.spend - a.daily.spend
        : order === 'recent'
          ? b.published.localeCompare(a.published)
          : b.daily.adds - a.daily.adds || a.daily.spend - b.daily.spend,
    )
  const metric = (t, n, d) => (
    <div className="stat">
      <span>{t}</span>
      {n}
      {d}
    </div>
  )
  return (
    <>
      <div className="pageheading heading">
        <div>
          <h1>投流日报</h1>
          <div className="stamp">
            <IconCalendar size={15} />
            <input aria-label="日报日期" type="date" max={dayCN()} value={day} onChange={e=>{if(e.target.value)pickDay(e.target.value)}}/>
            {!sourceOnly&&accounts.length>1&&<select aria-label="数据来源" className="sort" value={accountKey} onChange={e=>select(e.target.value)}>{accounts.map(a=><option key={a.id} value={a.id}>{a.label}</option>)}</select>}
            <span>{sourceOnly&&!observation?'海豚智投 · 等待同步':label}</span>
          </div>
        </div>
        <div className="ops-actions">

          <button className="btn" onClick={() => report('当日简报', dailyText())}>
            <IconFileText size={17} />
            查看简报
          </button>
          <HaitunSync {...{snapshot,day,select,pickDay,account,upload,reload,toast}} changed={()=>setScope('all')}/>
        </div>
      </div>
      {snapshot.materials&&snapshot.me.canViewFunds&&window.harnessHaitun&&<MaterialSync snapshot={snapshot} day={day}/>}
      {!observation&&pending.length>0&&<div className="reel-caption"><button className="link" onClick={()=>upload(null,'check')}>{pending.length} 条投放数据需要核对 <IconChevronRight size={14}/></button></div>}
      <section className="numbers">
        <div className="statbox">
          {metric(
            '当日已花费',
            <Cost amount={today.spend} />,
            null,
          )}
          {metric(
            '平台添加',
            <Gift num={today.adds} />,
            null,
          )}
          {metric(
            '平均添加成本',
            <Cost amount={today.cost} />,
            null,
          )}
          <div className="tick">
            <IconClock size={14} />
            {observation?'平台报表，未重复计入单片账':'仅含已确认的当日单片投放'}
          </div>
        </div>
        {focus ? <div className="action-focus">
          <button
            className="focus-cover"
            aria-label="打开需关注的视频"
            onClick={() => go('review', focus.id, false, '', 'paid')}
          >
            <Poster v={focus} />
          </button>
          <div>
            <div className="cue">
              <i />
              优先核查
            </div>
            <h2>
              {count(focus.daily.visitors)} 人点击，{count(focus.daily.adds)} 人添加
            </h2>
            <p>《{focus.title}》</p>
            <button className="link" onClick={() => go('review', focus.id, false, '', 'paid')}>
              {focus.observed?'查看来源档案':'查看单片复盘'} <IconArrowRight size={15} />
            </button>
          </div>
        </div>
        : <div className="action-focus"><div><h2>{today.spend==null?'还没有当天的数据':'已读取平台汇总'}</h2><p>{today.spend==null?sourceOnly?'首次使用请打开海豚并登录，随后点击同步海豚。':'同步海豚的当日报表，或手动补一条投放记录。':'读取视频计划后，这里会显示单片表现。'}</p></div></div>}
      </section>
      {paid.length>0&&<AdChart rows={paid} go={go} />}
      <div className="heading shelf">
        <div className="heading left">
          <h2>投放明细</h2>
          <TabSet
            items={[
              ['all', '全部 ' + paid.length],
              ['added', '有添加 ' + today.actions],
              ['none', '暂无添加 ' + (paid.length - today.actions)],
            ]}
            active={scope}
            pick={setScope}
          />
        </div>
        <select className="sort" aria-label="投流排序" value={order} onChange={(e) => sort(e.target.value)}>
          <option value="leads">添加人数优先</option>
          <option value="spend">花费从高到低</option>
          <option value="recent">最近发布优先</option>
        </select>
      </div>
      <div className="cards">
        {list.map((v) => (
          <article key={v.id} className="adcard">
            <button className={'hero'+(v.observed&&!v.src?' source-cover':'')} aria-label={(v.observed?'查看来源 ':'放大封面 ') + v.title} onClick={() => v.observed?go('review',v.id):zoom(v)}>
              {v.src&&<Poster v={v} cls="frost" />}
              {v.observed&&!v.src?<><IconMovie size={17}/><span>{v.row.planIds?.length? v.row.planIds.length+' 个计划':'海豚素材'}</span><IconChevronRight size={15}/></>:<>
                <Poster v={v} cls="centered" />
                <span className="expand"><IconArrowsMaximize size={14} /></span></>}
            </button>
            <button className="cardmain" onClick={() => go('review', v.id, false, '', 'paid')}>
              <small>{v.owner}{v.observed&&' · '+statusNames[statusOf(v.row)]}</small>
              <h3>{v.title}</h3>
              <div className="twonums">
                <span>
                  花费<b>{money(v.daily.spend)}</b>
                </span>
                <span className={v.daily.adds ? 'green' : ''}>
                  添加
                  <b>
                    {v.daily.adds}
                    <small> 人</small>
                    <span className="people" aria-hidden="true">
                      {Array.from({ length: Math.min(10,v.daily.adds) }, (_, i) => (
                        <svg key={i} viewBox="0 0 10 16" width="9" height="14">
                          <circle cx="5" cy="3" r="2.6" fill="currentColor" />
                          <path d="M1 14v-4a4 4 0 0 1 8 0v4Z" fill="currentColor" />
                        </svg>
                      ))}
                    </span>
                  </b>
                </span>
              </div>
              <div className="summarycost">
                <span>{v.daily.adds ? '每人 ' + money(v.daily.cost) : '暂无添加'}</span>
                <em>
                  {v.observed?'来源档案':'复盘'}
                  <IconChevronRight size={14} />
                </em>
              </div>
            </button>
          </article>
        ))}
      </div>
      <details className="mn-about">
        <summary>这些数字怎么算？</summary>
        <p>
          平均添加成本按当日消耗除以平台添加人数计算。销售确认的有效咨询单独统计。
        </p>
        <p>海豚报表与已确认日报分开查看。同一批数据不会重复相加。</p>
      </details>
    </>
  )
}

function Videos({ go, obs, upload, zoom,toast,snapshot,day,pickDay,select,account:scopeChoice,reload }) {
  const [q, search] = usePageState(null, 'videos.q', ''),
    [scope, filter] = usePageState(null, 'videos.type', 'all'),
    [account, owner] = usePageState(null, 'videos.ip', ''),
    [order, setOrder] = usePageState(null, 'videos.order', 'latest')
  const sources=sourceRows(snapshot,day)
  const onlySource=snapshot.reports.sources.some(s=>s.sourceOnly)&&!snapshot.db.cards.length
  const shot = (v) =>
    dataFor(v, obs).find((r) => (goalFor(v) === 'natural' ? r.type === 'organic' : r.type === 'all'))
  const hasData = (v) =>
    dataFor(v, obs).some((r) => (goalFor(v) === 'natural' ? r.type === 'organic' : r.type !== 'organic'))
  const hasCount = lib.filter(hasData).length
  const pool = lib
    .filter(
      (v) =>
        (!q.trim() || (v.title + v.owner).toLowerCase().includes(q.trim().toLowerCase())) &&
        (!account || v.owner === account) &&
        (scope === 'all' || (scope==='pending' && needsDecision(v)) || (!v.pending && scope === goalFor(v)) || (scope === 'missing' && needsMetrics(v,obs))),
    )
    .sort((a, b) =>
      order === 'latest'
        ? b.published.localeCompare(a.published)
        : order === 'finish'
          ? (shot(b)?.vals.finishRate ?? -1) - (shot(a)?.vals.finishRate ?? -1)
          : b.totals.shares - a.totals.shares,
    )
  return (
    <>
      <div className="pageheading heading">
        <div>
          <h1>视频数据</h1>
          <div className="stamp">
            {onlySource?'已同步 '+sources.length+' 条海豚视频':'已收录 '+lib.length+' 条发布记录'}
            {!onlySource&&<span>{hasCount + ' 条已补指标'}</span>}
          </div>
        </div>
        <HaitunSync {...{snapshot,day,select,pickDay,upload,reload,toast}} account={scopeChoice}/>
      </div>
      <VideoSources {...{snapshot,day,pickDay}}/>
      {onlySource&&!sources.length&&<div className="live-empty">这一天还没有海豚视频。请先选择当天的报表再同步。</div>}
      {!onlySource&&<><StatusBar selected={scope} items={lib} obs={obs} pick={(k)=>{filter(k);search('');owner('')}}/>
      <div className="heading shelf toolbar">
        <span className="x-filter-total">显示 {pool.length} 条发布记录</span>
        <div className="filters">
          <label className="search">
            <IconSearch size={15} />
            <input
              type="search"
              aria-label="搜索标题"
              placeholder="搜索标题"
              value={q}
              onChange={(e) => search(e.target.value)}
            />
          </label>
          <select aria-label="账号" value={account} onChange={(e) => owner(e.target.value)}>
            <option value="">全部账号</option>
            {[...new Set(lib.map((x) => x.owner))].map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
          <select aria-label="作品排序" value={order} onChange={(e) => setOrder(e.target.value)}>
            <option value="latest">最新发布</option>
            <option value="finish">完播率优先</option>
            <option value="shares">加热转发优先</option>
          </select>
        </div>
      </div>
      <div className="gallery">
        {pool.map((v) => {
          const linked=sources.find(item=>linkedCard(snapshot,item.row)?.id===v.cardId&&item.row.accountId===v.account)
          const rec = shot(v),
            a = goalFor(v) === 'natural' ? {} : dataFor(v, obs).find((r) => r.type === 'ad')?.vals || v.totals
          return (
            <article className="film" key={v.id}>
              <button className="tile" onClick={() => zoom(v)} aria-label={'放大 ' + v.title}>
                <Poster v={v} />
                <span className="expand">
                  <IconArrowsMaximize size={14} />
                </span>
              </button>
              <div className="tilebody">
                <button className="asset-name" onClick={() => go('review', v.id)}>
                  <small>
                    <span className={'x-tag '+(v.pending?'pending':goalFor(v))}>{v.channel||'视频号'}</span> {v.pending?'待判断 · ':goalFor(v) === 'natural' ? '自然流 · ' : '投流 · '}
                    {v.modeDemo ? '示例 · ' : ''}
                    {dateShort(v.published)} 发布
                  </small>
                  <h3>{v.title}</h3>
                  <small>{v.owner}</small>
                </button>
                {rec ? (
                  <>
                    <div className="tileinfo">
                      <small>
                        {watchType[rec.type]} · {dateShort(rec.at.replace('T', ' '))}
                      </small>
                      <div className="metrics">
                        <div>
                          播放<b>{count(rec.vals.plays)}</b>
                        </div>
                        <div>
                          完播率<b>{per(rec.vals.finishRate)}</b>
                        </div>
                        <div>
                          均播<b>{showMetric('avgWatchSec', rec.vals.avgWatchSec)}</b>
                        </div>
                      </div>
                    </div>
                  </>
                ) : (
                  <div className="tileinfo">
                    <small>
                      {goalFor(v) === 'natural'
                        ? '待补作品数据'
                        : a !== v.totals
                          ? '已确认 · 单片日报'
                          : v.planUnknown
                            ? '待补投流数据'
                            : '海豚加热 · 素材累计'}
                    </small>
                    <div className="metrics">
                      <div>
                        {goalFor(v) === 'natural' ? '播放' : '浏览'}
                        <b>{count(a.views)}</b>
                      </div>
                      <div>
                        {a.spend != null && a !== v.totals ? '消耗' : '转发'}
                        <b>{a.spend != null && a !== v.totals ? money(a.spend) : count(a.shares)}</b>
                      </div>
                      <div>
                        {a.adds != null && a !== v.totals ? '添加' : '关注'}
                        <b>{count(a !== v.totals ? (a.adds ?? a.follows) : a.follows)}</b>
                      </div>
                    </div>
                  </div>
                )}
                <div className="tilebottom">
                  {linked&&<a className="link" href={routeFor(linked.source.key,linked.row.originKey,day,'video')}>海豚来源</a>}
                  {!v.modeDemo && (
                    <button className="link muted" onClick={() => location.hash='#dossier/'+v.cardId+'/data'}>
                      <IconPlus size={14} />
                      {hasData(v) ? '更新数据' : '补数据'}
                    </button>
                  )}
                  {v.url && <a className="link muted" href={v.url} target="_blank" rel="noopener noreferrer">原帖 ↗</a>}
                  <button onClick={() => go('review', v.id)} className="link">
                    复盘
                    <IconChevronRight size={14} />
                  </button>
                </div>
              </div>
            </article>
          )
        })}
      </div>
      {!pool.length && (
        <div className="empty">
          <h3>{!q&&!account&&scope==='pending'?'新发布都已完成判断':!q&&!account&&scope==='missing'?'没有需要补数据的新发布':'没有符合条件的视频'}</h3>
          {scope === 'captured' && !hasCount ? (
            <button className="link" onClick={() => upload()}>
              补充第一条数据
            </button>
          ) : (
            <button
              className="link"
              onClick={() => {
                owner('')
                search('')
                filter('all')
              }}
            >
              清除筛选
            </button>
          )}
        </div>
      )}
      <p className="endnote">同一个作品发到两个平台，分别查看各自的表现。</p></>}
    </>
  )
}
function Export({ payload, close, toast }) {
  const ref = useRef()
  async function copy() {
    try {
      await navigator.clipboard.writeText(ref.current.value)
      close()
      toast('已复制')
    } catch {
      ref.current.focus()
      ref.current.select()
      ref.current.setAttribute('title', '文本已选中，按 Ctrl + C 复制')
    }
  }
  function download() {
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([ref.current.value], { type: 'text/plain;charset=utf-8' }))
    a.download = '新媒体-' + payload.title + '.txt'
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 1000)
  }
  return (
    <Modal title={payload.title} close={close}>
      <div className="export">
        {payload.title==='外部写稿参考' && <p className="x-export-note">仅生成本地文本。可先删改内部信息，确认后自行复制给外部工具。</p>}
        <textarea readOnly={payload.title!=='外部写稿参考'} ref={ref} aria-label="摘要内容" defaultValue={payload.text} />
        <div>
          <button className="btn" onClick={download}>
            <IconDownload size={16} />
            下载文本
          </button>
          <button className="btn dark" onClick={copy}>
            <IconCopy size={16} />
            复制
          </button>
        </div>
      </div>
    </Modal>
  )
}
function Studio({snapshot,reload}) {
  const {db,viewer:me}=snapshot
  const [tab,collection,section,...parts]=location.hash.slice(1).split('/')
  const [modal,show]=useState(null), [status,say]=useState('')
  const restored=['ads','video'].includes(tab)&&/^20\d\d-\d\d-\d\d$/.test(collection)
  const [day,pickDay]=useState(()=>restored?collection:dayCN()),[account,select]=useState(()=>restored?[section,...parts].join('/'):'')
  const page={tab:tab||'ads',section,collection,demo:false}
  const close=()=>show(null)
  const toast=text=>{say(text);setTimeout(()=>say(''),3000)}
  const report=(title,text)=>show({type:'report',title,text})
  const zoom=v=>show({type:'zoom',v})
  const upload=(id,mode)=>show({type:'upload',id,mode})
  const {paid}=daily(snapshot,day,account)
  const go=(target,id,demo,iteration,goal)=>{
    const v=(tab==='ads'?[...paid,...lib]:lib).find(x=>String(x.id)===String(id))
    if(v?.observed){
      const sourceHref=routeFor(v.sourceKey,v.row.originKey,day)
      if(sourceHref){location.hash=sourceHref;return}
      return show({type:'upload',mode:'inspect',item:v})
    }
    if(target==='review'&&v?.cardId){
      const release=lib.find(x=>x.id===v.id)||lib.find(x=>x.cardId===v.cardId&&x.account===v.owner)
      location.hash=release?'#review/'+release.id+'/'+(goal||release.purpose||'natural'):'#dossier/'+v.cardId
    }
    else location.hash='#'+target
  }
  const reviewed=byId(collection)||lib[0]
  const props={snapshot,reload,go,report,zoom,upload,toast,day,pickDay,account,select,obs:snapshot.metrics??[]}
  return (<>
      <MediaNav db={db} me={me} active={page.tab==='haitun'?'ads':page.tab} demo={page.demo} />
      <main className="wrap" key={me.id}>
        {page.tab === 'haitun' ? (
          <HaitunArchive snapshot={snapshot} hash={location.hash} openCheck={item=>{
            select(scopeKey(item.sourceKey));pickDay(item.observation.day);show({type:'upload',mode:'inspect',item})
          }}/>
        ) : page.tab === 'knowledge' ? (
          <Knowledge key={page.collection} me={me} page={page} go={go} report={report} />
        ) : page.tab === 'ads' ? (
          <Ads {...props} />
        ) : page.tab === 'video' ? (
          <Videos {...props} />
        ) : reviewed?(
          <Review key={reviewed.id} {...props} v={reviewed} goal={section==='paid'?'paid':section==='natural'||section==='organic'?'natural':goalFor(reviewed)}/>
        ) : (
          <div className="live-empty">作品发布并登记回执后，就能开始复盘。</div>
        )}
      </main>

      {modal?.type === 'report' && <Export payload={modal} close={close} toast={toast} />}
      {modal?.type === 'upload' && <FetchPanel {...props} {...modal} Modal={Modal} close={close} reload={reload}/>}
      {modal?.type === 'zoom' && (
        <Modal title="视频封面" close={close}>
          <div className="zoom">
            <Poster v={modal.v} />
            <b>{modal.v.title}</b>
            <small>
              {modal.v.owner} · {modal.v.published} 发布
            </small>
          </div>
        </Modal>
      )}
      {status && (
        <div role="status" className="toast">
          {status}
        </div>
      )}
    </>
  )
}
if(!location.hash&&location.pathname==='/media/ads') history.replaceState(null,'','#ads')
const shell = createRoot(document.getElementById('root'))
function Application(){
  const [snapshot,paint]=useState(null),[error,warn]=useState('')
  const [hash,route]=useState(location.hash)
  async function ensure(id){
    const s=await detail(id)
    applyReports(s)
    paint({...s})
  }
  async function reload(){
    const s=await refresh()
    if(!s)return
    s.reload=reload
    applyReports(s)
    const selected=new URLSearchParams(location.hash.split('?')[1]).get('card')||location.hash.match(/^#dossier\/([\w-]+)/)?.[1]
    if(selected&&s.db.cards.some(x=>x.id===selected))await detail(selected)
    paint({...s});warn('')
    void enrich(s,paint)
  }
  useEffect(()=>{
    const change=()=>{route(location.hash);window.scrollTo(0,0)}
    const resume=e=>{if(e.persisted)location.reload()}
    window.addEventListener('pageshow',resume)
    window.addEventListener('hashchange',change)
    reload().catch(e=>warn(e.message))
    return ()=>{window.removeEventListener('hashchange',change);window.removeEventListener('pageshow',resume)}
  },[])
  if(error)return <main className="live-empty">{error} <button onClick={()=>location.reload()}>重新加载</button></main>
  if(!snapshot)return <div className="live-empty">正在读取工作台…</div>
  if(snapshot.onboardingPending){
    const info=snapshot.me||{}
    const links=info.officeLinks||{sales:false,boss:false,bossBoard:false}
    const o=document.querySelector('meta[name="office-origin"]')?.content||''
    return <main className="live-empty" style={{maxWidth:560,margin:'64px auto',textAlign:'left',lineHeight:1.7}}>
      <h2 style={{marginBottom:8}}>欢迎进入新媒体工作台</h2>
      <p>你的账号（{info.displayName||info.personId}）已通过新媒体入口准入，当前尚未分配具体业务岗位（拍摄 / 剪辑 / 运营 / 投手），暂无业务和财务数据权限。</p>
      <p>{info.canManageGrants?'你具备准入管理权限，可先通过管理接口或请系统管理员配置具体业务岗位与账号范围。':'请联系主管或超级管理员为你分配业务岗位，分配完成后点击下方按钮刷新即可进入。'}</p>
      <div style={{display:'flex',gap:10,flexWrap:'wrap',marginTop:16}}>
        <button className="btn" onClick={()=>location.reload()}>刷新权限</button>
        {links.sales&&<button className="btn" onClick={()=>location.assign(o+'/?sales-entry=workbench')}>切换到销售工作台</button>}
        {(links.boss||links.bossBoard)&&<button className="btn" onClick={()=>location.assign(o+'/boss-board')}>切换到老板看板</button>}
        <button className="btn" onClick={()=>location.assign(o?'/media/logout':'/office-logout')}>退出登录</button>
      </div>
    </main>
  }
  const me=snapshot.viewer
  const canMake=productionAccess(me), canAds=canOperate(me)
  const dossier=hash.match(/^#dossier\/([\w-]+)(?:\/(?:data|remake|archive))?$/)
  const book=hash.startsWith('#knowledge')&&(canAds||canWrite(me))
  const ops=canAds && (/^#(ads|video|review|haitun)(\/|$)/.test(hash)||!hash&&location.pathname==='/media/ads'||!canMake&&!hash.startsWith('#make?'))
  const production=!dossier&&!book&&!ops
  document.getElementById('ops-theme').disabled=production||!!dossier
  document.getElementById('production-theme').disabled=!production
  lib=published().map(v=>({...v,...snapshot.releaseStats?.[v.id]}))
  if(dossier)return <Dossier key={hash} id={dossier[1]} snapshot={snapshot} ensure={ensure} reload={reload}/>
  if(production)return <AppRoot key={hash} snapshot={snapshot} reload={reload} ensure={ensure}/>
  document.title='新媒体 · 运营投手工作台'
  return <Studio key={hash} snapshot={snapshot} reload={reload}/>
}
const old=new URLSearchParams(location.hash.slice(1))
if(location.hash.startsWith('#video=')){
  const id=old.get('video')
  history.replaceState(null,'','#make?'+new URLSearchParams({page:'board',card:/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(id)&&old.getAll('video').length===1?id:'unavailable'}))
}
else if(!location.hash&&location.pathname==='/media/studio')history.replaceState(null,'','#make?page=board')
else if(!location.hash&&location.pathname==='/media/rules')history.replaceState(null,'','#make?page=rules')
shell.render(<Application/>)
export {Modal,TabSet,lib,byId,dataFor,watchType,showMetric,dateShort,time,money,count,percent,readTime}
