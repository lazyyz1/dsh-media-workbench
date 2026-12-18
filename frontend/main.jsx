import {DossierMount} from './单片档案/Mount'
import {url as dossierURL} from './单片档案/record.mjs'
import { scanCapture } from './screen'
import { AppRoot } from './拍剪联调/main.tsx'
import { mediaFile, previewSource } from './拍剪联调/media'
import { makeURL, published, goalFor, ns, names } from './bridge'
import { readAd, adLabels, moneyKeys, isAd } from './ad-reader.mjs'
import { refresh } from './knowledge'
import { storeLens,decideRelease } from './bridge'
import {RecentAds} from './NextFilm'
import {needsMetrics,needsDecision} from './followUp.mjs'
import {AdChart,WorkInbox,TakeSnapshot,StatusBar} from './FlowUI'
import { Review } from './Journey.jsx'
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

const { lib, stats, earlier } = DATA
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
const slot = 'xsj-media-rev13/'
const timelineDate = '2026/12/17'
const today = stats.daily
const pageId = () => {
  const [tab, id, variant = '', iteration = ''] = location.hash.slice(1).split('/')
  return {
    section: variant,
    collection: id,
    exportBrief: tab==='knowledge'&&iteration==='brief',
    tab: ['video', 'review', 'knowledge'].includes(tab) ? tab : 'ads',
    id: byId(id)?.id || 6,
    demo: tab === 'knowledge' ? id === 'demo' : variant.endsWith('demo') || !!byId(id)?.modeDemo,
    goal: variant.startsWith('organic')
      ? 'natural'
      : variant.startsWith('paid')
        ? 'paid'
        : goalFor(byId(id) || byId(6)),
    iteration,
  }
}
function refreshMaterials() {
  const more = published()
  lib.splice(8, lib.length - 8, ...more)
  shots.splice(
    8,
    shots.length - 8,
    ...more.map((v) => ({
      id: v.id,
      title: v.title,
      release: { name: v.owner, title: v.title },
      channel: v.channel,
    })),
  )
}
const docs = ['投流数据', '视频数据', '作品复盘']
const shots = lib.map((v) => ({
  id: v.id,
  title: v.title,
  release: { name: v.owner, title: v.title },
  channel: '视频号',
}))
for (const v of lib) {
  v.src = URL.createObjectURL(
    new Blob([Uint8Array.from(atob(v.cover), (x) => x.charCodeAt(0))], { type: 'image/jpeg' }),
  )
  delete v.cover
}
const paid = lib.filter((v) => v.daily).sort((a, b) => b.daily.spend - a.daily.spend)
const records = () => {
  try {
    return JSON.parse(localStorage.getItem(slot + 'snapshots') || '[]')
  } catch {
    return []
  }
}
const reviewKey = (v) => slot + 'review/' + v.published + '-' + v.id
const dataFor = (v, obs) => obs.filter((x) => x.id === v.id).sort((a, b) => b.at.localeCompare(a.at))
const noteFor = (v) => {
  try {
    return JSON.parse(localStorage.getItem(reviewKey(v)) || '{}')
  } catch {
    return {}
  }
}
const readTime = '12 月 17 日 14:22'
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
function chooseFocus(v) {
  const a = v.daily
  if (!a)
    return {
      line: '当日投放表没有这条记录',
      body:
        '这条视频的历史计划中，' +
        v.details.length +
        ' 个计划有 ' +
        v.approved +
        ' 个过审。尚无当日消耗数据。',
      action: '核对这条视频的审核与起投时间，不把缺少数据当成内容表现差。',
      title: '核对投放记录',
    }
  if (a.visitors === 0)
    return {
      line: '有浏览，还没有人点组件',
      body:
        count(a.views) + ' 次浏览，' + a.shares + ' 次转发。记录的消耗为 ' + money(a.spend) + '，样本还少。',
      action: '确认视频是否挂对了组件，检查口播和页面提示能否让观众找到入口。',
      title: '检查组件入口',
    }
  if (a.adds === 0)
    return {
      line: '有点击，尚未记录添加',
      body: a.visitors + ' 人点击了组件。',
      action: '先核对从组件进入到添加的步骤是否可用。',
      title: '检查添加路径',
    }
  if (a.visitors >= 10 && a.adds === 1)
    return {
      line: a.visitors + ' 人点击组件，平台记录 1 人添加',
      body:
        '每位点击者成本 ' +
        money(Math.round(a.spend / a.visitors)) +
        '，点击后添加比例 ' +
        percent(a.adds, a.visitors) +
        '。仅有一次添加，暂时不能判断是内容还是承接环节的问题。',
      action: '先走一遍组件到添加页的路径，核对视频里承诺的内容和落地页是否一致。',
      title: '检查添加路径',
    }
  return {
    line: a.visitors + ' 人点击组件，平台记录 ' + a.adds + ' 人添加',
    body: '每人添加成本 ' + money(a.cost) + '。还缺少销售反馈，暂时不能判断客户是否精准。',
    action: '请销售核对这批联系人的实际需求，先确认是否为目标客户，再决定是否复用选题。',
    title: '核对客户质量',
  }
}
const focus = paid.filter((v) => v.daily.adds).sort((a, b) => b.daily.cost - a.daily.cost)[0]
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
      {n}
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
function dailyText() {
  return [
    '视频号投流简报 · ' + readTime + ' 数据',
    '消耗 ' + money(today.spend) + '，平台添加 ' + today.adds + ' 人，每人 ' + money(today.cost) + '。',
    '与 14:08 的累计值相比，多消耗 ' +
      money(today.spend - earlier.spend) +
      '，多记录 ' +
      (today.adds - earlier.adds) +
      ' 人添加。',
    '',
    ...paid.map(
      (v) =>
        '《' +
        v.title +
        '》 ' +
        v.owner +
        ' · ' +
        money(v.daily.spend) +
        ' · ' +
        added(v.daily) +
        (v.daily.adds ? ' · 每人 ' + money(v.daily.cost) : ''),
    ),
    '',
    '下步关注《' + focus.title + '》',
    ' ' + chooseFocus(focus).action,
    '数据来自海豚智投，实际到店或咨询情况以销售反馈为准。',
  ].join('\n')
}
function Ads({ go, report, zoom, upload, obs }) {
  const [scope, setScope] = usePageState(null, 'ads.filter', 'all')
  const [order, sort] = usePageState(null, 'ads.order', 'leads')
  const captures = lib
    .map((v) => ({ v, rec: dataFor(v, obs).find((r) => r.type === 'ad') }))
    .filter((x) => x.rec && goalFor(x.v) === 'paid')
    .sort((a, b) => b.rec.at.localeCompare(a.rec.at))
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
            {timelineDate} · 14:22 <span>海豚智投 · 历史快照</span>
          </div>
        </div>
        <div className="ops-actions">
          <TakeSnapshot upload={upload}/>
          <button className="btn" onClick={() => report('当日简报', dailyText())}>
            <IconFileText size={17} />
            查看简报
          </button>
          <button className="btn primary" onClick={() => upload(undefined, 'ad')}>
            <IconPhotoPlus size={16} />
            截图复盘
          </button>
        </div>
      </div>
      <WorkInbox items={lib} go={go} obs={obs}/>
      <RecentAds rows={captures} go={go}/>
      {captures.length>0 && <div className="reel-caption">海豚历史日报 · {timelineDate} 14:22　不重复计入新补的单片记录</div>}
      <section className="numbers">
        <div className="statbox">
          {metric(
            '当日已花费',
            <Cost amount={today.spend} />,
            <Delta value={today.spend - earlier.spend} fn={money} />,
          )}
          {metric(
            '平台添加',
            <Gift num={today.adds} />,
            <Delta value={today.adds - earlier.adds} fn={count} after=" 人" />,
          )}
          {metric(
            '平均添加成本',
            <Cost amount={today.cost} />,
            <Delta value={today.cost - earlier.cost} fn={money} />,
          )}
          <div className="tick">
            <IconClock size={14} />
            新增为 14:08 之后的变化
          </div>
        </div>
        <div className="action-focus">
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
              {focus.daily.visitors} 人点击，{focus.daily.adds} 人添加
            </h2>
            <p>《{focus.title}》</p>
            <button className="link" onClick={() => go('review', focus.id, false, '', 'paid')}>
              查看单片复盘 <IconArrowRight size={15} />
            </button>
          </div>
        </div>
      </section>
      <AdChart rows={paid} go={go} />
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
            <button className="hero" aria-label={'放大封面 ' + v.title} onClick={() => zoom(v)}>
              <Poster v={v} cls="frost" />
              <Poster v={v} cls="centered" />
              <span className="expand">
                <IconArrowsMaximize size={14} />
              </span>
            </button>
            <button className="cardmain" onClick={() => go('review', v.id, false, '', 'paid')}>
              <small>{v.owner}</small>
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
                      {Array.from({ length: v.daily.adds }, (_, i) => (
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
                  复盘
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
          日报只看海豚智投当天的消耗和添加人数。平均添加成本 = 当日消耗 ÷ 添加人数。销售确认的有效客户另算。
        </p>
        <p>单片复盘展示该素材累计数据或最近补的截图，不能再加进当日合计。</p>
      </details>
    </>
  )
}

const prompts = {
  1: [
    '标题提到“案例复盘”，封面落在“案例沉淀闭环”。两处都没点明具体要解决哪一步。',
    '把开头换成“开完复盘会，第二天谁来改流程？”先展示一张隐去个人信息的改进清单，再讲方法。',
  ],
  2: [
    '标题面向校长，问题是企业引入 AI 前先理清哪些经营需求。',
    '先选招生、续班或排课中的一个环节。例如用“报名数上来了，为什么到访没变？”引出一个判断。',
  ],
  3: [
    '11:05 这次发布与 09:31 的标题相同，需要核实两个版本的开头。',
    '把同一份作业的两种 AI 提问放在第一屏，先展示孩子答题思路的差异，再说明提问方式。',
  ],
  4: [
    '封面讲教培机构增长，标题同时出现工具、流程和业务。可以验证更具体的业务场景。',
    '保留教培场景，用一条真实的试听跟进流程做演示。结尾明确告诉校长添加后能咨询哪个问题。',
  ],
  5: [
    '09:31 的封面提出“对玩 AI”，目前还没有有效的加热浏览样本。',
    '试着用家长的原话开头：“孩子让 AI 直接写作业，我该怎么问？”接着展示一次改写后的提问。',
  ],
  6: [
    '封面强调别跟风，标题提出“落地路径”。看原片时重点检查具体案例和添加引导是否讲的是同一件事。',
    '开场改为“校长开完周会，谁把问题落到人？”接着演示一条会议记录如何变成跟进任务，结尾只给一个明确的咨询入口。',
  ],
  7: [
    '封面讲作业与考试，标题讲家长如何引导。只有少量浏览，先不判断内容好坏。',
    '用一道错题开场，示范家长如何让孩子先解释原因，再请 AI 追问。只测试这一种开场改动。',
  ],
  8: [
    '“别瞎试”给了明确提醒。可以验证在前几秒直接交代第一个判断标准的效果。',
    '开场直接问“第一笔 AI 预算应该花在哪？”先演示一个校区工作流程，再解释为什么从这里开始。',
  ],
}
function ActionNote({ v, note, revise }) {
  const [observation, idea] = prompts[v.id]
  const used = note.next?.includes(idea)
  return (
    <div className="suggestion">
      <div className="heading">
        <b>下条怎么拍</b>
        <button
          className="link"
          disabled={used}
          onClick={() => revise('next', note.next?.trim() ? note.next.trim() + '\n' + idea : idea)}
        >
          {used ? (
            <>
              <IconCheck size={14} />
              已记下
            </>
          ) : (
            <>
              <IconPlus size={14} />
              写进笔记
            </>
          )}
        </button>
      </div>
      <p>{idea}</p>
      <details>
        <summary>为什么这样建议</summary>
        <p>{observation}</p>
        <small>基于标题与封面的编辑建议，需用原片和后续数据验证。</small>
      </details>
    </div>
  )
}
function Videos({ go, obs, upload, zoom,toast }) {
  const [,repaint]=useState(0)
  async function assign(v,k) {
    try {await decideRelease(v,k); if(scope==='pending'&&!lib.some(x=>x.pending))filter('all');repaint(n=>n+1);toast(v.channel+' · '+(k==='paid'?'已列入投流跟进，实际投放请前往海豚':'已标为自然流'))}
    catch(e){toast(e.message)}
  }
  const [q, search] = usePageState(null, 'videos.q', ''),
    [scope, filter] = usePageState(null, 'videos.type', 'all'),
    [account, owner] = usePageState(null, 'videos.ip', ''),
    [order, setOrder] = usePageState(null, 'videos.order', 'latest')
  useEffect(()=>{
    const next=sessionStorage.getItem('xsj.inboxNext')
    if(next==='pending'||next==='missing'){
      sessionStorage.removeItem('xsj.inboxNext')
      filter(next);search('');owner('');setOrder('latest')
    }
  },[])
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
            已收录 {lib.length} 条发布记录
            <span>{hasCount + ' 条已补截图或指标'}</span>
          </div>
        </div>
        <button className="btn primary" onClick={() => upload()}>
          <IconPhotoPlus size={17} />
          截图复盘
        </button>
      </div>

      <StatusBar selected={scope} items={lib} obs={obs} pick={(k)=>{filter(k);search('');owner('')}}/>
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
                {v.pending ? <div className="x-select"><button onClick={()=>assign(v,'natural')}>自然流</button><button onClick={()=>assign(v,'paid')}>投流跟进</button></div> : rec ? (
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
                        ? '待补作品截图'
                        : a !== v.totals
                          ? '海豚截图 · 单条素材'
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
                  {!v.modeDemo && (
                    <button className="link muted" onClick={() => upload(v.id)}>
                      <IconPlus size={14} />
                      {hasData(v) ? '更新截图' : '补截图'}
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
      <p className="endnote">同一个作品发到两个平台，分别查看各自的表现。</p>
    </>
  )
}
function PlayArea({ v, videoRef, attach, zoom }) {
  const [local, bind] = useState(null),
    [drag, hover] = useState(false),
    [warn, setWarn] = useState('')
  const picker = useRef(null)
  useEffect(() => {
    if (!v.media) return
    let active = true
    if (v.media.startsWith('file:'))
      mediaFile(v.media)
        .then((f) => {
          if (active && f) bind(URL.createObjectURL(f))
        })
        .catch(() => {})
    else {
      const src = previewSource(v.media)
      if (src && src.startsWith('blob:')) bind(src)
    }
    return () => {
      active = false
    }
  }, [v.media])
  useEffect(
    () => () => {
      if (local && (!v.media || v.media.startsWith('file:') || previewSource(v.media) !== local))
        URL.revokeObjectURL(local)
    },
    [local],
  )
  function set(f) {
    if (!f) return
    if (!/^video\//.test(f.type)) {
      setWarn('请选择可播放的视频文件')
      return
    }
    setWarn('')
    bind(URL.createObjectURL(f))
  }
  return (
    <div
      className="playArea"
      onDrop={(e) => {
        e.preventDefault()
        hover(false)
        set(e.dataTransfer.files[0])
      }}
      onDragOver={(e) => {
        e.preventDefault()
        hover(true)
      }}
      onDragLeave={() => hover(false)}
    >
      <div className={'clip' + (drag ? ' dragging' : '')}>
        {local ? (
          <video
            key={local}
            controls
            playsInline
            preload="metadata"
            ref={videoRef}
            src={local}
            onError={() => {
              bind(null)
              setWarn('无法播放，请换用浏览器支持的 MP4')
            }}
          />
        ) : (
          <button aria-label="查看原始封面" className="clipcover" onClick={() => zoom(v)}>
            <Poster v={v} cls="frost" />
            <Poster v={v} cls="centered" />
            <span className="captionlabel">作品封面</span>
            <span className="expand">
              <IconArrowsMaximize size={17} />
            </span>
          </button>
        )}
        {drag && <span className="clipdrop">松开加载本机成片</span>}
      </div>
      <input
        type="file"
        hidden
        aria-label="选择本机成片"
        accept="video/*"
        ref={picker}
        onChange={(e) => {
          set(e.target.files[0])
          e.target.value = ''
        }}
      />
      <div className="clip-actions">
        <button className="btn" onClick={() => picker.current.click()}>
          <IconVideo size={17} />
          {local ? '更换视频' : '载入本机成片'}
        </button>
        {local && (
          <button className="btn dark" onClick={attach}>
            <IconPin size={15} />
            标记这一秒
          </button>
        )}
      </div>
      <small>
        {warn ||
          (local ? '视频只在本页播放。标记会暂停播放并记下时间。' : '拖入成片，暂停时可以记下修改意见。')}
      </small>
    </div>
  )
}
function Growth({ snapshots }) {
  const [k, choose] = useState(
    snapshots[0].vals.plays != null
      ? 'plays'
      : snapshots[0].vals.finishRate != null
        ? 'finishRate'
        : 'hold3s',
  )
  const vals = [...snapshots].reverse().filter((r) => r.type === snapshots[0]?.type && r.vals[k] != null)
  if (!snapshots.length) return null
  const allKeys = ['plays', 'finishRate', 'hold3s'].filter((field) =>
    snapshots.some((s) => s.type === snapshots[0].type && s.vals[field] != null),
  )
  if (!allKeys.length) return null
  const last = vals.at(-1),
    prev = vals.at(-2)
  if (!last || vals.length < 2)
    return (
      <div className="trackrow">
        {allKeys.length > 1 && (
          <TabSet items={allKeys.map((f) => [f, labelKey[f]])} active={k} pick={choose} />
        )}
        <small>同一统计范围至少要有两个时间点，才显示变化。</small>
      </div>
    )
  const diff = last.vals[k] - prev.vals[k]
  const a = Date.parse(vals[0].at),
    b = Date.parse(last.at)
  const top = Math.max(1, ...vals.map((o) => o.vals[k]))
  const dx = (o) => 10 + ((Date.parse(o.at) - a) / Math.max(b - a, 1)) * 480
  const dy = (o) => 96 - (o.vals[k] / top) * 83
  return (
    <div className="growth">
      <div className="heading">
        <TabSet active={k} items={allKeys.map((f) => [f, labelKey[f]])} pick={choose} />
        <b>
          {diff > 0 ? '+' : ''}
          {Number(diff.toFixed(2))}
          {k !== 'plays'
            ? ' 个百分点'
            : prev.vals[k] > 0
              ? ' (' + (diff > 0 ? '+' : '') + percent(diff, prev.vals[k]) + ')'
              : ''}
        </b>
      </div>
      <svg viewBox="0 0 500 104" width="100%" aria-label="同口径历史变化" role="img">
        {[15, 55, 96].map((y) => (
          <path key={y} d={'M10 ' + y + 'H490'} stroke="#e5ebf0" strokeDasharray="4 4" />
        ))}
        <polyline
          fill="none"
          stroke="#1464cb"
          strokeWidth="2.4"
          points={vals.map((v) => dx(v) + ',' + dy(v)).join(' ')}
        />
        {vals.map((v) => (
          <circle key={v.at} cx={dx(v)} cy={dy(v)} r="3.5" fill="#fff" stroke="#1464cb" strokeWidth="2">
            <title>{v.at + ' ' + showMetric(k, v.vals[k])}</title>
          </circle>
        ))}
      </svg>
      <div className="heading">
        <small>{dateShort(vals[0].at.replace('T', ' '))}</small>
        <small>最近两次观测变化</small>
        <small>{dateShort(last.at.replace('T', ' '))}</small>
      </div>
    </div>
  )
}
function AddData({ id, close, commit, obs, initial, initialGoal, incoming }) {
  const [pick, setPick] = useState(id || ''),
    [goal, setGoal] = useState(initialGoal || goalFor(byId(id))),
    [kind, setKind] = useState(
      initial ||
        (initialGoal === 'natural' || (!initialGoal && goalFor(byId(id)) === 'natural') ? 'organic' : 'ad'),
    ),
    [at, setAt] = useState(() => {
      const d = new Date()
      return new Date(+d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
    })
  const [err, error] = useState(''),
    [msg, say] = useState(''),
    [busy, wait] = useState(false),
    [url, setUrl] = useState(''),
    [fields, write] = useState({}),
    [digest, setDigest] = useState(''),
    [warning, warn] = useState([]),
    [mode, change] = useState('image'),
    [text, type] = useState('')
  const file = useRef(),
    live = useRef(true)
  useEffect(
    () => () => {
      live.current = false
      window.xsjReader?.dispose()
    },
    [],
  )
  useEffect(
    () => () => {
      if (url) URL.revokeObjectURL(url)
    },
    [url],
  )
  const labels = kind === 'ad' ? adLabels : labelKey
  const recognized = Object.entries(labels).filter(
    ([k]) => fields[k] != null && String(fields[k]).trim() !== '',
  )
  const [edit, setEdit] = useState(false)
  const fieldValue = (k) =>
    (moneyKeys.includes(k) ? '¥' : '') +
    Number(fields[k]).toLocaleString(
      'zh-CN',
      moneyKeys.includes(k) ? { minimumFractionDigits: 2 } : undefined,
    ) +
    (rateKeys.includes(k) ? '%' : k === 'avgWatchSec' ? ' 秒' : '')

  const sourceWords = useRef(null)
  const [queue, setQueue] = useState([])
  function enqueue(files) {
    if (busy || !files.length) return
    if (files.length + queue.length > 12) return error('每批最多 12 张图片。')
    const [first, ...rest] = Array.from(files)
    setQueue([...rest, ...queue])
    load(first)
  }
  function advance() {
    if (!queue.length) return
    const [first, ...rest] = queue
    setQueue(rest)
    setPick(id || '')
    setGoal(initialGoal || goalFor(byId(id)))
    setKind(initial || 'ad')
    const now = new Date()
    setAt(new Date(+now - now.getTimezoneOffset() * 60000).toISOString().slice(0, 16))
    load(first, true)
  }
  useEffect(() => {
    if (incoming) enqueue(Array.isArray(incoming) ? incoming : [incoming])
  }, [])
  function choose(type) {
    setKind(type)
    write({})
    warn([])
    error('')
    say('')
    if (sourceWords.current) fill(sourceWords.current, type)
  }
  function fill(doc, type) {
    const result = type === 'ad' ? doc.ad : doc.video
    setEdit(false)
    write(result.fields)
    warn(result.weak)
    const n = Object.keys(result.fields).length
    say(n ? '已识别 ' + n + ' 项，请核对数字与作品。' : '没有读到对应指标，可切换截图类型或手动补充。')
  }
  function ingest(words, sha, raw = '', queued = false) {
    const res = reader.parse(words, shots)
    setDigest(sha || '')
    const doc = { ad: readAd(words, raw), video: res }
    if (raw && doc.ad.fields.totalPlays != null && !isAd(doc.ad.fields))
      doc.video.fields.plays = doc.ad.fields.totalPlays
    sourceWords.current = doc
    const matched = byId(res.probable)
    const match = matched && !matched.modeDemo ? matched : null
    const selected = id ? byId(id) : match || (queued ? null : byId(pick))
    if (!id) setPick(match?.id || (queued ? '' : pick) || '')
    const proposed=id ? goal : selected ? goalFor(selected) : queued ? 'paid' : goal
    const g=isAd(doc.ad.fields) ? 'paid' : proposed
    setGoal(g)
    const k =
      g === 'natural' ? 'organic' : isAd(doc.ad.fields) ? 'ad' : Object.keys(res.fields).length ? 'all' : kind
    setKind(k)
    fill(doc, k)
    if (g!==proposed) say('识别到投流指标，已切换为投流视频。确认后仅更新这次发布。')
    if (id && match && match.id !== id) {
      setPick('')
      say('截图标题与所选作品不同，请确认发布平台和时间。')
    }
  }
  async function load(f, queued = false) {
    if (!f || busy) return
    if (!/^image\/(png|jpeg|webp)$/.test(f.type) || f.size > 15 * 1024 * 1024) {
      sourceWords.current = null
      setUrl('')
      setDigest('')
      write({})
      return error('请选择 15 MB 以内的 PNG、JPG 或 WebP 图片。')
    }
    error('')
    say('')
    change('image')
    sourceWords.current = null
    type('')
    wait(true)
    write({})
    setDigest('')
    setUrl(URL.createObjectURL(f))
    try {
      const res = await scanCapture(f, goal === 'paid')
      if (live.current) ingest(res.words, res.hash, '', queued)
    } catch {
      if (live.current) error('本机识别暂不可用，可粘贴后台文字或手动补充。')
    } finally {
      if (live.current) wait(false)
    }
  }
  useEffect(() => {
    const paste = (e) => {
      if (e.clipboardData?.files?.length) {
        e.preventDefault()
        enqueue(e.clipboardData.files)
      }
    }
    window.addEventListener('paste', paste)
    return () => window.removeEventListener('paste', paste)
  })
  async function save(e) {
    e.preventDefault()
    error('')
    const v = byId(pick)
    if (!v) return error('请确认发布作品。同名作品按发布时间区分。')
    if (
      !at ||
      Date.parse(at) > Date.now() ||
      Date.parse(at) < Date.parse(v.published.replace(' ', 'T').slice(0, 16))
    )
      return error('请填写从视频发布到现在的时间。')
    if (goal === 'natural' && sourceWords.current && isAd(sourceWords.current.ad.fields))
      return error('请勿把投流数据记为自然流。')
    if (v.modeDemo) return error('示例发布不接收实际截图。')
    if (goal==='natural' && kind!=='organic') return error('请先核对作品后台来源')
    const vals = {}
    for (const [k, x] of Object.entries(fields)) {
      if (x == null || String(x).trim() === '') continue
      const n = Number(x)
      if (
        !Number.isFinite(n) ||
        n < 0 ||
        n > 1e11 ||
        (rateKeys.includes(k)
          ? n > 100
          : moneyKeys.includes(k)
            ? !/^\d+(\.\d{1,2})?$/.test(String(x))
            : k !== 'avgWatchSec' && !Number.isInteger(n))
      )
        return error('请检查' + labels[k] + '，金额最多两位小数，百分比填 0 至 100。')
      vals[k] = moneyKeys.includes(k) ? Math.round(n * 100) : n
    }
    if (!Object.keys(vals).length) return error('未识别到数据，请换一张清晰的截图。')
    if (
      kind === 'ad' &&
      vals.paidViews != null &&
      vals.totalPlays != null &&
      vals.paidViews > vals.totalPlays
    )
      return error('付费播放量比总播放量多，请检查两项是否来自同一组数据。')
    if (kind === 'ad' && vals.leads != null && vals.adds != null && vals.leads < vals.adds)
      return error('净客资超过总客资，请核对截图。')
    if (obs.some((r) => (digest && r.digest === digest) || (r.id === v.id && r.type === kind && r.at === at)))
      return error('已存在这张截图或同一时刻的记录。请勿重复添加。')
    if (busy) return
    wait(true)
    const ok = await commit({ id: v.id, at, type: kind, vals, digest, goal }, !!queue.length)
    if (!live.current) return
    wait(false)
    if (!ok) return error('未能保存，请刷新后核对作品或检查本机存储。')
    if (queue.length) advance()
  }
  return (
    <Modal title="截图复盘" wide close={close}>
      <form
        className="ingest smart-ingest"
        onSubmit={save}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault()
          enqueue(e.dataTransfer.files)
        }}
      >
        <div className="drop">
          <div className="modes">
            <button type="button" aria-pressed={mode === 'image'} onClick={() => change('image')}>
              截图识别
            </button>
            <button type="button" aria-pressed={mode === 'text'} onClick={() => change('text')}>
              粘贴文字
            </button>
          </div>
          <input
            hidden
            type="file"
            ref={file}
            aria-label="截图文件"
            multiple
            accept="image/jpeg,image/png,image/webp"
            onChange={(e) => {
              enqueue(e.target.files)
              e.target.value = ''
            }}
          />
          {mode === 'image' ? (
            <button type="button" disabled={busy} className="droparea" onClick={() => file.current.click()}>
              {url ? (
                <img src={url} alt="待核对截图" />
              ) : (
                <>
                  <IconPhotoPlus size={32} />
                  <b>拖入或选择单条作品截图</b>
                  <span>可直接粘贴，支持一次选择 12 张</span>
                </>
              )}
              {busy && <span className="busy">本机正在识别…</span>}
            </button>
          ) : (
            <>
              <textarea
                className="droptext"
                value={text}
                onChange={(e) => {
                  const t = e.target.value
                  type(t)
                  error('')
                  setUrl('')
                  ingest(reader.textWords(t), '', t)
                }}
                placeholder={
                  kind === 'ad'
                    ? '例如 消耗金额 480 组件点击人数 120 成功添加通讯录人数 12'
                    : '例如 播放量 12,660 完播率 31%'
                }
              />
              <button
                type="button"
                className="link"
                disabled={!text.trim() || busy}
                onClick={() => {
                  error('')
                  setUrl('')
                  ingest(reader.textWords(text), '', text)
                }}
              >
                识别文字
              </button>
            </>
          )}
          <small>原图只用于识别，不会保存。</small>
        </div>
        <div className="fill">
          <label>
            发布作品
            <select
              aria-label="发布作品"
              value={pick}
              disabled={busy}
              onChange={(e) => {
                const target = byId(e.target.value)
                setPick(target?.id || '')
                if (target) {
                  const g = sourceWords.current && isAd(sourceWords.current.ad.fields) ? 'paid' : goalFor(target)
                  setGoal(g)
                  choose(g === 'natural' ? 'organic' : kind === 'organic' ? 'all' : kind)
                }
              }}
            >
              <option value="">请选择视频</option>
              {lib
                .filter((v) => !v.modeDemo)
                .map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.channel || '视频号'} · {dateShort(v.published)} · {v.title} / {v.owner}
                  </option>
                ))}
            </select>
          </label>
          <div className="formtwo">
            <label>
              统计时间
              <input type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} />
            </label>
            <label>
              作品类型
              <select
                disabled={busy}
                aria-label="作品类型"
                value={goal}
                onChange={(e) => {
                  const g = e.target.value
                  setGoal(g)
                  choose(
                    g === 'natural'
                      ? 'organic'
                      : sourceWords.current && Object.keys(sourceWords.current.ad.fields).length
                        ? 'ad'
                        : 'all',
                  )
                }}
              >
                <option value="paid">投流视频</option>
                <option value="natural">自然流视频</option>
              </select>
            </label>
          </div>
          {goal === 'paid' && (
            <div className="modes">
              <button type="button" disabled={busy} aria-pressed={kind === 'ad'} onClick={() => choose('ad')}>
                海豚投流截图
              </button>
              <button
                type="button"
                disabled={busy}
                aria-pressed={kind === 'all'}
                onClick={() => choose('all')}
              >
                作品后台截图
              </button>
            </div>
          )}
          <small>
            {kind === 'ad'
              ? '请用一条视频的详情截图，金额填元。'
              : goal === 'natural'
                ? '只看这条视频的作品后台数据。'
                : '这里填作品后台显示的总数。'}
          </small>
          {recognized.length > 0 ? (
            <div className="identified">
              <b>已读到 {recognized.length} 项</b>
              <div className="readouts">
                {recognized.map(([k, label]) => (
                  <div key={k} className={warning.includes(k) ? 'uncertain' : ''}>
                    <span>{kind === 'ad' && k === 'adds' ? '净客资（成功添加）' : label}</span>
                    <strong>{fieldValue(k)}</strong>
                  </div>
                ))}
              </div>
              {kind === 'ad' &&
                fields.adds != null &&
                fields.adds !== '' &&
                fields.adds > 0 &&
                fields.spend != null &&
                fields.spend !== '' && (
                  <p>
                    每人获客成本 <b>{money(Math.round(Math.round(fields.spend * 100) / fields.adds))}</b>
                    {fields.paidViews > 0
                      ? ' · 每万次付费播放 ' + ((fields.adds * 10000) / fields.paidViews).toFixed(2) + ' 人'
                      : ''}
                  </p>
                )}
            </div>
          ) : (
            <div className="read-placeholder">
              {busy ? '正在读图…' : '放入截图或粘贴后台文字，这里会自动显示识别结果。'}
            </div>
          )}
          <button type="button" className="link fix-data" aria-expanded={edit} onClick={() => setEdit(!edit)}>
            {edit ? '收起修改' : recognized.length ? '有数字不对？修改一下' : '需要时手动补充'}{' '}
            <IconChevronDown size={14} />
          </button>
          <div className="inputmetrics" hidden={!edit}>
            {Object.entries(labels).map(([k, label]) => (
              <label className={warning.includes(k) ? 'weak' : ''} key={k}>
                {label}
                {moneyKeys.includes(k) ? ' (元)' : ''}
                {rateKeys.includes(k) ? ' %' : k === 'avgWatchSec' ? ' (秒)' : ''}
                <input
                  type="number"
                  aria-label={label}
                  min={0}
                  step="any"
                  placeholder="—"
                  disabled={busy}
                  value={fields[k] ?? ''}
                  onChange={(e) => {
                    write({ ...fields, [k]: e.target.value })
                    warn(warning.filter((x) => x !== k))
                  }}
                />
              </label>
            ))}
          </div>
          <small>
            {msg?.includes('不同') || !recognized.length ? msg : ''}
            {warning.length ? '橙色数字请对照原图看一下。' : ''}
          </small>
          {err && (
            <p className="warning" role="alert">
              {err}
            </p>
          )}
          <button className="btn dark" disabled={busy || !recognized.length}>
            {queue.length ? '确认并继续 · 余 ' + queue.length + ' 张' : '确认并复盘'}
          </button>
          {queue.length > 0 && (
            <button disabled={busy} className="link" type="button" onClick={advance}>
              跳过这张
            </button>
          )}
        </div>
      </form>
    </Modal>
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
function Studio() {
  const [{ db, me }, identity] = useState(userContext)
  const [origin, remember] = useState('ads')
  const [page, setPage] = useState(pageId),
    [modal, open] = useState(null),
    [obs, reload] = useState(records),
    [status, setStatus] = useState(''),
    timer = useRef()
  const go = (tab, id = page.id, demo = false, iteration = '', goal) => {
    const v = byId(id) || byId(6)
    const purpose = goal || (page.tab === 'review' && page.id === id ? page.goal : goalFor(v))
    demo = demo || !!v.modeDemo
    if (tab === 'review' && page.tab !== 'review') remember(page.tab)
    const target =
      tab === 'review'
        ? 'review/' +
          id +
          '/' +
          (purpose === 'natural' ? 'organic' : 'paid') +
          (demo ? '-demo' : '') +
          (iteration ? '/' + iteration : '')
        : tab
    location.hash = target
    setPage({ tab, id, demo, iteration, goal: purpose })
    window.scrollTo(0, 0)
  }
  useEffect(() => {
    const onHash = () => {
      if (location.hash.startsWith('#make?') || location.hash===dossierURL) return
      clearTimeout(timer.current)
      setStatus('')
      identity(userContext())
      setPage(pageId())
      open(null)
      window.scrollTo(0, 0)
    }
    const onStore = () => {
      refreshMaterials()
      reload(records())
      setPage(pageId())
    }
    window.addEventListener('hashchange', onHash)
    window.addEventListener('media-user', onHash)
    window.addEventListener('storage', onStore)
    return () => {
      window.removeEventListener('hashchange', onHash)
      window.removeEventListener('media-user', onHash)
      window.removeEventListener('storage', onStore)
    }
  }, [])
  const toast = (text) => {
    setStatus(text)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setStatus(''), 2200)
  }
  const upload = (id, kind, incoming) =>
      open({
        type: 'upload',
        id,
        initial: kind,
        initialGoal: id === page.id && page.tab === 'review' ? page.goal : undefined,
        incoming,
      }),
    report = (title, text) => open({ type: 'report', title, text }),
    zoom = (v) => open({ type: 'zoom', v }),
    close = () => open(null)
  const props = { go, upload, report, zoom, obs, toast, origin, canDraft: !!me && canWrite(me) }
  const allowed = me && (canOperate(me) || (page.tab === 'knowledge' && canWrite(me)))
  useEffect(() => {
    if (!allowed) {
      location.hash = me ? destination(me, 'make') : makeURL('ops')
    } else
      document.title =
        { knowledge: '知识库', ads: '投流数据', video: '视频数据', review: '作品复盘' }[page.tab] +
        ' · 鑫世界新媒体'
  }, [page.tab, me?.id, allowed])
  useEffect(() => {
    const paste = (e) => {
      const file = e.clipboardData?.files?.[0]
      if (
        !file ||
        page.tab === 'knowledge' ||
        modal ||
        document.querySelector('dialog[open]') ||
        (page.demo && page.tab === 'review') ||
        !file.type.startsWith('image/')
      )
        return
      e.preventDefault()
      upload(
        page.tab === 'review' ? page.id : undefined,
        page.tab === 'ads' ? 'ad' : undefined,
        Array.from(e.clipboardData.files),
      )
    }
    window.addEventListener('paste', paste)
    return () => window.removeEventListener('paste', paste)
  }, [page, modal])
  async function commit(rec, more = false) {
    try {
      const material=byId(rec.id)
      if(material.cardId && !material.modeDemo && material.purpose!==rec.goal) await decideRelease(material,rec.goal)
      const next = [...records(), rec]
      localStorage.setItem(slot + 'snapshots', JSON.stringify(next))
      reload(next)
      storeLens(byId(rec.id), rec.goal)
      if (more) return true
      close()
      go('review', rec.id, false, '', rec.goal)
      setStatus('')
      return true
    } catch {
      return false
    }
  }
  if (!allowed) return null
  return (
    <>
      <MediaNav db={db} me={me} active={page.tab} demo={page.demo} />
      <main className="wrap" key={me.id}>
        {page.tab === 'knowledge' ? (
          <Knowledge key={page.collection} me={me} page={page} go={go} report={report} />
        ) : page.tab === 'ads' ? (
          <Ads {...props} />
        ) : page.tab === 'video' ? (
          <Videos {...props} />
        ) : (
          <Review
            key={JSON.stringify([page.id, page.demo, page.iteration, page.goal])}
            goal={page.goal}
            v={byId(page.id)}
            demo={page.demo}
            iteration={page.iteration}
            {...props}
          />
        )}
      </main>

      {modal?.type === 'report' && <Export payload={modal} close={close} toast={toast} />}
      {modal?.type === 'upload' && <AddData {...modal} obs={obs} commit={commit} close={close} />}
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
if(!location.hash) history.replaceState(null,'',makeURL('boss',{page:'home'}))
const shell = createRoot(document.getElementById('root'))
let pageMode = null
function enter() {
  if(location.hash===dossierURL){
    pageMode='dossier'
    document.getElementById('ops-theme').disabled=true
    document.getElementById('production-theme').disabled=true
    shell.render(<DossierMount/>)
    window.scrollTo(0,0)
    return
  }
  const production = location.hash.startsWith('#make?')
  if (pageMode === production && !production) return
  pageMode = production
  document.getElementById('ops-theme').disabled = production
  document.getElementById('production-theme').disabled = !production
  if (production) {
    shell.render(<AppRoot key={location.hash} />)
  } else {
    refreshMaterials()
    document.title = '新媒体 · 运营投手工作台'
    shell.render(<Studio />)
  }
  window.scrollTo(0, 0)
}
Promise.all([refresh(false), refresh(true)]).finally(() => {
  window.addEventListener('hashchange', enter)
  enter()
})

export {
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
}
