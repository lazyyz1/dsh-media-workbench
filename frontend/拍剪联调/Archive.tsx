import { useState } from 'react'
import { type Card, type DetailProps, has, name, stage, createCard, editor, log, now } from './model'
import { capable } from './permissions'
import { currentCard } from './storage'
import { provideRaw } from './scheduling'
const tags = ['爆款', '正常', '待优化'] as const
const tagFor = (c: Card) => c.retro?.tag || '未复盘'
export function Parent({ p }: { p: DetailProps }) {
  const { c, db } = p
  if (!c.parentId) return null
  const parent = db.cards.find((x) => x.id === c.parentId)
  const ids = new Set([c.id])
  let x = parent
  while (x) {
    if (ids.has(x.id)) return <small>母片关联异常，已停止回溯</small>
    ids.add(x.id)
    x = db.cards.find((t) => t.id === x?.parentId)
  }
  return parent ? (
    <button className="link3" onClick={() => p.open(parent.id)}>
      回看母片 · {parent.title} · {tagFor(parent)}
    </button>
  ) : (
    <small>母片暂不可用</small>
  )
}
export function Retrospective({ p }: { p: DetailProps }) {
  const { c, me, update, db } = p
  const r = c.retro
  const [title, set] = useState(c.title + ' · 二创')
  const canEdit = !c.loopKey && capable(me, '运营复盘')
  function save(tag?: (typeof tags)[number]) {
    return update((x) => {
      if (!canEdit || stage(x) !== '已发布') throw Error('请核对复盘权限')
      x.retro = { tag, updatedAt: now(), updatedBy: me.id }
      log(x, me, '更新复盘' + (tag ? ' · ' + tag : ''), 'retro.saved')
    }, '复盘已保存')
  }
  const [remixing, setRemixing] = useState(false)
  async function remix(raw: boolean) {
    if (remixing) return
    setRemixing(true)
    let id = ''
    const ok = await p.save((d) => {
      currentCard(d, c)
      const source = c
      if (!has(me, '交稿') || stage(source) !== '已发布' || (raw && !has(me, '审稿')))
        throw Error('请核对二创权限')
      const t = title.trim() || source.title + ' · 二创'
      const { ip, body, shots, coverTitle, original, caption } = source
      const next = createCard(d, me, {
        title: t,
        ip,
        body,
        shots,
        coverTitle,
        original,
        caption: [t, ...caption.split('\n').slice(1)].join('\n'),
      })
      id = next.id
      next.loopKey=next.id
      next.loop={example:!!source.loop?.example,nonce:next.id,question:t,action:'',metric:'',refs:[],via:'从作品库二创',createdAt:new Date().toISOString()}
      next.parentId = source.id
      next.parentClipId = source.clips.at(-1)?.id
      next.businessLine = source.businessLine
      if (raw) {
        next.approved = true
        next.editor = editor(next)
        next.worker = ''
        next.rawOwnerId = d.defaults.worker
        next.reviewer = me.id
        next.history = []
        provideRaw(next, me, source.raw)
        next.rawNote = source.rawNote
      }
      log(next, me, raw ? '沿用母片原片，直接派剪' : '基于母片重新送审', 'remix.created', { parentId: c.id })
      d.cards.unshift(next)
    }, '二创卡片已建立')
    setRemixing(false)
    if (ok) p.open(id)
  }
  if(c.loopKey&&(!has(me,'交稿')||!c.grants.some(g=>g.allowRemix&&!g.revokedAt)))return null
  return (
    <section className="stack slim mutebox">
      {!c.loopKey&&<div className="between">
        <b>作品复盘</b>
        <small>
          {tagFor(c)} {r?.updatedBy && name(db, r.updatedBy)} {r?.updatedAt?.replace('T', ' ')}
        </small>
      </div>}
      {canEdit ? (
        <>
          <div className="row">
            {tags.map((t) => (
              <button
                key={'retroTag:' + t}
                className={'btn ' + (r?.tag === t ? 'primary' : '')}
                disabled={p.busy}
                onClick={() => save(t === r?.tag ? undefined : t)}
              >
                {t}
              </button>
            ))}
          </div>
        </>
      ) : null}
      {has(me, '交稿') &&
        c.grants.some((g) => g.clipId === c.clips.at(-1)?.id && g.allowRemix && !g.revokedAt) && (
          <details>
            <summary>基于此片做二创</summary>
            <label>
              二创标题
              <input value={title} onChange={(e) => set(e.target.value)} />
            </label>
            <div className="row">
              <button className="btn" disabled={remixing} onClick={() => remix(false)}>
                带原稿重新审稿
              </button>
              {has(me, '审稿') && c.raw && (
                <button className="btn" disabled={remixing} onClick={() => remix(true)}>
                  用原片直接二创剪辑
                </button>
              )}
            </div>
          </details>
        )}
    </section>
  )
}
