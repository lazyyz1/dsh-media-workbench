import {planConflict} from './productionSchedule'
import {Handoff, ProductionRecord} from '../CrewDesk'
import {CardIntent} from '../TopicStudio'
import { Parent, Retrospective } from './Archive'
import { useState } from 'react'
import { IconCalendar, IconCheck, IconArrowRight, IconAdjustments } from '@tabler/icons-react'
import {
  has,
  crewLabel,
  eligible,
  defaultCut,
  name,
  owners,
  people,
  stage,
  stages,
  fmt,
  editor,
  log,
  latest,
  roughPending,
  example,
  label,
  type DetailProps,
  type App,
  type Card,
} from './model'
import { useEffect, useRef } from 'react'
import { inactive, pendingRaw, writer, rawOwner, now, activeCard, pastSlot, normalizeIP, uid } from './model'
import {
  responsibilities,
  canShoot,
  canCancel,
  canRestore,
  canRaw,
  canRevise,
  canWithdrawClip,
  canDeliver,
  manages,
} from './permissions'
import { canFinalReview, queueFor } from './permissions'
import { readDB, currentCard, same } from './storage'
import { arrange, clash, collision, compatible, provideRaw, groupOf } from './scheduling'
import { parseRawShare } from './cloudUtils'
import { Drive, Shell, CrewFields, SelectPerson, Slot, firstTime, ScriptText, Trail } from './shared'
import { ReviewDesk, type FixedQueue } from './Review'
import { Viewing, Delivery } from './Cuts'
import Publish from './Publish'
import { activeTasks, handoff, routeValid, routeNames } from './core/publishing'
function Manuscript(p: DetailProps) {
  const { db, c, me, update } = p
  const [worker, pick] = useState(c.worker),
    [cut, assignCut] = useState(eligible(db, editor(c), '剪辑') ? c.editor || '' : defaultCut(db, c.worker)),
    [title, nameIt] = useState(c.title),
    [text, type] = useState(c.body)
  const [note, write] = useState(''),
    [time, book] = useState(''),
    [place, locate] = useState(''),
    [error, warn] = useState(''),
    [mode, act] = useState('')
  const [join, joinSet] = useState(false)
  const [editTime,setEditTime]=useState(c.editSlot||''),[deadline,setDeadline]=useState(c.due||'')
  const proposed = { ...c, worker,editor:cut,slot: time, place, approved: true, editSlot:editTime,due:deadline },
    other = collision(db, proposed)
  const can = me.id === c.reviewer && has(me, '审稿')
  function pass() {
    if (!eligible(db, worker, '拍摄')) return warn('请指定拍摄人')
    if (worker===cut) return warn('请选择不同的拍摄人和剪辑人')
    if (!eligible(db, cut, '剪辑')) return warn('请指定剪辑人')
    if (!routeValid(db, { ...c, worker, editor: cut })) return warn('请在调整本卡分工中交接发布人')
    if ((cut || worker) === c.judge) return warn('请让另一位成员负责审片或剪辑')
    const conflict=planConflict(db,proposed)
    if(conflict)return warn(conflict)
    const issue = clash(db, proposed)
    if (issue && !join) return warn(issue)
    update(
      (x, d) => {
        if (x.reviewer !== me.id || !has(me, '审稿') || x.approved || x.feedback)
          throw Error('审稿权限已变化')
        x.worker = worker
        x.editor = cut
        x.approved = true
        x.editSlot=editTime
        x.due=deadline
        if(editTime||deadline)log(x,me,'剪辑计划 · '+(editTime?fmt(editTime)+' 开剪':'待排开剪')+' · '+(deadline?fmt(deadline)+' 成片交期':'交期待定'))
        x.slot = time
        x.place = place.trim()
        if (join) {
          const another = collision(d, x)
          if (!other || !another || other.id !== another.id || !compatible(x, another))
            throw Error('场次已变化，请重新核对')
          currentCard(d, other)
          x.shootGroupId = another.shootGroupId || uid()
          if (!another.shootGroupId) {
            another.shootGroupId = x.shootGroupId
            log(another, me, '同场连拍 · ' + x.title)
          }
        }
        log(x, me, '第 ' + x.revision + ' 稿通过并派给 ' + crewLabel(db, x) + (time ? ' · ' + fmt(time) : ' 定时间拍摄'))
      },
      time ? '已派拍并排好时间' : '已交给拍摄人安排时间',
    )
  }
  function respond() {
    if (!note.trim()) return warn('请写明原因，方便交稿人处理')
    update(
      (x) => {
        if (x.reviewer !== me.id || !has(me, '审稿') || x.approved || x.feedback)
          throw Error('审稿权限已变化')
        x.feedback = note.trim()
        x.rejected = mode === '不采用'
        log(x, me, mode + ' · ' + note)
      },
      mode === '不采用' ? '已归入未采用' : '已退回 ' + name(db, writer(c)),
    )
  }
  function resubmit() {
    if (!title.trim() || !text.trim() || (title.trim() === c.title && text.trim() === c.body))
      return warn('请先修改稿件内容再提交')
    update(
      (x) => {
        if (writer(x) !== me.id || !has(me, '交稿') || !x.feedback || x.approved)
          throw Error('改稿权限已变化')
        x.previous = scriptOf(x)
        x.title = title.trim()
        x.body = text.trim()
        x.caption = [x.title, ...x.caption.split('\n').slice(1)].join('\n')
        x.revision++
        x.feedback = ''
        log(x, me, '改稿后重提 · 第 ' + x.revision + ' 稿')
      },
      '已交回 ' + name(db, c.reviewer),
    )
  }
  return (
    <div className="stack">
      <div className="between">
        <b>
          第 {c.revision} 稿　{c.ip && '· ' + c.ip + ' 出镜'}
        </b>
        <small>
          {name(db, writer(c))} 交稿 → {name(db, c.reviewer)} 审稿
        </small>
      </div>
      {c.previous && (
        <details className="mutebox">
          <summary>对照上次退改</summary>
          <p>{c.history.find((l) => l.what.startsWith('退回修改'))?.what}</p>
          <p className="prose">{c.previous.body}</p>
        </details>
      )}
      {c.feedback && (
        <div className="notice">
          {c.rejected ? '未采用' : '修改要求'}　{c.feedback}
        </div>
      )}
      {c.feedback && !c.rejected && writer(c) === me.id && has(me, '交稿') ? (
        <>
          <label>
            标题
            <input value={title} onChange={(e) => nameIt(e.target.value)} />
          </label>
          <label>
            口播正文
            <textarea rows={8} value={text} onChange={(e) => type(e.target.value)} />
          </label>
          <button className="btn primary" disabled={p.busy} onClick={resubmit}>
            修改后重新送审
          </button>
        </>
      ) : (
        <>
          <ScriptText c={c} full />
          {!c.feedback && can && (
            <>
              {!mode ? (
                <>
                  <div className="divider" />
                  <div className="crew-route"><b>拍摄与剪辑分工</b><small>{name(db,worker)} 负责拍摄和上传原片，{name(db,cut)} 收到链接后剪辑。</small></div>
                  <div className="pair">
                    <CrewFields
                      d={db}
                      worker={worker}
                      cut={cut}
                      change={(w, e) => {
                        pick(w)
                        assignCut(e)
                        joinSet(false)
                      }}
                    />
                  </div>
                  <div className="switch">
                    <button
                      className={!time ? 'chosen' : ''}
                      onClick={() => {
                        book('')
                        locate('')
                      }}
                    >
                      拍摄人定时间
                    </button>
                    <button className={time ? 'chosen' : ''} onClick={() => book(firstTime())}>
                      我来定时间
                    </button>
                  </div>
                  {time && <Slot time={time} place={place} onTime={book} onPlace={locate} />}
                  <details className="x-more" open={!!c.due||!!c.editSlot}>
                    <summary>剪辑排期与成片交期（选填）</summary>
                    <div className="pair">
                      <label>预计开剪<input type="datetime-local" value={editTime} onChange={e=>setEditTime(e.target.value)}/></label>
                      <label>成片交期<input type="datetime-local" value={deadline} onChange={e=>setDeadline(e.target.value)}/></label>
                    </div>
                  </details>
                  {other && compatible(other, proposed) && (
                    <label className="check">
                      <input type="checkbox" checked={join} onChange={() => joinSet(!join)} />
                      同场连拍 · {other.title}
                    </label>
                  )}
                  <div className="actionbar">
                    <button className="plain danger" onClick={() => act('不采用')}>
                      不采用
                    </button>
                    <button className="btn" onClick={() => act('退回修改')}>
                      退改
                    </button>
                    <button className="btn primary" disabled={p.busy} onClick={pass}>
                      确认稿件并派拍 <IconArrowRight size={16} />
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <label>
                    {mode}原因
                    <textarea autoFocus rows={3} value={note} onChange={(e) => write(e.target.value)} />
                  </label>
                  <div className="actionbar">
                    <button
                      className="btn"
                      onClick={() => {
                        act('')
                        warn('')
                      }}
                    >
                      取消
                    </button>
                    <button className="btn primary" disabled={p.busy} onClick={respond}>
                      确认{mode}
                    </button>
                  </div>
                </>
              )}
            </>
          )}
        </>
      )}
      {error && <div role="alert">{error}</div>}
    </div>
  )
}
function Filming(p: DetailProps) {
  const { db, me, c, update } = p
  const [time, book] = useState(c.slot || firstTime()),
    [place, locate] = useState(c.place),
    [edit, show] = useState(!c.slot)
  const [memo,setMemo]=useState('')
  const [link, give] = useState(''),
    [error, warn] = useState(''),
    [shot, skip] = useState(false)
  const worker = canShoot(c, me)
  const canBook = worker || manages(me)
  const [join, joinSet] = useState(false),
    [whole, together] = useState(false)
  const group = groupOf(db, c),
    proposal = { ...c, slot: time, place, shootGroupId: undefined },
    other = collision(db, proposal)
  const [batch, freeze] = useState(() => group)
  async function schedule() {
    if (!time) return warn('请选择拍摄时间')
    const problem=planConflict(db,proposal)
    if(problem)return warn(problem)
    const issue = clash(db, proposal)
    if (issue && !join && !whole) return warn(issue)
    if (
      await update((x, d) => {
        if (join && other) currentCard(d, other)
        arrange(d, whole ? batch.map((row) => currentCard(d, row)) : [x], me, time, place, join, whole)
      }, '拍摄时间已更新')
    ) {
      warn('')
      show(false)
      joinSet(false)
      together(false)
    }
  }
  function deliver() {
    if (!parseRawShare(link)) return warn('请只贴一条有效的 HTTPS 云盘分享链接')
    update(
      (x) => {
        if (!canShoot(x, me)) throw Error('拍摄权限已变化')
        provideRaw(x, me, link,memo)
        log(x,me,'已将云盘链接交给 '+name(db,editor(x))+' 剪辑')
      },
      '云盘链接已交给 ' + name(db, editor(c))+'，等待接收',
    )
  }
  return (
    <div className="stack">
      <div className="mutebox between">
        <div>
          <b>{crewLabel(db, c)}</b>
          <p>{c.slot ? fmt(c.slot) + '　' + c.place : '等待拍摄人或管理员定时间'}</p>
        </div>
        {canBook && !edit && (
          <button
            className="link3"
            onClick={() => {
              freeze(group)
              show(true)
            }}
          >
            调整时间
          </button>
        )}
      </div>
      {pastSlot(c) && <small className="late">已过预定时间 · 可直接交原片</small>}
      {canBook && edit && !shot && (
        <>
          {group.length > 1 && (
            <div className="switch">
              <button
                className={whole ? 'chosen' : ''}
                onClick={() => {
                  together(true)
                  joinSet(false)
                }}
              >
                整场改期
              </button>
              <button className={whole ? '' : 'chosen'} onClick={() => together(false)}>
                仅调整当前视频
              </button>
            </div>
          )}
          {!whole && other && compatible(other, proposal) && (
            <label className="check">
              <input type="checkbox" checked={join} onChange={() => joinSet(!join)} />
              同场连拍 · {other.title}
            </label>
          )}
          <Slot time={time} place={place} onTime={book} onPlace={locate} />
          <div className="actionbar">
            {c.slot && (
              <button className="btn" onClick={() => show(false)}>
                取消
              </button>
            )}
            <button className="btn primary" disabled={p.busy} onClick={schedule}>
              <IconCalendar size={16} />
              确定拍摄时间
            </button>
          </div>
        </>
      )}
      {worker && !c.slot && (
        <button
          className="link3"
          onClick={() => {
            skip(!shot)
            warn('')
          }}
        >
          {shot ? '返回安排时间' : '已经拍完，直接交原片'}
        </button>
      )}
      {worker && (!edit || shot) && (
        <>
          <section className="crew-send">
            <strong>交原片给 {name(db,editor(c))} · 剪辑</strong>
            <p>把原片上传到云盘，确认剪辑有下载权限，再粘贴分享链接。</p>
            <label>原片云盘链接
              <textarea rows={2} placeholder="粘贴云盘分享文字，可自动提取链接和提取码" value={link} onChange={(e) => give(e.target.value)} />
            </label>
            {link && <small className={parseRawShare(link)?'crew-ok':'crew-bad'}>{parseRawShare(link)?'已识别 '+new URL(parseRawShare(link)!.url).hostname+(parseRawShare(link)?.code?' 和提取码':''):'请只粘贴一条 HTTPS 分享链接'}</small>}
            <label>给剪辑的说明（选填）<input maxLength={300} placeholder="例如第 2 遍最好，补拍镜头在 B 机文件夹" value={memo} onChange={e=>setMemo(e.target.value)}/></label>
          </section>
          <div className="between">
            <button className="link3" onClick={() => give(example + c.id + '/raw')}>
              填入演示链接
            </button>
            <button className="btn primary" disabled={p.busy} onClick={deliver}>
              {'交给 ' + name(db, editor(c)) + ' 剪辑'}
            </button>
          </div>
        </>
      )}
      {error && <div role="alert">{error}</div>}
      <ScriptText c={c} full />
    </div>
  )
}
function ChangePeople({
  p,
  close,
  restoring = false,
}: {
  p: DetailProps
  close: () => void
  restoring?: boolean
}) {
  const { me, db, c, update } = p
  const [draftWriter, changeWriter] = useState(writer(c)),
    [owner, changeOwner] = useState(rawOwner(c))
  const [unset, clearSlot] = useState(false)
  const [crew, give] = useState(c.worker),
    [cut, setCut] = useState(c.editor || ''),
    [judge, setJudge] = useState(c.judge),
    [review, send] = useState(c.reviewer)
  const [error, warn] = useState('')
  const before = stage(c) === '待审稿',
    shoot = stage(c) === '待拍摄',
    posting = stage(c) === '待发布'
  const [post, assign] = useState(posting ? '' : c.publisher || '')
  const [byAccount, setByAccount] = useState<Record<string, string>>({})
  const proposed = {
    ...c,
    worker: crew,
    canceled: false,
    rejected: false,
    slot: unset ? '' : c.slot,
    shootGroupId: unset || crew !== c.worker ? undefined : c.shootGroupId,
  }
  const collisionText = clash(db, proposed)
  const [targets, choose] = useState(() =>
    c.targets.filter(
      (id) => db.accounts.some((a) => a.active && a.id === id) || c.receipts.some((r) => r.account === id),
    ),
  )
  const opened = useRef(c)
  const fixTargets =
    posting &&
    (!c.targets.length ||
      new Set(c.targets).size !== c.targets.length ||
      c.targets.some(
        (id) =>
          !db.accounts.some((a) => a.active && a.id === id) && !c.receipts.some((r) => r.account === id),
      ))
  async function submit() {
    if (!manages(me)) return warn('管理权限已变化')
    if (!same(opened.current, c)) return warn('卡片已发生变化，请关闭分工后重新核对')
    if (
      !posting &&
      (c.approved || post) &&
      !routeValid(db, { ...c, worker: crew, editor: cut, publisher: post })
    )
      return warn('请为本片选择有发布权限的成员')
    if (!posting && (pendingRaw(c) || (!c.worker && c.raw)) && !eligible(db, owner, '拍摄'))
      return warn('请选择有拍摄权限的原片责任人')
    if (!posting && (before || shoot) && !eligible(db, crew, '拍摄')) return warn('请选择拍摄人')
    if (!posting && (cut===crew || cut===owner && !crew)) return warn('请选择不同的拍摄人和剪辑人')
    if (!posting && !eligible(db, cut, '剪辑')) return warn('请选择剪辑人')
    if (collisionText) return warn(collisionText)
    if (posting) {
      if (fixTargets && !targets.length) return warn('请选择至少一个目标账号')
      if (
        await update((x) => {
          for (const t of activeTasks(x)) {
            const next = byAccount[t.accountId] || post
            if (
              next &&
              (t.blockedReason === '发布人待交接' ||
                ['pending', 'awaiting_receipt', 'platform_review'].includes(t.status))
            )
              handoff(x, t, next, me)
          }
          if (fixTargets) x.targets = [...new Set(targets)]
        }, '已更新本片发布人')
      )
        close()
      return
    }
    if (
      (pendingRaw(c) && !owner) ||
      (shoot && !crew) ||
      (!before && !judge) ||
      (before && (!review || !draftWriter))
    )
      return warn('请补齐负责人')
    const next = cut || crew
    if (next === judge || latest(c)?.by === judge) return warn('请将精剪交给另一位审片人')
    if (
      await update((x) => {
        if (before) x.writerId = draftWriter
        if (pendingRaw(x) || (!x.worker && x.raw)) x.rawOwnerId = owner
        if (unset) {
          log(x, me, '原拍摄时间改为待定 · ' + x.slot)
          x.slot = ''
        }
        x.shootGroupId = proposed.shootGroupId
        x.reviewer = review
        x.worker = crew
        x.judge = judge
        if(x.editor!==cut){x.acceptedBy=undefined;x.acceptedAt=undefined}
        x.editor = cut
        x.publisher = post || undefined
        log(
          x,
          me,
          '调整分工 · ' +
            (before ? name(db, draftWriter) + ' 交稿，' : '') +
            (pendingRaw(x) ? name(db, owner) + ' 补原片，' : '') +
            name(db, review) +
            ' 审稿，' +
            crewLabel(db, x) +
            '，' +
            name(db, judge) +
            ' 审片，' +
            routeNames(db, x) +
            ' 发布',
        )
      }, '已更新本卡分工')
    )
      close()
  }
  return (
    <div className="stack slim mutebox">
      {fixTargets && (
        <>
          <b>修复发布目标</b>
          {db.accounts
            .filter((a) => a.active)
            .map((a) => (
              <label className="check" key={'repair:' + a.id}>
                <input
                  type="checkbox"
                  disabled={c.receipts.some((r) => r.account === a.id)}
                  checked={targets.includes(a.id)}
                  onChange={() =>
                    choose(targets.includes(a.id) ? targets.filter((t) => t !== a.id) : [...targets, a.id])
                  }
                />
                {a.name}
              </label>
            ))}
        </>
      )}
      {!posting && (
        <>
          {before && (
            <SelectPerson label="交稿责任人" role="交稿" d={db} value={draftWriter} set={changeWriter} />
          )}
          {(pendingRaw(c) || (!c.worker && c.raw)) && (
            <label>
              {pendingRaw(c) ? '待补责任人' : '原片维护人'}
              <select value={owner} onChange={(e) => changeOwner(e.target.value)}>
                <option value="">请选择</option>
                {db.members
                  .filter((m) => has(m, '拍摄'))
                  .map((m) => (
                    <option key={'owner:' + m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
              </select>
            </label>
          )}
          {before && <SelectPerson label="审稿人" role="审稿" d={db} value={review} set={send} />}
          <CrewFields
            d={db}
            onlyEditor={!before && !shoot}
            worker={crew}
            cut={cut}
            change={(w, e) => {
              give(w)
              setCut(e)
            }}
          />
          <SelectPerson d={db} role="审片" label="老板 / 审片人" value={judge} set={setJudge} />
        </>
      )}
      <label>
        本片发布人
        <select value={post} onChange={(e) => assign(e.target.value)}>
          <option value="">
            {posting
              ? '保持各账号现有分工'
              : db.defaults.policy === 'FOLLOW_EDITOR'
                ? '跟随剪辑人 · ' + name(db, cut || crew)
                : '按发布策略分配'}
          </option>
          {people(db, '发布').map((m) => (
            <option key={'publisher:' + m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </select>
      </label>
      {posting &&
        activeTasks(c)
          .filter(
            (t) =>
              t.blockedReason === '发布人待交接' ||
              ['pending', 'awaiting_receipt', 'platform_review'].includes(t.status),
          )
          .map((t) => (
            <SelectPerson
              key={'task:' + t.id}
              d={db}
              role="发布"
              label={'交接 · ' + db.accounts.find((a) => a.id === t.accountId)?.name}
              value={byAccount[t.accountId] || post || t.assigneeId}
              set={(id) => setByAccount({ ...byAccount, [t.accountId]: id })}
            />
          ))}
      <small>
        {posting
          ? '每个账号可以单独指定发布人，已经发布的记录会保留。'
          : '默认按策略生成账号任务，指定成员可单卡交接。'}
      </small>
      {restoring && shoot && c.slot && (
        <>
          <small>{collisionText || '原定 ' + fmt(c.slot)}</small>
          <label className="check">
            <input type="checkbox" checked={unset} onChange={() => clearSlot(!unset)} />
            恢复为待定时间
          </label>
        </>
      )}
      {error && <div role="alert">{error}</div>}
      <div className="actionbar">
        <button className="btn" onClick={close}>
          取消
        </button>
        <button className="btn primary" disabled={p.busy} onClick={submit}>
          {restoring ? '确认恢复卡片' : '保存分工'}
        </button>
      </div>
    </div>
  )
}
export default function CardView({
  app,
  c,
  close,
  assign = false,
  queue,
  onDecision,
  onBusy,
}: {
  app: App
  c: Card
  queue?: FixedQueue
  onDecision?: DetailProps['onDecision']
  onBusy?: DetailProps['onBusy']
  assign?: boolean
  close: () => void
}) {
  const { db, me, save } = app,
    s = stage(c),
    last = latest(c)
  const [restore, restoring] = useState(false)
  const [changing, show] = useState(assign && manages(me) && activeCard(c) && s !== '已发布')
  const mounted = useRef(true)
  useEffect(
    () => () => {
      mounted.current = false
    },
    [],
  )
  // A synchronous latch also covers two clicks dispatched before React paints disabled.
  const submitting = useRef(false)
  const [busy, setBusy] = useState(false)
  async function once(task: () => Promise<boolean>) {
    if (submitting.current) return false
    submitting.current = true
    setBusy(true)
    try {
      return await task()
    } finally {
      submitting.current = false
      setBusy(false)
    }
  }
  const update: DetailProps['update'] = (fn, msg) =>
    once(() =>
      save((d) => {
        const x = currentCard(d, c)
        if (inactive(x) || !mounted.current) throw Error('卡片只读或已关闭')
        fn(x, d)
      }, msg),
    )
  const p: DetailProps = { ...app, c, busy, update, onDecision, onBusy }
  const recover: DetailProps['update'] = (fn) =>
    once(() =>
      save(
        (d) => {
          const x = currentCard(d, c)
          if (!canRestore(x, me) || !mounted.current) throw Error('无法恢复该卡片')
          const reject = x.rejected
          x.rejected = false
          x.canceled = false
          if (reject) {
            x.approved = false
            x.feedback = x.feedback || '请修改后重新送审'
          }
          fn(x, d)
          log(x, me, reject ? '重新启用改稿' : '恢复卡片', 'card.restored')
        },
        c.rejected ? '已交回改稿' : '已恢复卡片',
      ),
    )
  const edit = editor(c) === me.id && has(me, '剪辑'),
    judge = c.judge === me.id && has(me, '审片')
  const next = owners(db, c)
    .map((id) => name(db, id))
    .join('、')
  const publishing = s === '待发布' || s === '已发布'
  const watching = !!last && !publishing && (s === '待审片' || judge || !edit)
  const title = c.canceled
    ? '已取消 · 只读'
    : c.rejected
      ? '未采用 · 保留原稿'
      : s === '待拍摄' && me.boss
        ? (c.slot ? '拍摄已安排' : '时间可由管理员或拍摄人安排') + ' · ' + next
        : roughPending(c) && judge
          ? '初剪可看　·　' + name(db, editor(c)) + ' 继续精剪'
          : label(c) + '　·　' + (next || '已归档')
  const studio = activeCard(c) && last && (s === '待审片' || (s === '剪辑中' && last.kind === '初剪'))
  const warnings = (
    <>
      {last && last.scriptRevision! < c.revision && (
        <p className="notice">
          本片提交后，稿件已从第 {last.scriptRevision} 稿修订为第 {c.revision} 稿，请核对口播和字幕。
        </p>
      )}
      {c.rawChangedAt && last && (
        <small>素材地址已于 {c.rawChangedAt.replace('T', ' ')} 更正，请核对原片。</small>
      )}
    </>
  )
  const previous = (
    <>
      {c.previous && c.approved && (
        <details>
          <summary>上一稿 · 第 {c.revision - 1} 稿</summary>
          <b>
            {c.previous.title} · {c.previous.ip}
          </b>
          <p className="prose">{c.previous.body}</p>
        </details>
      )}
    </>
  )
  const assignment = changing && manages(me) && !queue && s !== '已发布'
  if (studio && !assignment) {
    const withdraw = canWithdrawClip(c, me) ? (
      <button
        className="btn"
        disabled={p.busy}
        onClick={() =>
          update((x) => {
            if (!canWithdrawClip(x, me)) throw Error('本版已有新意见，无法撤回')
            const v = latest(x)!
            v.withdrawnAt = now()
            v.withdrawnBy = me.id
            log(x, me, '撤回精剪 V' + v.rev, 'clip.withdrawn')
          }, '已撤回，原版保留')
        }
      >
        撤回重交
      </button>
    ) : null
    return (
      <ReviewDesk
        key={'studio:' + last.id}
        p={p}
        close={close}
        queue={queue}
        tools={
          <>
            {!queue && manages(me) && (
              <button className="link3" disabled={busy} onClick={() => show(true)}>
                <IconAdjustments size={16} />
                调整本卡分工
              </button>
            )}
            {withdraw}
          </>
        }
        records={
          <>
            {warnings}
            <b>拍摄稿 · 第 {c.revision} 稿</b>
            <small>
              {c.ip || '团队'} · {crewLabel(db, c)}
            </small>
            <ScriptText c={c} full />
            {previous}
            <Parent p={p} />
            {!queue && <Actions key={'actions:' + c.raw} p={p} />}
            <Trail c={c} />
          </>
        }
        delivery={
          canDeliver(c, me) && (
            <details className="desk-deliver" open={last.kind === '初剪'}>
              <summary>{last.kind === '初剪' ? '继续交精剪' : '保留原版，直接提交新版本'}</summary>
              <p className="notice">
                {last.kind === '初剪'
                  ? '初剪已交，不用等回复，可以继续精剪。'
                  : '新版将重新送审，原版和意见全部保留。'}
              </p>
              <Delivery {...p} />
            </details>
          )
        }
      />
    )
  }
  return (
    <Shell title={c.title} sub={title} close={close} wide={!!watching}>
      <div className="stack card-content">
        <div className="step-head">
          {activeCard(c) && (
            <div className="progress">
              {stages.slice(0, 5).map((s1, i) => (
                <span
                  key={'stageName:' + s1}
                  className={i < stages.indexOf(s) ? 'done' : i === stages.indexOf(s) ? 'active' : ''}
                >
                  {i < stages.indexOf(s) ? <IconCheck size={14} /> : <i>{i + 1}</i>}
                  {['审稿', '拍摄', '剪辑', '审片', '发布'][i]}
                </span>
              ))}
            </div>
          )}
          {!queue && me.rights.includes('管理') && s !== '已发布' && activeCard(c) && !changing && (
            <button className="link3 small-action" onClick={() => show(true)}>
              <IconAdjustments size={15} />
              调整本卡分工
            </button>
          )}
        </div>
        {activeCard(c)&&c.approved&&!publishing&&(c.editSlot||c.due)&&<div className="sp-dates-info">{c.editSlot&&<span>预计开剪　{fmt(c.editSlot)}</span>}{c.due&&<span>成片交期　{fmt(c.due)}</span>}</div>}
        <CardIntent c={c} p={app} switchTo={app.previewAs}/>
        {inactive(c) ? (
          <>
            <p className="notice">{c.cancelReason || c.feedback}</p>
            <ScriptText c={c} full />
            {last && <Viewing {...p} compact />}
            {canRestore(c, me) &&
              (restore ? (
                <ChangePeople p={{ ...p, update: recover }} restoring close={() => restoring(false)} />
              ) : (
                <button
                  className="btn primary"
                  disabled={p.busy}
                  onClick={() =>
                    manages(me) && (c.canceled || responsibilities(db, { ...c, rejected: false }).length > 0)
                      ? restoring(true)
                      : recover(() => {})
                  }
                >
                  {c.rejected ? '重新启用改稿' : '恢复卡片'}
                </button>
              ))}
          </>
        ) : assignment ? (
          <ChangePeople p={p} close={() => show(false)} />
        ) : (
          <div
            className="stack"
            key={'stage:' + JSON.stringify([s, c.revision, c.feedback, last?.id, c.worker, editor(c)])}
          >
            {warnings}
            {c.requestId && <p className="notice">运营需求 · {c.body}</p>}
            {s === '待审稿' && (
              <Manuscript key={'manuscript:' + JSON.stringify([c.reviewer, writer(c)])} {...p} />
            )}
            {s === '待拍摄' && (
              <Filming key={'filming:' + JSON.stringify([c.slot, c.place, c.shootGroupId])} {...p} />
            )}
            {pendingRaw(c) && <Raw key={'raw:' + c.id} p={p} />}
            {s === '剪辑中' && !pendingRaw(c) && (
              <>
                {!last && <Handoff p={p}/>}
                {roughPending(c) && !judge && (
                  <div className="signal">初剪已交给 {name(db, c.judge)}，不用等回复，可以继续精剪。</div>
                )}
                {last && edit && !judge && <Viewing {...p} compact />}
                {last && (judge || !edit) && <Viewing {...p} />}
                {canDeliver(c, me) && <Delivery {...p} />}
              </>
            )}

            {publishing && (
              <>
                {s==='已发布'&& <ProductionRecord p={p} c={c}/>}
                <Publish {...p} />
                <Viewing {...p} compact />
              </>
            )}
            {c.raw && <ScriptText c={c} />}
            {previous}
            {s === '已发布' && <Retrospective key={'retro:' + JSON.stringify(c.retro)} p={p} />}
            <Parent p={p} />
            <Actions key={'actions:' + c.raw} p={p} />
          </div>
        )}
        <Trail c={c} />
      </div>
    </Shell>
  )
}

function Raw({ p }: { p: DetailProps }) {
  const { c, me, db, update } = p
  const [link, type] = useState('')
  return (
    <section className="stack slim">
      <p className="notice">
        {pendingRaw(c)
          ? (c.linkIssue?'剪辑反馈：'+c.linkIssue+'。':'')+'等 ' + name(db, rawOwner(c)) + ' 补原片链接 · ' + name(db, editor(c)) + ' 负责剪辑'
          : '更正地址会同步替换提取码，保留已有视频和审片记录。'}
      </p>
      {canRaw(c, me) && (
        <>
          <label>
            原片云盘链接
            <input
              value={link}
              onChange={(e) => type(e.target.value)}
              placeholder="粘贴一条 HTTPS 分享文字"
            />
          </label>
          <button
            className="btn primary"
            disabled={p.busy}
            onClick={() =>
              update((x) => {
                if (!canRaw(x, me)) throw Error('请核对补链权限')
                provideRaw(x, me, link)
              }, '原片已更新')
            }
          >
            {pendingRaw(c) ? '重新交给 '+name(db,editor(c)) : '保存原片链接'}
          </button>
        </>
      )}
      {pendingRaw(c) && <ScriptText c={c} full />}
    </section>
  )
}

function scriptOf(x: Card) {
  const { title, body, caption, ip, shots, coverTitle, original } = x
  return { title, body, caption, ip, shots, coverTitle, original }
}
function Actions({ p }: { p: DetailProps }) {
  const { c, me, update } = p
  const [mode, select] = useState(''),
    [title, rename] = useState(c.title),
    [body, write] = useState(c.body),
    [ip, change] = useState(c.ip),
    [cover, setCover] = useState(c.coverTitle || '')
  const [reason, why] = useState('建错了'),
    [note, detail] = useState('')
  const revise = canRevise(c, me),
    raw = !!c.raw && canRaw(c, me),
    cancel = canCancel(c, me)
  if (!revise && !raw && !cancel) return null
  const apply = () =>
    update((x) => {
      if (!title.trim() || !canRevise(x, me)) throw Error('请核对标题和修订权限')
      if (
        [title.trim(), body.trim(), ip.trim(), cover.trim()].every(
          (v, i) => v === [x.title, x.body, x.ip, x.coverTitle || ''][i],
        )
      )
        throw Error('请先修改稿件')
      x.previous = scriptOf(x)
      if (normalizeIP(x.ip) !== normalizeIP(ip)) x.shootGroupId = undefined
      x.title = title.trim()
      x.body = body.trim()
      x.ip = ip.trim()
      x.coverTitle = cover.trim()
      x.caption = [x.title, ...x.caption.split('\n').slice(1)].join('\n')
      x.revision++
      log(x, me, '修订拍摄稿 · 第 ' + x.revision + ' 稿', 'script.revised')
    }, '稿件已修订')
  return (
    <details className="more">
      <summary>更多操作</summary>
      <div className="stack slim">
        <div className="row">
          {revise && (
            <button className="link3" onClick={() => select('revise')}>
              修订稿件
            </button>
          )}
          {raw && (
            <button className="link3" onClick={() => select('raw')}>
              修改原片链接
            </button>
          )}
          {cancel && (
            <button className="plain danger" onClick={() => select('cancel')}>
              作废卡片
            </button>
          )}
        </div>
        {mode === 'revise' && revise && (
          <>
            <label>
              标题
              <input value={title} onChange={(e) => rename(e.target.value)} />
            </label>
            <label>
              口播正文
              <textarea rows={5} value={body} onChange={(e) => write(e.target.value)} />
            </label>
            <div className="pair">
              <label>
                出镜人
                <input list="ips" value={ip} onChange={(e) => change(e.target.value)} />
              </label>
              <label>
                封面大字
                <input value={cover} onChange={(e) => setCover(e.target.value)} />
              </label>
            </div>
            <button className="btn primary" disabled={p.busy} onClick={apply}>
              保存修订
            </button>
          </>
        )}
        {mode === 'raw' && raw && (
          <>
            <Drive label="原片目录" url={c.raw} toast={p.toast} />
            <Raw
              key={'raw:edit:' + c.id}
              p={{
                ...p,
                update: async (f, m) => {
                  const ok = await update(f, m)
                  if (ok) select('')
                  return ok
                },
              }}
            />
          </>
        )}
        {mode === 'cancel' && cancel && (
          <>
            <strong>为什么取消这张卡？</strong>
            <div className="row">
              {['建错了', '暂时不拍', '重复任务', '其他'].map((t) => (
                <button
                  className={'btn ' + (reason === t ? 'primary' : '')}
                  key={'reason:' + t}
                  onClick={() => why(t)}
                >
                  {t}
                </button>
              ))}
            </div>
            <label>
              补充说明（选填）
              <input value={note} onChange={(e) => detail(e.target.value)} />
            </label>
            <button
              className="btn danger"
              disabled={p.busy}
              onClick={() =>
                update((x) => {
                  if (!canCancel(x, me)) throw Error('无法取消，请先核对发布进度')
                  x.canceled = true
                  x.cancelReason = [reason, note.trim()].filter(Boolean).join(' · ')
                  x.canceledBy = me.id
                  x.canceledAt = now()
                  log(x, me, '作废卡片 · ' + x.cancelReason, 'card.canceled')
                }, '已移至未采用与取消')
              }
            >
              确认取消
            </button>
          </>
        )}
      </div>
    </details>
  )
}

type Items = ReturnType<typeof queueFor>
export function ReviewQueue({ app, items, close }: { app: App; items: Items; close: () => void }) {
  const { db, me } = app
  const [index, select] = useState(0),
    [results, set] = useState<Record<string, string>>({}),
    [busy, wait] = useState(false)
  const entry = items[index]
  const current = db.cards.find((c) => c.id === entry?.cardId)
  const locked = useRef(false)
  function block(b: boolean) {
    locked.current = b
    wait(b)
  }
  function move(step: number, result?: string, target?: number) {
    if (locked.current || document.querySelector('.overlay3')) return
    let d
    try {
      d = readDB()
    } catch {
      close()
      return
    }
    const actor = d.members.find((x) => x.id === me.id)
    if (!actor || !has(actor, '审片')) {
      close()
      app.toast('审片权限已变化，已退出连续审片')
      return
    }
    const done = { ...results }
    if (result) done[entry.cardId] = result
    for (let i = 1; i <= items.length; i++) {
      const n = ((target ?? index + step) + step * (i - 1) + items.length) % items.length
      const t = items[n],
        c = d.cards.find((x) => x.id === t.cardId)
      if (done[t.cardId]) continue
      if (c && latest(c)?.id === t.clipId && canFinalReview(c, actor)) {
        set(done)
        select(n)
        return
      }
      done[t.cardId] = '跳过'
    }
    set(done)
    select(items.length)
  }
  useEffect(() => {
    if (!has(me, '审片')) {
      close()
      app.toast('审片权限已变化，已退出连续审片')
      return
    }
    if (entry && (!current || latest(current)?.id !== entry.clipId || !canFinalReview(current, me)) && !busy)
      move(1, '跳过')
  }, [db, index, busy])
  if (!entry) {
    const count = (r: string) => Object.values(results).filter((x) => x === r).length
    return (
      <Shell title="本轮审片完成" close={close}>
        <h3>
          通过 {count('通过')} 条　退回 {count('需修改')} 条　跳过 {count('跳过')} 条
        </h3>
        <p>还有 {queueFor(db, me).length} 条精剪待审</p>
        <button className="btn primary" onClick={close}>
          回到看板
        </button>
      </Shell>
    )
  }
  if (!current || !canFinalReview(current, me) || latest(current)?.id !== entry.clipId) return null
  return (
    <CardView
      key={'queue:' + JSON.stringify([entry.cardId, entry.clipId])}
      app={app}
      c={current}
      close={() => {
        if (!busy && !document.querySelector('.overlay3')) close()
      }}
      onBusy={block}
      onDecision={(value) => move(1, value)}
      queue={{
        items,
        index,
        results,
        busy,
        move: (step) => move(step),
        jump: (target) => move(1, undefined, target),
      }}
    />
  )
}
