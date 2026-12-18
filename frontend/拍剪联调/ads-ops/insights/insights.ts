import {
  master,
  receiptsFor,
  activeCard,
  type Card,
  type DB,
  type Receipt,
  type OrganicSnapshot,
  editor,
  name,
} from '../../model'
import { valid } from '../../PlanView'
import { type Days, type Item, yuan, count } from '../haitun'
import { type Lead, planRef, workRef } from '../trace'
import { cover, frameThumb } from '../../media'
export type Span = 'total' | '24h' | '72h' | '7d'
export const spans: Span[] = ['24h', '72h', '7d', 'total']
export const labels = { total: '最新', '24h': '24 小时', '72h': '72 小时', '7d': '7 天' }
export const fields = {
  plays: '播放量',
  finishRate: '完播率',
  hold3s: '3 秒留存率',
  avgWatchSec: '平均播放时长',
  likes: '点赞',
  comments: '评论',
  shares: '转发',
  saves: '收藏',
  newFollows: '新增关注',
}
export type Field = keyof typeof fields
export const names = Object.keys(fields) as Field[]
export type Values = Partial<Record<Field, number>>
export type Capture = Values & {
  receiptId: string
  window: Span
  observedAt: string
  source: string
  scope: 'total' | 'organic'
  key?: string
}
export const storePrefix = 'xsj-ops-observation-v1/'
export function localData(): Capture[] {
  try {
    return Object.keys(localStorage)
      .filter((k) => k.startsWith(storePrefix))
      .flatMap((k) => {
        try {
          const a: Capture = JSON.parse(localStorage.getItem(k) || 'null')
          return a?.receiptId &&
            Number.isFinite(Date.parse(a.observedAt)) &&
            spans.includes(a.window) &&
            Object.keys(fields).some((k) => Number.isFinite(a[k as Field]))
            ? [a]
            : []
        } catch {
          return []
        }
      })
  } catch {
    return []
  }
}
export const stamp = (s: string) =>
  s
    ? new Date(s).toLocaleString('zh-CN', {
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
        timeZone: 'Asia/Shanghai',
      })
    : '—'
export const pct = (v?: number) => (v == null ? '—' : +v.toFixed(1) + '%')
export const short = (n?: number) =>
  n == null ? '—' : n >= 10000 ? +(n / 10000).toFixed(2) + '万' : count(n)
export const val = (f: Field, n?: number) =>
  n == null ? '—' : f.includes('Rate') || f === 'hold3s' ? pct(n) : f === 'avgWatchSec' ? n + ' 秒' : count(n)
export function sum<T>(rows: T[], fn: (r: T) => number | undefined) {
  const xs = rows.map(fn).filter((n): n is number => n != null && Number.isFinite(n))
  return xs.length ? xs.reduce((a, b) => a + b, 0) : undefined
}
export function plansByDate(days: Days) {
  const map = new Map<string, Item>()
  for (const key of Object.keys(days).sort()) for (const r of days[key].plans || []) map.set(planRef(r), r)
  return [...map.values()]
}
export function adStats(plans: Item[]) {
  const spend = sum(plans, (x) => x.amount)
  const adds = plans.every((x) => x.adds != null) ? sum(plans, (x) => x.adds) : undefined
  const clicks = plans.every((x) => x.visitors != null) ? sum(plans, (x) => x.visitors) : undefined
  return { spend, adds, clicks, cost: adds && spend != null ? Math.round(spend / adds) : undefined }
}
export function videos(
  db: DB,
  days: Days,
  links: Record<string, string>,
  local: Capture[],
  sales: Lead[] | undefined,
  window: Span,
) {
  const plans = plansByDate(days)
  return db.cards
    .filter(activeCard)
    .flatMap((c) => {
      const clip = master(c)
      if (!clip) return []
      const releases = receiptsFor(c)
      return releases.map((r) => {
        const id = r.id || r.key
        const natural: Capture[] = db.media.organic
          .filter((o) => o.receiptId === id)
          .map((o: OrganicSnapshot) => ({ ...o, scope: 'organic' }))
        const records = [...natural, ...local.filter((o) => o.receiptId === id)].sort(
          (a, b) => Date.parse(b.observedAt) - Date.parse(a.observedAt),
        )
        const read = (s: Span) => records.find((x) => s === 'total' || x.window === s)
        const stat: Capture | undefined = read(window)
        const snapshots = spans.map((s) =>
          s === 'total' ? records.find((o) => o.window === 'total') : read(s),
        )
        const linked =
          r.platform === '视频号' && valid(c) && releases.filter((x) => x.platform === '视频号').length === 1
            ? plans.filter((p) => links[planRef(p)] === workRef(c))
            : []
        const leads = sales?.filter(
          (l) => l.bind?.card === c.id && l.bind.clip === clip.id && l.bind.account === r.account,
        )
        const engage =
          stat && [stat.likes, stat.shares, stat.comments].every((n) => n != null)
            ? stat.likes! + stat.shares! + stat.comments!
            : undefined
        return {
          id,
          card: c,
          clip,
          release: r,
          channel: r.platform,
          title: c.title,
          by: name(db, editor(c)),
          image: cover(c.thumb) || frameThumb(c.thumb),
          records,
          snapshots,
          stat,
          linked,
          ad: adStats(linked),
          leads,
          engage,
          window,
          example: c.id.startsWith('case-') || r.key === 'demo',
        }
      })
    })
    .sort((a, b) => Date.parse(b.release.at) - Date.parse(a.release.at))
}
export type Film = ReturnType<typeof videos>[number]
export const titleText = (c: Card, r: Receipt) =>
  [c.title, r.actualTitle, r.title, c.ip, r.name].filter(Boolean).join(' ')
export function compareText(a: Film, b?: Film) {
  const notes: string[] = []
  if (!a.stat) notes.push('还没有这个观察期的作品数据，补一张发布后台截图后再判断。')
  if (a.stat && b?.stat) {
    if (a.channel !== b.channel || a.release.account !== b.release.account)
      notes.push('两条作品的账号或平台不同，差异仅供参考。')
    if (a.stat.scope !== b.stat.scope || a.stat.window !== b.stat.window)
      notes.push('两份数据的统计范围或时间窗不同，先补齐相同口径再比较。')
    else {
      const diff = (key: 'finishRate' | 'hold3s', label: string) => {
        const x = a.stat?.[key],
          y = b.stat?.[key]
        if (x != null && y != null) {
          const gap = +(x - y).toFixed(1)
          notes.push(
            label +
              '比对照作品' +
              (gap === 0 ? '持平' : (gap > 0 ? '高 ' : '低 ') + Math.abs(gap) + ' 个百分点') +
              '。',
          )
        }
      }
      diff('hold3s', '3 秒留存率')
      diff('finishRate', '完播率')
      if (
        a.stat.plays != null &&
        b.stat.plays != null &&
        a.stat.plays > b.stat.plays &&
        a.stat.finishRate != null &&
        b.stat.finishRate != null &&
        a.stat.finishRate < b.stat.finishRate
      )
        notes.push('播放量更高，完播率却更低。先检查开头作出的承诺是否在中段兑现。')
    }
  } else if (a.stat)
    notes.push(
      '已记录 ' +
        count(a.stat.plays) +
        ' 次播放，完播率 ' +
        pct(a.stat.finishRate) +
        '。暂缺同一观察期的对照数据。',
    )
  if (a.ad.spend != null) {
    notes.push(
      '已关联 ' +
        a.linked.length +
        ' 个计划，累计消耗 ' +
        yuan(a.ad.spend) +
        '，平台添加 ' +
        count(a.ad.adds) +
        ' 人。',
    )
    if (a.ad.cost != null && b?.ad.cost != null)
      notes.push(
        '每人添加成本 ' +
          yuan(a.ad.cost) +
          '，对照作品 ' +
          yuan(b.ad.cost) +
          '。还需核对人群、目标和投放时长。',
      )
    if (!a.leads?.length) notes.push('缺少销售归因，暂不能判断客资质量。')
  }
  return notes
}
export function advice(a: Film, b?: Film) {
  const f = a.stat,
    g = b?.stat
  if (a.ad.clicks && a.ad.adds === 0)
    return ['检查转化引导', '已有点击，尚未带来平台添加。保持人群和预算不变，测试更具体的结尾引导。']
  if (!f) return ['补充作品数据', '先补充播放量和完播率，再对照相同发布时间窗的作品。']
  if (f && g && f.window === g.window && f.scope === g.scope) {
    if (f.hold3s != null && g.hold3s != null && f.hold3s < g.hold3s)
      return ['换一个开头', '试着在前三秒先给出结果，再交代背景。保留正文，比较首日 3 秒留存率。']
    if (f.finishRate != null && g.finishRate != null && f.finishRate < g.finishRate)
      return ['缩短铺垫', '保留原开头，把案例提前到第一段。对比同一账号的首日完播率。']
  }
  return ['验证内容结构', '保留开头与时长，换一个具体案例。下一条重点比较完播率和转发次数。']
}
