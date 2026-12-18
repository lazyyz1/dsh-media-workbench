import {BossPlan} from './SharedPlan'
import {DailyButton} from './CreativeLab'
import {NextFilm} from '../NextFilm'
import {IntakeStrip} from '../FlowUI'
import { NewTopic } from '../TopicStudio'
import { useState } from 'react'
import { IconUsers } from '@tabler/icons-react'
import {
  IconChevronDown,
  IconCheck,
  IconChevronRight,
  IconArrowRight,
  IconCalendar,
  IconMovie,
  IconLayoutKanban,
  IconChartBar,
  IconSettings,
  IconHistory,
  IconFileText,
  IconUpload,
  IconPlayerPlayFilled,
  IconCircleCheck,
  IconClipboardCheck,
} from '@tabler/icons-react'
import {
  type App,
  type Card,
  type Member,
  type DB,
  activeCard,
  master,
  stage,
  name,
  editor,
  mine,
  has,
  roughPending,
  latest,
  date,
  overdue,
  publishedAt,
  thisWeek,
  receiptsFor,
} from './model'
import { boardAccess, manages, productionAccess, capable } from './permissions'
import { cover } from './media'
import { readDays, avg, yuan, count, today, type Days } from './ads-ops/haitun'
import { useEffect } from 'react'

export const personas = [
  ['boss', '老板'],
  ['ops', '运营'],
  ['lin', '拍摄'],['shen','剪辑'],
  ['ye', '投手'],
]
export const roleName = (m: Member) =>
  m.boss
    ? '老板'
    : !productionAccess(m)
      ? '投手'
      : manages(m) || has(m, '交稿')
        ? '运营'
        : has(m, '剪辑') && has(m, '拍摄')
          ? '拍摄 / 剪辑'
          : has(m, '拍摄')
            ? '拍摄'
            : '剪辑'
export const landing = (m: Member) => (m.boss ? 'home' : !productionAccess(m) ? 'ops' : 'board')
type Nav = (page: string, id?: string, replace?: boolean, target?: string) => void
export function routes(m: Member) {
  const boss = !!m.boss,
    staff = productionAccess(m)
  const items: { page: string; text: string; icon: typeof IconMovie }[] = []
  if (boss) items.push({ page: 'home', text: '工作概览', icon: IconClipboardCheck })
  if (staff)
    items.push({ page: 'board', text: boss || manages(m) ? '制作管理' : has(m,'拍摄')&&!has(m,'剪辑')?'我的拍摄':has(m,'剪辑')&&!has(m,'拍摄')?'我的剪辑':'我的任务', icon: IconLayoutKanban })
  if (staff) items.push({ page: 'calendar', text: '拍剪排期', icon: IconCalendar })
  if (!staff && capable(m, '资金查看')) items.push({ page: 'ops', text: '投放工作台', icon: IconChartBar })
  items.push({ page: 'library', text: staff ? '作品库' : '作品复盘', icon: IconMovie })
  if (staff && capable(m, '资金查看')) items.push({ page: 'ops', text: '运营投手', icon: IconChartBar })
  if (!boss && capable(m, '投放操作')) items.push({ page: 'sources', text: '客资来源', icon: IconUsers })
  return items
}
export function readableTime(t?: string, full = false) {
  if (!t) return ''
  const time = new Date(t.replace(' ', 'T'))
  if (!Number.isFinite(time.getTime())) return t.slice(0, 10)
  return time.toLocaleDateString('zh-CN', {
    year: full ? 'numeric' : undefined,
    month: 'numeric',
    day: 'numeric',
  })
}
function ShortList({
  title,
  items,
  p,
  all,
  empty,
  open,
}: {
  open?: (id: string) => void
  title: string
  items: Card[]
  p: App
  all: () => void
  empty: string
}) {
  const isShoot = title === '拍摄安排'
  return (
    <section className="r-block">
      <div className="r-heading">
        <h2>{title}</h2>
        <button className="r-link" onClick={all}>
          {isShoot ? '日历' : '作品库'}
          <IconArrowRight size={15} />
        </button>
      </div>
      {!items.length && <p className="r-none">{empty}</p>}
      {items.slice(0, 3).map((c) => (
        <button key={c.id} className="mini-work" onClick={() => (open ? open(c.id) : p.open(c.id))}>
          {isShoot ? (
            <span className={'mini-time' + (!c.slot ? ' no-slot' : '')}>
              <b>{c.slot ? c.slot.slice(11, 16) : '待定'}</b>
              <small>{c.slot ? (c.slot.startsWith(date()) ? '今天' : readableTime(c.slot)) : '未排期'}</small>
            </span>
          ) : (
            <span className="mini-image">
              {cover(c.thumb) ? <img src={cover(c.thumb)} alt="" /> : <IconMovie size={20} />}
            </span>
          )}
          <span>
            <b>{c.title}</b>
            <small>
              {isShoot
                ? [name(p.db, c.worker) + ' 拍摄', c.place].filter(Boolean).join(' · ')
                : [
                    c.ip,
                    receiptsFor(c)
                      .map((r) => r.platform)
                      .join('、') || '已定稿',
                  ]
                    .filter(Boolean)
                    .join(' · ')}
            </small>
          </span>
          <IconChevronRight size={16} />
        </button>
      ))}
    </section>
  )
}
export function useDays() {
  const read = () => {
    try {
      return readDays()
    } catch {
      return {} as Days
    }
  }
  const [days, set] = useState<Days>(read)
  useEffect(() => {
    const sync = () => set(read())
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  }, [])
  return days
}
declare const DATA: {stats:{daily:{spend:number;adds:number;cost:number}}}
export function BossHome({ p, go, add, review }: { p: App; go: Nav; add: () => void; review: () => void }) {
  const stats = DATA.stats.daily
  const amount = (value: number) => '¥' + (value / 100).toFixed(2)
  const { me, db } = p,
    work = db.cards.filter(activeCard)
  const order = (c: Card) => (stage(c) === '待审片' ? 0 : stage(c) === '待审稿' ? 1 : 2)
  const required = work
    .filter((c) => mine(db, c, me) && !roughPending(c))
    .sort(
      (a, b) =>
        Number(b.urgent || overdue(b) || 0) - Number(a.urgent || overdue(a) || 0) || order(a) - order(b),
    )
  const rough = work.filter((c) => mine(db, c, me) && roughPending(c))
  const films = work
    .filter((c) => master(c) && stage(c) === '已发布')
    .sort((a, b) => publishedAt(b).localeCompare(publishedAt(a)))
  const queue = work
    .filter((c) => stage(c) === '待拍摄')
    .sort((a, b) => (a.slot || 'z').localeCompare(b.slot || 'z'))
  const countFinal = required.filter((c) => stage(c) === '待审片').length
  const list = [...required, ...rough]
  const month = new Date().toLocaleDateString('zh-CN', { month: 'long', day: 'numeric', weekday: 'long' })
  const kpis = [
    ['制作中', work.filter((c) => !master(c)).length, 'board'],
    ['待发布', work.filter((c) => stage(c) === '待发布').length, 'stock'],
    ['本周发布', work.filter((c) => thisWeek(c) && stage(c) === '已发布').length, 'week'],
  ] as const
  return (
    <main className="r-home">
      <div className="r-page-title">
        <div>
          <span className="r-date">{month}</span>
          <h1>
            {name(db, me.id)}，
            {new Date().getHours() < 12 ? '上午好' : new Date().getHours() < 18 ? '下午好' : '晚上好'}
          </h1>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          {boardAccess(me) && (
            <button className="btn" onClick={() => go('boss-board')}>
              <IconChartBar size={17} />
              部门看板
            </button>
          )}
          <button className="btn" onClick={()=>go('calendar','',false,'week')}><IconCalendar size={17}/>本周安排</button>
          <DailyButton p={p}/>
          <NewTopic p={p} />

        </div>
      </div>
      {has(me,'交稿')&&<IntakeStrip add={add} open={p.open} items={work}/>}
      <div className="r-home-grid">
        <div className="r-home-left">
          <section className="r-block">
            <div className="r-heading">
              <h2>
                我的审批{' '}
                <small>
                  {required.length} 项待办{rough.length ? ' · ' + rough.length + ' 条初剪可看' : ''}
                </small>
              </h2>
              {countFinal > 0 && (
                <button className="r-link" onClick={review}>
                  {countFinal>1?'连续审片 · '+countFinal:'开始审片'} <IconArrowRight size={15} />
                </button>
              )}
            </div>
            {!list.length && (
              <p className="r-none">
                <IconCircleCheck size={18} />
                暂无待审内容
              </p>
            )}
            {list.map((c) => {
              const v = latest(c),
                draft = roughPending(c),
                script = stage(c) === '待审稿'
              const text = draft ? '看初剪' : script ? '审稿' : stage(c) === '待审片' ? '审片' : '查看'
              return (
                <button
                  key={c.id}
                  className={'approval-row' + (draft ? ' optional' : '')}
                  onClick={() => p.open(c.id)}
                >
                  {script ? (
                    <span className="paper-thumb">
                      <IconFileText size={25} />
                    </span>
                  ) : (
                    <span className="review-thumb">
                      <img src={cover(c.thumb)} alt="" />
                      <IconPlayerPlayFilled size={17} />
                    </span>
                  )}
                  <span className="approval-copy">
                    <b>{c.title}</b>
                    <small>
                      {script
                        ? name(db, c.author) + ' 交稿 · 第 ' + c.revision + ' 稿'
                        : name(db, editor(c)) + ' · ' + (v?.kind || '') + ' V' + v?.rev}
                      {draft ? ' · 可选' : ''}
                    </small>
                  </span>
                  <span className="r-action">
                    {text}
                    <IconChevronRight size={15} />
                  </span>
                </button>
              )
            })}
          </section>
          <BossPlan p={p} go={go}/>
          <section className="r-block lab-launch">
           <div className="r-heading"><h2>创作分析</h2><button className="r-link" onClick={()=>go('library')}>全部成片 <IconArrowRight size={15}/></button></div>
           <div>{[['reserve','成片库存','看谁需要补拍'],['duration','制作耗时','看时间花在哪'],['comments','审片意见','找返修原因'],['lineage','创作关系','追踪二创效果']].map(([id,title,hint])=><button key={id} onClick={()=>go('library','',false,id)}><b>{title}</b><small>{hint}</small></button>)}</div>
          </section>
          <section className="r-block">
            <div className="r-heading">
              <h2>内容进度</h2>
              <button className="r-link" onClick={() => go('board')}>
                制作管理 <IconArrowRight size={15} />
              </button>
            </div>
            <div className="home-counts">
              {kpis.map(([k, val, t]) => (
                <button key={t} onClick={() => (t === 'board' ? go(t) : go('library', '', false, t))}>
                  <small>{k}</small>
                  <strong>
                    {val} <span>条</span>
                  </strong>
                </button>
              ))}
            </div>
          </section>
          <ShortList
            open={(id) => go('library', '', false, id)}
            title="最近发布"
            items={films}
            p={p}
            all={() => go('library', '', false, 'published')}
            empty="还没有已发布的作品"
          />
        </div>
        <div className="r-home-right">
          {capable(me,'资金查看')&&has(me,'交稿')&&<NextFilm db={db}/>}
          {capable(me, '资金查看') && (
            <section className="r-block results-mini">
              <div className="r-heading">
                <h2>视频号投放</h2>
                <button className="r-link" onClick={() => go('ops')}>
                  看效果 <IconArrowRight size={15} />
                </button>
              </div>
              {stats ? (
                <>
                  <small>海豚智投 · 12 月 17 日 14:22 快照</small>
                  <div className="r-amount">
                    <small>消耗金额</small>
                    <strong>{amount(stats.spend)}</strong>
                  </div>
                  <div className="r-pair">
                    <div>
                      <small>平台添加</small>
                      <b>{count(stats.adds)} 人</b>
                    </div>
                    <div>
                      <small>平均添加成本</small>
                      <b>{amount(stats.cost)}</b>
                    </div>
                  </div>
                </>
              ) : (
                <p className="r-none">等待海豚数据更新</p>
              )}
            </section>
          )}
          <ShortList title="拍摄安排" items={queue} p={p} all={() => go('calendar','',false,'week')} empty="暂无拍摄安排" />
        </div>
      </div>
    </main>
  )
}
