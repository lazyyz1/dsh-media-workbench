import {
  type DB,
  type Card,
  type Member,
  rights,
  latest,
  master,
  emptyMedia,
  capabilities,
  inactive,
  validTargets,
} from './model'
import {planConflict} from '../productionSchedule'
import { clash } from '../scheduling'
import { capable, responsibilities } from './permissions'
import { demo } from './seed'
import { ensureTasks, lockRelated } from './publishing'
import { units, difference, cutoff48h } from './metrics'
import { freezeDue } from './operations'
import { projectedCard } from './projection'
export const key = 'xsj-team-dec17-v13-release'
export const oldKey = 'xsj-team-dec17-v13-release-old'
export function snapshotScript(c: Card, origin: Card['scriptVersions'][number]['origin'], by?: string) {
  const { title, body, ip, shots, caption, original, coverTitle, revision } = c
  c.scriptVersions.push({
    title,
    body,
    ip,
    shots: structuredClone(shots),
    caption,
    original,
    coverTitle,
    revision,
    origin,
    ...(by ? { by, at: new Date().toISOString() } : {}),
    feedback: c.feedback,
  })
}
const str = (s: unknown) => typeof s === 'string'
function check(ok: unknown): asserts ok {
  if (!ok) throw Error('快照格式异常')
}
function unique(xs: { id: string }[]) {
  check(
    Array.isArray(xs) &&
      xs.every((x) => x && str(x.id) && x.id) &&
      new Set(xs.map((x) => x.id)).size === xs.length,
  )
}
function fields(o: object, keys: string) {
  for (const k of keys.split(' ')) {
    const v = (o as Record<string, unknown>)[k]
    check(v == null || str(v))
  }
}
function flags(o: object, keys: string) {
  for (const k of keys.split(' ')) {
    const v = (o as Record<string, unknown>)[k]
    check(v === undefined || typeof v === 'boolean')
  }
}
function ver(n: number | undefined) {
  check(n === undefined || (Number.isSafeInteger(n) && n! >= 0))
  return n ?? 0
}
export function normalizeDB(input: unknown): DB {
  const d = structuredClone(input) as DB
  check(d && d.defaults && (d.schemaVersion === undefined || [1, 2, 3, 4].includes(d.schemaVersion)))
  d.storeVersion = ver(d.storeVersion)
  const legacy = !d.schemaVersion || d.schemaVersion < 3
  const upgrading = d.schemaVersion !== 4
  d.schemaVersion = 4
  d.defaults.policy ??= 'FOLLOW_EDITOR'
  d.defaults.policyVersion ??= 1
  check(['FOLLOW_EDITOR', 'OPS_CENTRALIZED', 'BY_ACCOUNT'].includes(d.defaults.policy))
  ver(d.defaults.policyVersion)
  if (upgrading) d.media ??= emptyMedia()
  for (const k of Object.keys(emptyMedia()) as (keyof DB['media'])[]) check(Array.isArray(d.media[k]))
  const media = d.media
  check(media.beans.every((b) => units(b.qty)) && media.payments.every((p) => units(p.amountFen)))
  check(
    media.leads.every(
      (l) =>
        typeof l.isSimulation === 'boolean' &&
        Date.parse(l.cutoff48hAt) === Date.parse(cutoff48h(l.enteredAt)),
    ),
  )
  check(
    media.organic.every(
      (o) =>
        o.receiptId &&
        ['24h', '72h', '7d', 'total'].includes(o.window) &&
        [o.plays, o.comments, o.saves, o.likes, o.shares].every(units) &&
        Array.isArray(o.commentHighlights) &&
        o.commentHighlights.every(str) &&
        Number.isFinite(Date.parse(o.observedAt)),
    ),
  )
  check(
    media.breakdowns.every(
      (b) =>
        b.fourLines.length === 4 &&
        b.fourLines.every(str) &&
        Array.isArray(b.copyCraft.receiptIds) &&
        b.segments.every(
          (s) =>
            s.clipId === b.clipId &&
            s.cardId === b.cardId &&
            units(s.startMs) &&
            units(s.endMs) &&
            s.endMs > s.startMs,
        ),
    ),
  )
  check(
    media.retros.every(
      (r) => Array.isArray(r.causes) && Array.isArray(r.improvements) && Array.isArray(r.reusablePractices),
    ),
  )
  unique(media.plans)
  unique(media.leads)
  check(new Set(media.links.map((l) => l.code)).size === media.links.length)
  for (const l of media.links) check(l.offerSnapshot && l.materialVersionId)
  difference(media.snapshots)
  unique(d.members)
  unique(d.accounts)
  unique(d.cards)
  check(d.members.length && d.members.some((m) => m.rights?.length))
  for (const m of d.members) {
    flags(m, 'boss')
    m.capabilities ??= upgrading && m.boss ? [...capabilities] : []
    check(Array.isArray(m.capabilities) && m.capabilities.every((r) => capabilities.includes(r)))
    check(Array.isArray(m.rights))
    if (legacy) {
      const migrated = (m.rights as string[]).flatMap((r) => (r === '拍剪' ? ['拍摄', '剪辑'] : [r]))
      m.rights = [...new Set(migrated)] as Member['rights']
    }
    check(str(m.name) && Array.isArray(m.rights) && m.rights.every((r) => rights.includes(r)))
  }
  for (const a of d.accounts) {
    a.ip ??= ''
    a.businessLine ??= 'unknown'
    a.rule ??= 'editor'
    check(
      str(a.name) &&
        str(a.handle) &&
        str(a.ip) &&
        typeof a.active === 'boolean' &&
        ['视频号', '抖音'].includes(a.channel),
    )
  }
  const b = d.defaults
  b.editor ??= ''
  check(
    [b.editor, b.worker, b.judge, b.reviewer].every(str) && Array.isArray(b.targets) && b.targets.every(str),
  )
  for (const c of d.cards) {
    check([c.title, c.author, c.worker, c.reviewer, c.judge].every(str) && typeof c.approved === 'boolean')
    fields(
      c,
      'ip body coverTitle original caption editSlot due feedback raw rawNote footageMemo acceptedBy acceptedAt linkIssue slot place editor publisher rawOwnerId writerId cancelReason shootGroupId parentId thumb',
    )
    flags(c, 'canceled rejected rawPending urgent adReady complianceChecked')
    c.rowVersion = ver(c.rowVersion)
    c.businessLine ??= 'unknown'
    check(['B', 'C', 'unknown'].includes(c.businessLine))
    c.serialNo ||= 'XSJ-' + c.id
    c.scriptVersions ??= []
    c.publishTasks ??= []
    c.grants ??= []
    check(Array.isArray(c.scriptVersions) && Array.isArray(c.grants))
    check(c.scriptVersions.every((s) => s && units(s.revision) && s.revision > 0 && str(s.body)))
    check(new Set(c.scriptVersions.map((s) => s.revision)).size === c.scriptVersions.length)
    check(new Set(c.grants.map((g) => g.clipId)).size === c.grants.length)
    unique(c.publishTasks)
    if (c.retro?.note || c.retro?.metrics) {
      c.restrictedRetro = { ...c.retro }
      delete c.retro.note
      delete c.retro.metrics
    }
    c.revision ??= 1
    check(Number.isInteger(c.revision) && c.revision > 0)
    c.body ??= ''
    c.ip ??= ''
    c.coverTitle ??= ''
    c.caption ??= c.title
    c.slot ??= ''
    c.place ??= ''
    c.raw ??= ''
    c.rawPending ??= false
    c.urgent ??= false
    c.canceled ??= false
    if (c.rawPending) c.rawOwnerId ??= c.worker || c.author
    check(!(c.canceled && c.rejected))
    c.clips ??= []
    c.receipts ??= []
    c.publishing ??= []
    c.shots ??= []
    c.history ??= []
    c.targets ??= []
    unique(c.clips)
    check(
      [c.receipts, c.publishing, c.shots, c.history, c.targets].every(Array.isArray) && c.targets.every(str),
    )
    if (c.previous) {
      check(str(c.previous.body))
      fields(c.previous, 'title ip coverTitle caption original')
    }
    if (c.retro) {
      check(typeof c.retro === 'object')
      fields(c.retro, 'tag note metrics updatedBy updatedAt')
    }
    c.shots.forEach((x) => {
      check(!!x && typeof x === 'object')
      fields(x, 'duration visual speech')
    })
    c.history.forEach((x) => check([x.what, x.who, x.when].every(str)))
    c.publishing.forEach((x) => check([x.account, x.clip, x.phase].every(str)))
    for (const v of c.clips) {
      check(Number.isInteger(v.rev) && v.rev > 0 && ['初剪', '精剪'].includes(v.kind) && str(v.by))
      fields(v, 'decision reviewedBy source when file link reason returnKind')
      v.source ??= ''
      v.file ??= ''
      v.link ??= ''
      v.when ??= ''
      v.notes ??= []
      unique(v.notes)
      if (v.scriptRevision == null) v.scriptMissing = true
      for (const n of v.notes) {
        check(str(n.text) && str(n.who) && Number.isFinite(n.at))
        fields(n, 'time category frame frameKey reply scope')
        n.time ??= ''
        n.done ??= false
        flags(n, 'done')
        n.scope ??= 'time'
        n.rev ??= v.rev
      }
    }
    for (const [i, r] of c.receipts.entries()) {
      check(!!r && typeof r === 'object' && !Array.isArray(r))
      fields(r, 'id account platform name by key at url title clipId')
      r.contentSource ??= 'card_fallback'
      r.corrections ??= []
      check(Array.isArray(r.corrections))
      if (upgrading && !r.corrections.length && r.id) {
        for (const event of [...c.history].reverse()) {
          const change = event.change
          if (
            event.type === 'publication.updated' &&
            change?.id === r.id &&
            change &&
            typeof change.from === 'string' &&
            typeof change.to === 'string' &&
            typeof change.oldKey === 'string' &&
            typeof change.newKey === 'string'
          ) {
            r.corrections.push({
              from: change.from,
              to: change.to,
              oldKey: change.oldKey,
              newKey: change.newKey,
              by: event.actorId || event.who,
              at: event.when,
            })
          }
        }
      }
      r.availability ??= 'unknown'
      r.id ??= 'legacy/' + c.id + '/' + i
      const matching = c.clips.filter((v) => v.rev === r.revision)
      if (r.clipId === undefined && matching.length === 1) r.clipId = matching[0].id
    }
    if (!c.scriptVersions.length) {
      if (c.previous && c.revision > 1)
        c.scriptVersions.push({ ...c.previous, revision: c.revision - 1, origin: '历史稿' })
      snapshotScript(c, '历史稿')
    }
    ensureTasks(d, c, upgrading)
    const valid = c.publishTasks.filter((t) => t.status !== 'canceled')
    check(
      valid.every(
        (t) =>
          t.cardId === c.id &&
          t.accountId &&
          t.clipId &&
          units(t.rowVersion) &&
          units(t.policyVersion) &&
          ['pending', 'awaiting_receipt', 'platform_review', 'published', 'blocked'].includes(t.status),
      ),
    )
    check(new Set(valid.map((t) => JSON.stringify([t.clipId, t.accountId]))).size === valid.length)
  }
  unique(d.cards.flatMap((c) => c.publishTasks))
  // Canonicalize optional fields exactly as the persisted JSON round trip does.
  const normalized = JSON.parse(JSON.stringify(d)) as DB
  for (const link of normalized.media.links) Object.freeze(link.offerSnapshot)
  return normalized
}
export function readDB() {
  const raw = localStorage.getItem(key)
  if (raw === null) throw Error('本地快照已被移除')
  return normalizeDB(JSON.parse(raw))
}
export function initial() {
  try {
    if (localStorage.getItem(key) === null) {
      const raw = localStorage.getItem(oldKey)
      const db = normalizeDB(raw === null ? demo() : JSON.parse(raw))
      localStorage.setItem(key, JSON.stringify(db))
      return db
    }
    return readDB()
  } catch {
    return null
  }
}
export const configOf = ({ members, accounts, defaults }: DB) => ({ members, accounts, defaults })
function stable(x: unknown): string {
  return JSON.stringify(x, (_, v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, v[k]]),
        )
      : v,
  )
}
export const same = (a: unknown, b: unknown) => stable(a) === stable(b)
export function currentCard(d: DB, c: Card) {
  const x = d.cards.find((x) => x.id === c.id)
  if (
    !x ||
    x.rowVersion !== c.rowVersion ||
    latest(x)?.id !== latest(c)?.id ||
    (!same(x, c) && !same(projectedCard(x), c))
  )
    throw Error('《' + c.title + '》卡片已更新，请重新核对')
  return x
}
function invariant(d: DB, x: Card, old: Card | undefined) {
  if (x.canceled && x.rejected) throw Error('生命周期冲突')
  if (old && inactive(old) && inactive(x)) throw Error('历史卡片只读')
  if (inactive(x)) {
    if (!x.grants.some((g) => g.revokedAt) && (x.receipts.length || x.publishing?.length))
      throw Error('请先核对实际发布进度')
    return
  }
  const newTime = x.editSlot!==old?.editSlot || x.slot!==old?.slot || x.due!==old?.due || x.editor!==old?.editor || (x.approved&&!old?.approved)
  const issue = clash(d, x) || (newTime ? planConflict(d,x) : '') || responsibilities(d, x)[0]?.message
  if (issue) throw Error(issue)
  if (latest(x)?.decision === '通过' && !validTargets(x)) throw Error('请修复缺失或重复的发布账号')
  if (x.parentId && x.parentId !== old?.parentId) {
    const seen = new Set([x.id])
    let id: string | undefined = x.parentId
    while (id) {
      if (seen.has(id)) throw Error('母片关联存在循环')
      seen.add(id)
      const parent = d.cards.find((c) => c.id === id)
      if (!parent) throw Error('找不到母片')
      id = parent.parentId
    }
  }
}
// Chrome may grant the next Web Lock before that renderer's localStorage mirror
// has observed the preceding write. Keep a compact version witness across tabs.
// No business content, drafts or media are stored here.
const opened = Date.now()
function openWitness(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('xsj-idea-coordination', 1)
    req.onupgradeneeded = () => req.result.createObjectStore('versions')
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}
type Marker = { time: number; before: string; after: string }
function witness(db: IDBDatabase, value?: Marker): Promise<Marker | undefined> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction('versions', value ? 'readwrite' : 'readonly')
    const store = tx.objectStore('versions')
    const path = location.protocol === 'file:' ? key + '/' + location.pathname : key
    const r = value ? store.put(value, path) : store.get(path)
    tx.oncomplete = () => resolve(value || r.result)
    tx.onabort = () => reject(tx.error)
  })
}
async function fingerprint(json: string) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(json))
  return Array.from(new Uint8Array(hash)).join('.')
}
export async function locked(fn: () => DB): Promise<DB> {
  if (!navigator.locks || !crypto.subtle) return fn()
  return navigator.locks.request(key, async () => {
    const db = await openWitness().catch(() => undefined)
    if (!db) return fn()
    try {
      const previous = await witness(db)
      const raw = localStorage.getItem(key) || ''
      const before = await fingerprint(raw)
      if (previous && previous.time >= opened && previous.before === before && previous.after !== before)
        throw Error('卡片已更新，请保留草稿并重新核对')
      if (raw !== localStorage.getItem(key)) throw Error('卡片已更新，请核对后重试')
      const next = fn()
      // Only update the witness after localStorage succeeds (quota failures keep the old fence).
      const after = await fingerprint(JSON.stringify(next))
      await witness(db, { time: Date.now(), before, after }).catch(() => undefined)
      return next
    } finally {
      db.close()
    }
  })
}
// Compare normalized snapshots on both sides. Existing forms can accept unrelated card edits.
export function commit(base: DB, me: Member, fn: (d: DB) => void, live: () => boolean, reset = false) {
  const current = readDB()
  const actor = current.members.find((m) => m.id === me.id && m.rights.length)
  if (!actor || !same(actor, me) || !live()) throw Error('身份或操作页面已变化，请重新核对')
  if (!same(configOf(base), configOf(current))) throw Error('人员或账号已更新，请核对后重试')
  if (reset && (!actor.boss || !same(base, current))) throw Error('数据已变化，请重新确认')
  const d = structuredClone(current)
  if (!reset) freezeDue(d)
  fn(d)
  if (
    !reset &&
    !actor.boss &&
    d.members.some(
      (m) =>
        m.rights.includes('管理') !== !!current.members.find((x) => x.id === m.id)?.rights.includes('管理'),
    )
  )
    throw Error('只有老板可以调整管理权限')
  if (!reset && !same(d.media, current.media)) {
    if (!same(base.media, current.media)) throw Error('档案已更新，请核对后重试')
    const funds = capable(actor, '资金查看'),
      finance = funds && capable(actor, '预算对账')
    if (!same(d.media.payments, current.media.payments)) {
      if (!finance) throw Error('无预算对账权限')
      for (const item of current.media.payments.filter((t) => t.monthState === '已锁定')) {
        if (
          !same(
            item,
            d.media.payments.find((t) => t.voucherNo === item.voucherNo),
          )
        )
          throw Error('已锁定凭证不可修改')
      }
    }
    if (
      !finance &&
      d.media.plans.some((p) => p.budgetFen !== current.media.plans.find((x) => x.id === p.id)?.budgetFen)
    )
      throw Error('无预算对账权限')
    if (
      (!funds || !capable(actor, '投放操作')) &&
      (!same(d.media.beans, current.media.beans) || !same(d.media.snapshots, current.media.snapshots))
    )
      throw Error('无资金登记权限')
    for (const l of current.media.links) {
      const next = d.media.links.find((n) => n.code === l.code)
      if (
        !next ||
        !same(l.offerSnapshot, next.offerSnapshot) ||
        l.materialVersionId !== next.materialVersionId ||
        l.version !== next.version
      )
        throw Error('承诺资料已固化，请创建新版本')
    }
    for (const s of current.media.patrols)
      if (
        !same(
          s,
          d.media.patrols.find((x) => x.id === s.id),
        )
      )
        throw Error('巡盘分母已冻结')
    for (const l of current.media.leads.filter(
      (l) => l.locked48hAt || (!l.isSimulation && Date.parse(l.cutoff48hAt) <= Date.now()),
    )) {
      const next = d.media.leads.find((n) => n.id === l.id)
      if (
        !next ||
        l.qualification48h !== next.qualification48h ||
        (l.locked48hAt || l.cutoff48hAt) !== next.locked48hAt ||
        !same(
          { ...l, locked48hAt: next.locked48hAt, supplements: undefined },
          { ...next, supplements: undefined },
        ) ||
        !same(l.supplements || [], (next.supplements || []).slice(0, l.supplements?.length || 0)) ||
        l.enteredAt !== next.enteredAt
      )
        throw Error('48h 核实已锁定')
    }
  }
  const prior = new Map(current.cards.map((x) => [x.id, x]))
  for (const x of d.cards) {
    const old = prior.get(x.id)
    if (same(old, x)) continue
    if (old && !reset) {
      const expected = base.cards.find((y) => y.id === x.id)
      if (!expected) throw Error('卡片已更新')
      currentCard(current, expected)
    }
    if (!reset) {
      if (!x.scriptVersions.length || (old && old.revision !== x.revision))
        snapshotScript(
          x,
          !old ? (x.requestId ? '运营需求' : '导入') : old.feedback ? '退改' : '修订',
          actor.id,
        )
      if (old && !old.raw && x.raw && x.worker) x.shootingRevision = x.revision
      const previous = old && master(old)
      if (previous && (master(x)?.id !== previous.id || inactive(x))) {
        lockRelated(d, x, previous.id, '定稿停用')
        for (const t of x.publishTasks.filter((t) => t.clipId === previous.id && t.status !== 'canceled'))
          Object.assign(t, {
            status: 'canceled',
            rowVersion: t.rowVersion + 1,
            updatedAt: new Date().toISOString(),
          })
      }
      ensureTasks(d, x)
      const request = d.media.requests.find((r) => r.createdCardId === x.id)
      if (request) request.status = inactive(x) ? 'closed' : x.approved ? 'accepted' : 'submitted'
      invariant(d, x, old)
    }
    x.rowVersion = (old?.rowVersion ?? 0) + 1
  }
  d.storeVersion = current.storeVersion! + 1
  const next = normalizeDB(d)
  if (!same(current, readDB()) || !live()) throw Error('数据已变化，请核对后重试')
  localStorage.setItem(key, JSON.stringify(next))
  return next
}
export function saved(key: string) {
  try {
    return sessionStorage.getItem(key) || ''
  } catch {
    return ''
  }
}
export function remember(key: string, value: string) {
  try {
    if (value) sessionStorage.setItem(key, value)
    else sessionStorage.removeItem(key)
  } catch {}
}
