import { useState } from 'react'
import { IconArrowRight, IconMessageCircle } from '@tabler/icons-react'
import { type App, type Card, createCard, master, name, uid, stamp, log, has } from '../model'
import { brief, safeText } from '../core/projection'
import { capable } from '../permissions'
import { Side } from './SourceReport'
import { planRef } from './trace'
import type { Item } from './haitun'

export type Feedback = {
  id: string
  by: string
  at: string
  title: string
  action: string
  message: string
  plan?: string
  cardId?: string
  version?: string
  result?: string
  closed?: boolean
}
export function Suggest({
  p,
  plan,
  asset,
  close,
  draft,
}: {
  draft?: { title: string; note: string }
  p: App
  plan?: Item
  asset?: Card
  close: () => void
}) {
  const reasons = ['换开头', '补充案例', '调整引导', '同题新素材']
  const [reason, set] = useState(reasons[0]),
    [note, write] = useState(draft?.note || ''),
    [error, warn] = useState(''),
    [busy, wait] = useState(false)
  const title = draft?.title || asset?.title || plan?.title || ''
  const [subject, edit] = useState(safeText(title))
  async function submit() {
    let title = '',
      message = ''
    try {
      title = brief(subject)
      message = note.trim() ? brief(note) : ''
    } catch (e) {
      return warn((e as Error).message)
    }
    wait(true)
    const ok = await p.save((d) => {
      if (!capable(p.me, '投放操作')) throw Error('需要投放权限')
      const feedback = (d.media.adFeedback ??= [])
      if (
        feedback.some(
          (r) =>
            !r.closed &&
            !r.result &&
            r.title === title &&
            r.action === reason &&
            r.message === message &&
            r.by === p.me.id,
        )
      )
        throw Error('同一建议正在等待运营处理')
      feedback.unshift({
        id: uid(),
        by: p.me.id,
        at: stamp(),
        title,
        action: reason,
        message,
        plan: plan && planRef(plan),
        cardId: asset?.id,
        version: asset && master(asset)?.id,
      })
    }, '已交给运营，在内容生产页查看')
    if (ok) close()
    else warn('建议未送出，请检查重复内容或刷新页面。')
    wait(false)
  }
  return (
    <Side close={close} title="给运营提素材需求">
      <div className="op-flow">
        <label>
          参考视频或选题
          <input
            aria-label="参考视频或选题"
            maxLength={110}
            placeholder="想投什么内容？"
            value={subject}
            onChange={(e) => edit(e.target.value)}
          />
        </label>
        <div className="op-reasons">
          {reasons.map((r) => (
            <button key={r} aria-pressed={reason === r} onClick={() => set(r)}>
              {r}
            </button>
          ))}
        </div>
        <label>
          建议怎么改（选填）
          <textarea
            aria-label="素材建议"
            placeholder="例如，开头先展示改造后的课堂场景"
            value={note}
            onChange={(e) => write(e.target.value)}
            maxLength={320}
          />
        </label>
        <small>只传内容建议，不附投放金额或客户身份。由运营决定是否转成新选题。</small>
        {error && <div role="alert">{error}</div>}
        <button className="btn primary" disabled={busy || !subject.trim()} onClick={submit}>
          交给运营
        </button>
      </div>
    </Side>
  )
}
export function FeedbackList({
  p,
  close,
  receive = false,
}: {
  p: App
  close: () => void
  receive?: boolean
}) {
  const rows = (p.db.media.adFeedback || []).filter((x) => receive || x.by === p.me.id)
  const [picked, edit] = useState(''),
    [content, set] = useState(''),
    [title, change] = useState(''),
    [busy, wait] = useState(false)
  async function reply(r: Feedback, create: boolean) {
    wait(true)
    const ok = await p.save(
      (d) => {
        if (!has(p.me, '交稿') || !capable(p.me, '运营复盘')) throw Error('请由运营处理')
        const x = d.media.adFeedback?.find((y) => y.id === r.id)
        if (!x || x.result || x.closed) throw Error('该建议已经处理')
        if (!create) {
          x.closed = true
          return
        }
        const parent = d.cards.find(
          (c) => c.id === x.cardId && master(c)?.id === x.version && !c.canceled && !c.rejected,
        )
        const t = brief(title),
          script = brief(content)
        const card = createCard(d, p.me, {
          title: t,
          ip: parent?.ip || '',
          body: script,
          caption: t,
          shots: [],
        })
        if (parent) {
          card.parentId = parent.id
          card.parentClipId = x.version
          card.businessLine = parent.businessLine
          card.targets = parent.targets.filter((id) => d.accounts.some((a) => a.id === id && a.active))
        }
        log(card, p.me, '由投手建议转为选题 · ' + x.action)
        d.cards.unshift(card)
        x.result = card.id
      },
      create ? '已生成选题并送审' : '已标记暂不采用',
    )
    if (ok) {
      edit('')
      if (rows.length === 1) close()
    }
    wait(false)
  }
  return (
    <Side title={receive ? '投手反馈' : '我的素材需求'} close={close}>
      <div className="op-flow">
        {!rows.length && <p>还没有提交过素材建议。</p>}
        {rows.map((r) => {
          const c = p.db.cards.find((x) => x.id === r.result)
          const state = r.closed
            ? '暂不采用'
            : r.result
              ? c?.canceled || c?.rejected
                ? '已结束'
                : c?.approved
                  ? '已通过'
                  : '已送审'
              : '待运营处理'
          return (
            <section key={r.id} className="op-feedback">
              <div className="between">
                <b>{r.action}</b>
                <small>{state}</small>
              </div>
              <p>{r.title}</p>
              <small>
                {r.at} · {name(p.db, r.by)}
              </small>
              {r.message && <p>{r.message}</p>}
              {receive && c && (
                <button
                  className="r-link"
                  onClick={() => {
                    close()
                    p.open(c.id)
                  }}
                >
                  查看选题
                  <IconArrowRight size={15} />
                </button>
              )}
              {receive &&
                !r.result &&
                !r.closed &&
                (picked === r.id ? (
                  <div className="op-flow">
                    <label>
                      选题标题
                      <input aria-label="选题标题" value={title} onChange={(e) => change(e.target.value)} />
                    </label>
                    <label>
                      送审稿件
                      <textarea value={content} onChange={(e) => set(e.target.value)} />
                    </label>
                    <div className="between">
                      <button className="btn" onClick={() => edit('')}>
                        取消
                      </button>
                      <button
                        className="btn primary"
                        disabled={busy || !title.trim() || !content.trim()}
                        onClick={() => reply(r, true)}
                      >
                        建卡送审
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="between">
                    <button className="link3" disabled={busy} onClick={() => reply(r, false)}>
                      暂不采用
                    </button>
                    <button
                      className="btn"
                      onClick={() => {
                        edit(r.id)
                        set(r.message || r.action)
                        change(r.title + ' · ' + r.action)
                      }}
                    >
                      转为选题
                    </button>
                  </div>
                ))}
            </section>
          )
        })}
      </div>
    </Side>
  )
}
export function OperationsFeedback({ p }: { p: App }) {
  const [show, open] = useState(false)
  const list = p.db.media.adFeedback || []
  if (!list.length || !has(p.me, '交稿') || !capable(p.me, '运营复盘') || p.me.boss) return null
  const n = list.filter((x) => !x.closed && !x.result).length
  return (
    <>
      <button className="btn" onClick={() => open(true)}>
        <IconMessageCircle size={16} />
        投手反馈{n ? ' · ' + n : ''}
      </button>
      {show && <FeedbackList p={p} receive close={() => open(false)} />}
    </>
  )
}
