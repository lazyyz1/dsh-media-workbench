import {
  emptyMedia,
  type MediaData,
  type PublishPolicy,
  type PublishTask,
  type AssetGrant,
  type Capability,
  type Correction,
  type BusinessLine,
  type ScriptRevision,
} from './entities'
import { schedulableStock, taskFor, activeTasks, canPublishTask } from './publishing'
export * from './entities'
export {
  canPublishTask,
  finishedStock,
  schedulableStock,
  inProgressPublish,
  productionStage,
  publicationState,
  lifecycle,
} from './publishing'
import { parsePost } from '../cloudUtils'
export type TopicShot = { duration: string; visual: string; speech: string }
export type Video = { rev: number; seconds: number; title: string; source: string }
export type Comment = {
  doneBy?: string
  doneAt?: string
  reply?: string
  withdrawnAt?: string
  withdrawnBy?: string
  scope?: 'all' | 'time'
  cardId?: string
  clipId?: string
  authorId?: string
  created?: string
  id: string
  who: string
  time: string
  text: string
  at: number
  rev: number
  done: boolean
  frame?: string
  frameKey?: string
  frameSource?: string
  category?: string
}
export const uid = () =>
  crypto.randomUUID?.() || Date.now().toString(36) + Math.random().toString(36).slice(2)
export const date = (days = 0) => {
  const d = new Date()
  d.setDate(d.getDate() + days)
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, '0'),
    String(d.getDate()).padStart(2, '0'),
  ].join('-')
}
export const now = () => date() + 'T' + new Date().toTimeString().slice(0, 5)
export const stamp = () => now().replace('T', ' ')
export const timecode = (s: number) => clock(s) + '.' + String(Math.floor((s + 0.000001) * 10) % 10)
export const clock = (s: number) =>
  String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(Math.floor(s % 60)).padStart(2, '0')
export const fmt = (s: string) =>
  !s
    ? '时间待定'
    : (s.startsWith(date()) ? '今天' : s.startsWith(date(1)) ? '明天' : s.slice(5, 10)) +
      ' ' +
      s.slice(11, 16)
export const rights = ['交稿', '审稿', '拍摄', '剪辑', '审片', '发布', '管理'] as const
export type Right = (typeof rights)[number]
export type Member = {
  id: string
  name: string
  rights: Right[]
  capabilities?: Capability[]
  boss?: boolean
}
export type Channel = '视频号' | '抖音'
export type Account = {
  businessLine?: BusinessLine
  opsId?: string
  rule?: 'editor' | 'ops'
  ip?: string
  id: string
  channel: Channel
  name: string
  handle: string
  active: boolean
}
export type Clip = {
  scriptRevision?: number
  scriptMissing?: boolean
  returnKind?: '剪辑调整' | '方向调整'
  withdrawnBy?: string
  withdrawnAt?: string
  supersededBy?: string
  reviewedAt?: string
  id: string
  kind: '初剪' | '精剪'
  rev: number
  link: string
  file: string
  source: string
  when: string
  by: string
  notes: Comment[]
  decision?: '已看' | '需修改' | '通过'
  reason?: string
  reviewedBy?: string
}
export type PublishingStep = {
  account: string
  clip: string
  by: string
  at: string
  phase: '待回填' | '审核中'
}
export type Receipt = {
  intent?: 'paid'|'natural'|'pending'
  decisions?: {goal: 'paid'|'natural'; by:string; at:string}[]
  taskId?: string
  actualTitle?: string
  actualBody?: string
  contentSource?: 'link_parsed' | 'manual' | 'card_fallback'
  availability?: 'online' | 'removed' | 'unknown'
  corrections?: Correction[]
  id?: string
  clipId?: string
  correctedAt?: string
  correctedBy?: string
  correctionCount?: number
  confirmedAt?: string
  source?: 'operator'
  account: string
  url: string
  at: string
  by: string
  key: string
  title: string
  operator: string
  platform: Channel
  name: string
  revision: number
}
export type Script = {
  coverTitle?: string
  title: string
  body: string
  ip: string
  shots: TopicShot[]
  caption: string
  original?: string
}
export type Card = Script & {
  goal?: 'natural'|'paid'
  exampleOnly?:boolean
  loopKey?:string
  loop?:{goal?:'natural'|'paid';example:boolean;nonce:string;question:string;metric:string;action:string;from?:number;via:string;refs:Array<Record<string,unknown>>;createdAt:string;result?:unknown}
  businessLine: BusinessLine
  serialNo: string
  scriptVersions: ScriptRevision[]
  shootingRevision?: number
  publishTasks: PublishTask[]
  grants: AssetGrant[]
  parentClipId?: string
  requestId?: string
  restrictedRetro?: Card['retro']
  rowVersion?: number
  writerId?: string
  suggestedWorkerId?: string
  editSlot?: string
  due?: string
  urgent?: boolean
  canceled?: boolean
  cancelReason?: string
  canceledBy?: string
  canceledAt?: string
  rawPending?: boolean
  rawOwnerId?: string
  rawProvidedBy?: string
  rawProvidedAt?: string
  rawChangedAt?: string
  shootGroupId?: string
  adReady?: boolean
  complianceChecked?: boolean
  parentId?: string
  retro?: {
    tag?: '爆款' | '正常' | '待优化'
    note?: string
    metrics?: string
    updatedAt?: string
    updatedBy?: string
  }
  id: string
  author: string
  reviewer: string
  judge: string
  worker: string
  editor?: string
  publisher?: string
  approved: boolean
  rejected?: boolean
  feedback?: string
  revision: number
  previous?: Script
  slot: string
  place: string
  raw: string
  rawNote?: string
  footageMemo?: string
  acceptedBy?: string
  acceptedAt?: string
  linkIssue?: string
  clips: Clip[]
  targets: string[]
  publishing?: PublishingStep[]
  receipts: Receipt[]
  history: {
    actorId?: string
    type?: string
    change?: Record<string, unknown>
    who: string
    what: string
    when: string
  }[]
  thumb?: string
  visited?: boolean
}
export type DB = {
  media: MediaData
  schemaVersion?: number
  storeVersion?: number
  members: Member[]
  accounts: Account[]
  cards: Card[]
  defaults: {
    policy?: PublishPolicy
    policyVersion?: number
    editor?: string
    reviewer: string
    worker: string
    judge: string
    targets: string[]
  }
}
export const stages = ['待审稿', '待拍摄', '剪辑中', '待审片', '待发布', '已发布'] as const
export type Stage = (typeof stages)[number]
export const latest = (c: Card) => c.clips.at(-1)
export const editor = (c: Card) => c.editor || ''
export const awaitingCut = (c: Card) => !!c.raw && !c.clips.length && (!c.acceptedAt || c.acceptedBy !== editor(c))
// V2 adapter for pre-approval handoffs and existing single-owner integrations.
export const publisher = (c: Card) =>
  activeTasks(c).find((t) => t.status !== 'published')?.assigneeId || c.publisher || editor(c)
export const normalizeIP = (s?: string) => (s || '').normalize('NFKC').trim().toLowerCase()
export const matchesIP = (a: Account, c: Card) =>
  (!a.businessLine ||
    a.businessLine === 'unknown' ||
    c.businessLine === 'unknown' ||
    c.businessLine === a.businessLine) &&
  (!normalizeIP(a.ip) || normalizeIP(a.ip) === normalizeIP(c.ip))
export const defaultAccounts = (d: DB, c: Card) =>
  d.accounts.filter((a) => a.active && matchesIP(a, c) && c.targets.includes(a.id)).map((a) => a.id)
export const writer = (c: Card) => c.writerId || c.author
export const rawOwner = (c: Card) => c.rawOwnerId || c.worker || c.author
export const pendingRaw = (c: Card) => c.approved && !!c.rawPending && !c.raw
export const inactive = (c: Card) => !!(c.canceled || c.rejected)
export const activeCard = (c: Card) => !inactive(c)
export const nextRev = (c: Card) => Math.max(0, ...c.clips.map((v) => v.rev)) + 1
export const liveNotes = (v: Clip) => v.notes.filter((n) => !n.withdrawnAt)
export const validTargets = (c: Card) =>
  !!c.targets.length && c.targets.every((id) => !!id.trim()) && new Set(c.targets).size === c.targets.length
export const master = (c: Card) => {
  const v = latest(c)
  return c.approved &&
    c.raw &&
    v?.kind === '精剪' &&
    v.decision === '通过' &&
    !v.withdrawnAt &&
    !v.supersededBy
    ? v
    : undefined
}
export function receiptFor(c: Card, id: string) {
  const v = master(c)
  if (!v || !c.targets.includes(id)) return
  const matches = c.receipts.filter(
    (r) =>
      r.availability !== 'removed' &&
      r.account === id &&
      r.revision === v.rev &&
      (r.clipId === undefined || r.clipId === v.id),
  )
  if (matches.length !== 1) return
  if (matches[0].clipId === undefined && c.clips.filter((t) => t.rev === v.rev).length !== 1) return
  const r = matches[0],
    post = parsePost(r.url || '')
  const bound = taskFor(c, id)
  if (r.taskId && (!bound || bound.id !== r.taskId || (bound.receiptId && bound.receiptId !== r.id))) return
  const demo =
    c.id === 'film-8' && id === 'wx' && r.url === 'https://example.invalid/post/sample' && r.key === 'demo'
  if (
    !r.by ||
    !r.at ||
    !Number.isFinite(Date.parse(r.at)) ||
    (!demo && (!post || post.key !== r.key || post.platform !== r.platform))
  )
    return
  return r
}
export const receiptsFor = (c: Card) =>
  [...new Set(c.targets)].map((id) => receiptFor(c, id)).filter((r): r is Receipt => !!r)
export const publicationComplete = (c: Card) =>
  validTargets(c) && c.targets.every((id) => !!receiptFor(c, id))
export const publishedAt = (c: Card) =>
  receiptsFor(c)
    .map((r) => r.at)
    .sort((a, b) => Date.parse(b) - Date.parse(a))[0] || ''
export function thisWeek(c: Card) {
  const start = new Date(date(-((new Date().getDay() + 6) % 7)) + 'T00:00')
  const end = new Date(start)
  end.setDate(start.getDate() + 7)
  return activeCard(c) && receiptsFor(c).some((r) => new Date(r.at) >= start && new Date(r.at) < end)
}
export const overdue = (c: Card) => activeCard(c) && !master(c) && !!c.due && c.due < now()
export const pastSlot = (c: Card) => activeCard(c) && stage(c) === '待拍摄' && !!c.slot && c.slot < now()
export const canPublish = (me: Member, c: Card) =>
  activeCard(c) &&
  has(me, '发布') &&
  (master(c)
    ? activeTasks(c).some(
        (t) => canPublishTask(me, c, t) || (t.status === 'published' && t.assigneeId === me.id),
      )
    : me.id === publisher(c))
export function stage(c: Card): Stage {
  if (!c.approved) return '待审稿'
  if (pendingRaw(c)) return '剪辑中'
  if (!c.raw) return '待拍摄'
  const v = latest(c)
  if (!v || v.withdrawnAt || v.supersededBy || v.kind === '初剪' || v.decision === '需修改') return '剪辑中'
  if (v.decision !== '通过') return '待审片'
  return publicationComplete(c) ? '已发布' : '待发布'
}
export function publishingStep(c: Card, id: string) {
  return c.publishing?.find((x) => x.account === id && x.clip === latest(c)?.id)
}
export function postState(c: Card, id: string) {
  const t = taskFor(c, id)
  if (t?.status === 'blocked') return '已锁定'
  if (receiptFor(c, id)) return '已发布'
  return t?.status === 'platform_review'
    ? '审核中'
    : t?.status === 'awaiting_receipt'
      ? '待回填'
      : publishingStep(c, id)?.phase || '待发布'
}
export function label(c: Card) {
  if (c.canceled) return '已取消'
  if (pendingRaw(c)) return c.linkIssue ? '待修正链接' : '待补原片'
  if (c.approved && awaitingCut(c)) return '待剪辑接收'
  if (latest(c)?.withdrawnAt) return '待重交精剪'
  switch (stage(c)) {
    case '待审稿':
      return c.rejected ? '未采用' : c.feedback ? '待改稿' : c.revision > 1 ? '待复审' : '待审稿'
    case '待拍摄':
      return c.slot ? '待拍摄' : '待定时间'
    case '剪辑中':
      return !latest(c) ? '待交初剪' : latest(c)?.kind === '初剪' ? '可继续精剪' : '修改精剪'
    case '待审片':
      return '精剪待审'
    case '待发布':
      return receiptsFor(c).length
        ? '部分已发'
        : c.targets.some((id) => postState(c, id) === '待回填')
          ? '待回填'
          : c.targets.some((id) => postState(c, id) === '审核中')
            ? '平台审核中'
            : '待发布'
    default:
      return '已发布'
  }
}
export const account = (d: Pick<DB, 'accounts'>, id: string) => d.accounts.find((a) => a.id === id)
export const name = (d: DB, id: string) => d.members.find((m) => m.id === id)?.name || '待指定'
export const people = (d: Pick<DB, 'members'>, right: Right) =>
  d.members.filter((m) => m.rights.includes(right))
export const has = (me: Member, right: Right) => me.rights.includes(right)
export const unposted = (c: Card) => c.targets.filter((a) => !receiptFor(c, a))
export function owners(_d: DB, c: Card) {
  if (inactive(c)) return []
  if (pendingRaw(c)) return [rawOwner(c)]
  switch (stage(c)) {
    case '待审稿':
      return c.rejected ? [] : [c.feedback ? writer(c) : c.reviewer]
    case '待拍摄':
      return [c.worker]
    case '剪辑中':
      return [editor(c)]
    case '待审片':
      return [c.judge]
    case '待发布':
      return [
        ...new Set(
          activeTasks(c)
            .filter((t) => ['pending', 'awaiting_receipt', 'platform_review'].includes(t.status))
            .map((t) => t.assigneeId),
        ),
      ]
    default:
      return []
  }
}
export const roughPending = (c: Card) =>
  activeCard(c) &&
  !pendingRaw(c) &&
  latest(c)?.kind === '初剪' &&
  !latest(c)?.decision &&
  !latest(c)?.withdrawnAt
export function mine(d: DB, c: Card, me: Member) {
  const m = d.members.find((x) => x.id === me.id && x.rights.length)
  if (!m || inactive(c)) return false
  if (roughPending(c) && m.id === c.judge && has(m, '审片') && m.id !== editor(c) && latest(c)?.by !== m.id)
    return true
  if (!owners(d, c).includes(m.id)) return false
  if (pendingRaw(c)) return has(m, '拍摄')
  switch (stage(c)) {
    case '待审稿':
      return has(m, c.feedback ? '交稿' : '审稿')
    case '待拍摄':
      return has(m, '拍摄')
    case '剪辑中':
      return has(m, '剪辑') && m.id !== c.judge
    case '待审片':
      return has(m, '审片') && editor(c) !== m.id && latest(c)?.by !== m.id
    case '待发布':
      return activeTasks(c).some((t) => canPublishTask(m, c, t))
    default:
      return false
  }
}
export const log = (c: Card, me: Member, what: string, type?: string, change?: Record<string, unknown>) =>
  c.history.unshift({ who: me.name, what, when: stamp(), actorId: me.id, type, change })
export type App = {
  previewAs?:(m: Member,id:string)=>void
  jump?: (target: 'plan' | 'code' | 'file' | 'm1' | 'video', cardId: string, ref?: string) => void
  stockLimits?: Record<string, number>
  recordedAd?: (cardId:string,receiptId:string)=>{spend:number;adds:number;excluded:number}|undefined
  backLabel?: string
  archive: (id: string, stock?: boolean) => void
  db: DB
  me: Member
  toast: (s: string) => void
  open: (id: string, assign?: boolean) => void
  save: (fn: (d: DB) => void, msg?: string) => Promise<boolean>
}
export type DetailProps = App & {
  c: Card
  busy?: boolean
  update: (fn: (c: Card, d: DB) => void, msg?: string) => Promise<boolean>
  onDecision?: (value: '通过' | '需修改') => void
  onBusy?: (busy: boolean) => void
}
export const example = 'https://drive.example.invalid/'
export const defaultTitle = '小团队的第一套 AI 工作流'
export const inStock = (c: Card) => schedulableStock(c) && !receiptsFor(c).length
export const crewLabel = (d: DB, c: Card) =>
  !c.worker
    ? name(d, editor(c)) + ' 剪辑'
    : name(d, c.worker) + ' 拍摄 → ' + name(d, editor(c)) + ' 剪辑'
export const eligible = (d: Pick<DB, 'members'>, id: string, role: Right) =>
  people(d, role).some((m) => m.id === id)
export function defaultCut(d: Pick<DB, 'members' | 'defaults'>, worker: string) {
  const preferred = d.defaults.editor
  const choices = people(d, '剪辑').filter(m=>m.id!==worker && m.id!==d.defaults.judge)
  return choices.find(m=>m.id===preferred)?.id || choices[0]?.id || ''
}
export function createCard(d: DB, author: Member, s: Script): Card {
  return {
    ...s,
    businessLine: 'unknown',
    serialNo: '',
    scriptVersions: [],
    publishTasks: [],
    grants: [],
    id: uid(),
    author: author.id,
    reviewer: d.defaults.reviewer,
    judge: d.defaults.judge,
    worker: d.defaults.worker,
    editor: defaultCut(d,d.defaults.worker),
    approved: false,
    revision: 1,
    slot: '',
    place: '',
    raw: '',
    clips: [],
    targets: d.defaults.targets.filter((id) => account(d, id)?.active),
    receipts: [],
    history: [
      { who: author.name, what: '导入稿件，交给 ' + name(d, d.defaults.reviewer) + ' 审稿', when: stamp() },
    ],
  }
}
export function baseDemo(): DB {
  const members: Member[] = [
    { id: 'boss', name: '林老师', boss: true, rights: ['交稿', '审稿', '审片', '管理'] },
    { id: 'ops', name: '陈一鸣', rights: ['交稿', '审稿', '管理', '发布'] },
    { id: 'lin', name: '林夏', rights: ['拍摄'] },
    { id: 'shen', name: '沈舟', rights: ['剪辑', '发布'] },
    { id: 'he', name: '何川', rights: ['拍摄'] },
  ]
  const d: DB = {
    media: emptyMedia(),
    members,
    accounts: [
      { id: 'wx', channel: '视频号', name: '示例校区', handle: '主号', active: true },
      { id: 'dy', channel: '抖音', name: '林老师聊校区', handle: '企业号', active: true },
    ],
    cards: [],
    defaults: { worker: 'lin', editor:'shen', reviewer: 'boss', judge: 'boss', targets: ['wx', 'dy'] },
  }
  const data = [
    [
      defaultTitle,
      '校长，你们团队开完周会，谁整理家长的反馈？以前前台抄一遍，班主任再去群里翻一遍。\n\n现在先去掉姓名和电话，把反馈按试听、续班、排课归类。AI 做初步分类，班主任再核对原话，写下负责人和下次跟进时间。\n\n从一场周会开始，看看下周还有多少事没人接。',
    ],
    [
      '校长看招生数据，先看哪三个数？',
      '不要急着算总报名。先看有效咨询，再看真实到访，最后看付费报名。用一次周会把三步讲清楚。',
    ],
    [
      '校区开放日，家长最想看到什么？',
      '从家长站在门外的视角开始。先拍课堂参与，再拍老师如何给反馈，结尾回到家长最初的问题。',
    ],
    ['如何开一场有效的周会', '会议只讲三件事。上周定的事情完成了吗？本周有什么困难？下一步谁来做？'],
    [
      '30 人的团队，怎样做出 300 人的效率？',
      '从团队提效的案例讲起。哪些环节适合交给工具，哪些决策必须由人完成？',
    ],
    ['AI 教培落地，先搞懂三个问题', '从一次校区走访出发，找到高频重复的工作，先从一个人开始试。'],
    ['从工具到团队协同', '在办公室拍一条访谈，聊聊老师们如何把工具用进真实工作。'],
    ['课程结束后，怎么做一次复盘？', '一次复盘先找事实，再找问题，最后只选一项改进。'],
  ]
  d.cards = data.map(([title, body], i) => {
    const c = createCard(d, members[1], { title, body, ip: '林老师', shots: [], caption: title })
    c.id = 'film-' + (i + 1)
    c.thumb = 'media/' + [4, 5, 6, 7, 2, 9, 1, 3][i] + '.jpg'
    if (i === 0)
      c.shots = [
        { duration: '0–6 秒', visual: '会议桌近景，出镜人提问', speech: '开完周会谁来整理反馈？' },
        { duration: '6–30 秒', visual: '屏幕演示脱敏后的反馈表', speech: 'AI 先分类，老师核对原话。' },
      ]
    if (i >= 2) {
      c.approved = true
      if (i === 3 || i === 5) {
        c.worker = 'he'
        c.editor = 'shen'
      }
      log(c, members[0], '审稿通过，派给 ' + crewLabel(d, c))
    }
    if (i >= 3) {
      c.slot = (i === 3 ? date() : date(-1)) + 'T' + (i === 3 ? '15:30' : '10:00')
      c.place = '二楼录播室'
      log(c, members[0], '安排拍摄 ' + fmt(c.slot))
    }
    if (i >= 4) {
      c.raw = example + 'raw/' + c.id
      c.rawProvidedBy=c.worker
      c.rawProvidedAt=now()
      c.acceptedBy=editor(c)
      c.acceptedAt=now()
      log(c, members.find((x) => x.id === c.worker)!, '登记原片，交给 ' + name(d, editor(c)) + ' 剪辑')
    }
    const add = (kind: Clip['kind'], n: number) => {
      const source =
        typeof document !== 'undefined' && document.documentElement.hasAttribute('data-no-samples')
          ? ''
          : 'media/' + n + '.mp4'
      c.clips.push({
        scriptRevision: c.revision,
        id: c.id + '-v' + (c.clips.length + 1),
        kind,
        rev: c.clips.length + 1,
        link: example + c.id + '/' + kind,
        file: kind + '版.mp4',
        source,
        when: stamp(),
        by: editor(c),
        notes: [],
      })
      log(c, members.find((x) => x.id === editor(c))!, '提交' + kind)
    }
    if (i >= 4) add('初剪', i === 4 ? 2 : 3)
    if (i >= 5) {
      add('精剪', i === 6 ? 1 : 3)
    }
    if (i >= 6) {
      latest(c)!.decision = '通过'
      latest(c)!.reviewedBy = 'boss'
      log(c, members[0], '精剪通过，交给 ' + name(d, publisher(c)) + ' 发布')
    }
    if (i === 7) {
      c.targets = ['wx']
      c.receipts.push({
        account: 'wx',
        platform: '视频号',
        name: '示例校区',
        operator: 'shen',
        url: 'https://example.invalid/post/sample',
        key: 'demo',
        at: now(),
        by: 'shen',
        title,
        revision: 2,
      })
      log(c, members[3], '视频号已发布')
    }
    return c
  })
  return d
}
