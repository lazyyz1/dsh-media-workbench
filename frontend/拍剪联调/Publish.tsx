import { useEffect, useRef, useState } from 'react'
import {
  IconBrandWechat,
  IconBrandTiktok,
  IconExternalLink,
  IconCheck,
  IconClipboard,
  IconCircleCheckFilled,
  IconClock,
} from '@tabler/icons-react'
import {
  now,
  name,
  log,
  latest,
  editor,
  canPublish,
  publishingStep,
  stage,
  unposted,
  type Account,
  type Card,
  type DetailProps,
  type PublishingStep,
} from './model'
import { Copy, Drive } from './shared'
import { saved, remember } from './storage'
import { canCorrect, canExtend, manages } from './permissions'
import { type Receipt, receiptFor, publicationComplete, validTargets, uid, account } from './model'
import { official, composer, parsePost, duplicatePost } from './connections'
import {
  activeTasks,
  canPublishTask,
  taskFor,
  advance,
  ensureTasks,
  routing,
  publicAllowed,
} from './core/publishing'
import './publish.css'
import { PostChannel } from './ads-ops/SourceReport'

export function Badge({ channel }: { channel: string }) {
  return channel === '视频号' ? (
    <span className="badge wx">
      <IconBrandWechat size={18} />
      视频号
    </span>
  ) : (
    <span className="badge dy">
      <IconBrandTiktok size={17} />
      抖音
    </span>
  )
}
function removeStep(c: Card, account: string) {
  c.publishing = c.publishing?.filter((s) => s.account !== account || s.clip !== latest(c)?.id)
}
function Destination({
  p,
  a,
  mine,
  selected,
}: {
  p: DetailProps
  a: Account
  mine: Account[]
  selected: React.MutableRefObject<string>
}) {
  const { db, me, c, update, toast } = p
  const v = latest(c)!,
    step = publishingStep(c, a.id)
  const receipt = receiptFor(c, a.id)
  const [intent,setIntent]=useState<'pending'|'paid'|'natural'>('pending')
  const canFill = mine.includes(a)
  const draftKey = ['xsj-post', c.id, me.id, a.id, v.id].join('/')
  const [raw, set] = useState(() => saved(draftKey + '/share'))
  const [actualTitle, setTitle] = useState(() => saved(draftKey + '/title'))
  const [actualBody, setBody] = useState(() => saved(draftKey + '/body'))
  const [time, when] = useState(() => saved(draftKey + '/time'))
  const [error, warn] = useState('')
  const input = useRef<HTMLInputElement>(null),
    armed = useRef(false)
  const found = parsePost(raw)
  const duplicate = !!found && duplicatePost(db, found.key)
  const issue = !found
    ? '请贴一条完整的作品分享链接或分享文字，不要贴创作者后台地址'
    : a.channel !== found.platform
      ? '这是' + found.platform + '链接，请贴到对应账号'
      : duplicate
        ? '这个链接已经收录'
        : ''
  const checking = step?.phase === '审核中'
  const matched = !!found && !issue
  const last = unposted(c).length === 1
  function paste(value: string) {
    set(value)
    warn('')
    const data = parsePost(value)
    remember(
      draftKey + '/share',
      data?.platform === a.channel ? (data.title ? '《' + data.title + '》 ' : '') + data.url : value,
    )
  }
  function preparePaste() {
    const field = input.current
    if (!field || selected.current !== a.id) return
    if (!window.matchMedia('(pointer:coarse)').matches) field.focus({ preventScroll: true })
    field.scrollIntoView({ block: 'nearest' })
  }
  useEffect(() => {
    if (!canFill) return
    function resume() {
      if (!armed.current || document.hidden || !document.hasFocus()) return
      armed.current = false
      preparePaste()
    }
    window.addEventListener('focus', resume)
    window.addEventListener('pageshow', resume)
    document.addEventListener('visibilitychange', resume)
    return () => {
      window.removeEventListener('focus', resume)
      window.removeEventListener('pageshow', resume)
      document.removeEventListener('visibilitychange', resume)
    }
  }, [canFill, a.id])
  useEffect(() => {
    if (!canFill) return
    const handle = (e: ClipboardEvent) => {
      if (
        e.defaultPrevented ||
        (e.target as Element)?.closest?.('input,textarea,select,[contenteditable=true]') ||
        document.querySelector('.overlay3')
      )
        return
      const value = e.clipboardData?.getData('text/plain') || '',
        data = parsePost(value)
      if (!data) return
      const eligible = mine.filter((m) => m.channel === data.platform)
      const target = eligible.length === 1 ? eligible[0] : eligible.find((m) => m.id === selected.current)
      if (!target && eligible.length > 1 && eligible[0] === a) {
        e.preventDefault()
        toast('请选择要回填的账号')
        return
      }
      if (target?.id !== a.id) return
      e.preventDefault()
      paste(value)
      input.current?.focus()
    }
    window.addEventListener('paste', handle)
    return () => window.removeEventListener('paste', handle)
  }, [mine, a.id, canFill])
  async function change(phase?: PublishingStep['phase']) {
    if (!canFill || phase === step?.phase) return
    const ok = await update(
      (x, d) => {
        if (
          !canPublishTask(me, x, taskFor(x, a.id)) ||
          latest(x)?.id !== v.id ||
          stage(x) !== '待发布' ||
          !unposted(x).includes(a.id)
        )
          throw Error('卡片已更新')
        advance(
          d,
          x,
          a.id,
          me,
          phase === '审核中' ? 'platform_review' : phase ? 'awaiting_receipt' : 'pending',
        )
        removeStep(x, a.id)
        if (phase) (x.publishing ??= []).push({ account: a.id, clip: v.id, phase, at: now(), by: me.id })
        log(
          x,
          me,
          a.channel +
            ' / ' +
            a.name +
            ' · ' +
            (phase === '审核中'
              ? '发布人标记为平台审核中'
              : phase
                ? '前往官网发布，等作品链接'
                : '恢复待发布'),
        )
      },
      phase === '审核中' ? '已标记审核中，公开后回来贴链接' : phase ? undefined : '已恢复待发布',
    )
    if (ok) {
      warn('')
      if (!phase) {
        armed.current = false
        paste('')
        when('')
        remember(draftKey + '/time', '')
      }
    }
  }
  function launch() {
    // 官网入口对本卡成员可见。只有分配的发布人会改变任务进度。
    if (!canFill) return
    selected.current = a.id
    armed.current = true
    if (!checking) change('待回填')
    requestAnimationFrame(preparePaste)
  }
  async function fromClipboard() {
    try {
      const value = await navigator.clipboard.readText()
      if (!parsePost(value)) {
        warn('剪贴板里没有可识别的作品链接，请从作品分享菜单复制。')
        return
      }
      paste(value)
    } catch {
      warn('浏览器未允许读取，请直接在输入框粘贴。')
    } finally {
      input.current?.focus()
    }
  }
  async function finish() {
    if (!found || issue || !canFill) return
    if (time && time > now()) return warn('实际发布时间不能晚于现在')
    const ok = await update((x, d) => {
      if (
        !canPublishTask(me, x, taskFor(x, a.id)) ||
        latest(x)?.id !== v.id ||
        stage(x) !== '待发布' ||
        !unposted(x).includes(a.id)
      )
        throw Error('卡片已更新')
      if (!account(d, a.id)?.active || duplicatePost(d, found.key) || parsePost(raw)?.platform !== a.channel)
        throw Error('请核对账号、平台和重复链接')
      const id = uid()
      const taskId = advance(d, x, a.id, me, 'published', id)
      x.receipts.push({
        id, intent,
        taskId,
        availability: 'online',
        corrections: [],
        actualTitle: actualTitle.trim() || found.title || undefined,
        actualBody: actualBody.trim() || undefined,
        contentSource:
          actualTitle.trim() || actualBody.trim() ? 'manual' : found.title ? 'link_parsed' : 'card_fallback',
        clipId: v.id,
        account: a.id,
        platform: a.channel,
        name: a.name,
        operator: me.id,
        by: me.id,
        revision: v.rev,
        title: actualTitle.trim() || found.title || c.title,
        url: found.url,
        key: found.key,
        at: time || now(),
        confirmedAt: now(),
        source: 'operator',
      })
      removeStep(x, a.id)
      log(x, me, '回填作品链接 · ' + a.channel + ' / ' + a.name + ' · 精剪 V' + v.rev + ' · ' + (intent==='paid'?'交投手跟进':intent==='natural'?'自然流':'交运营判断'))
    })
    if (!ok) return
    for (const k of ['', '/share', '/time', '/title', '/body']) remember(draftKey + k, '')
    toast(last ? '全部账号已回填，已归档' : a.channel + ' · ' + a.name + ' 已回填')
    if (last) p.archive(c.id)
  }
  return (
    <section className="post-item" aria-label={a.channel + ' · ' + a.name}>
      <div className="post-dest">
        <div className="post-ident">
          <div className="row">
            <Badge channel={a.channel} />
            <b>{receipt?.name || a.name}</b>
          </div>
          <small>
            {receipt
              ? name(db, receipt.by) + ' 已回填'
              : a.handle + ' · ' + name(db, taskFor(c, a.id)?.assigneeId || '')}
            {!receipt && step && <span className="post-note"> · {checking ? '审核中' : '待回填'}</span>}
          </small>
        </div>
        {receipt ? (
          <a className="link3" href={receipt.url} rel="noopener noreferrer" target="_blank">
            查看作品 <IconExternalLink size={14} />
          </a>
        ) : !publicAllowed(c) || taskFor(c, a.id)?.status === 'blocked' ? (
          <small>发布已锁定</small>
        ) : (
          <a
            href={checking ? official[a.channel] : composer[a.channel]}
            className={'btn post-jump ' + (a.channel === '视频号' ? 'post-wx' : 'post-dy')}
            target="_blank"
            rel="noreferrer noopener"
            onClick={launch}
          >
            {checking ? '查看' + a.channel + '后台' : '去' + a.channel + '发布'}{' '}
            <IconExternalLink size={15} />
          </a>
        )}
      </div>
      {receipt ? (
        <div className="post-record">
          <p>{receipt.title}</p><small>{receipt.intent==='paid'?'投流跟进':receipt.intent==='natural'?'自然流复盘':'已交运营判断'}　·　</small>
          <small>
            {receipt.at.replace('T', ' ')} · 精剪 V{receipt.revision}
            {receipt.correctedAt ? ' · 已更正 ' + receipt.correctionCount + ' 次' : ''}
          </small>
          {canCorrect(c, me, receipt) && <Correction p={p} r={receipt} />}
        </div>
      ) : canFill ? (
        <>
          {a.channel === '视频号' && <PostChannel p={p} c={c} id={a.id} />}
          <div className="x-choice" role="group" aria-label={a.channel+'发布后安排'}>{(['pending','paid','natural'] as const).map((k,i)=><button key={k} type="button" aria-pressed={intent===k} onClick={()=>setIntent(k)}>{['交运营判断','准备投流','自然流'][i]}</button>)}</div>
          <div className="post-input">
            <input
              ref={input}
              aria-label={a.channel + '分享链接 ' + a.name}
              placeholder={'粘贴' + a.channel + '作品链接或分享文字'}
              value={raw}
              onFocus={() => {
                selected.current = a.id
              }}
              onChange={(e) => paste(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing && matched) finish()
              }}
            />
            {matched ? (
              <button className="btn primary" onClick={finish}>
                <IconCheck size={15} />
                保存回填
              </button>
            ) : (
              <button type="button" className="btn" onClick={fromClipboard}>
                <IconClipboard size={15} />
                粘贴
              </button>
            )}
          </div>
          {matched && (
            <details>
              <summary>实际发布文案（选填）</summary>
              <label>
                实际标题
                <input
                  placeholder={found?.title || '暂未采集'}
                  value={actualTitle}
                  onChange={(e) => {
                    setTitle(e.target.value)
                    remember(draftKey + '/title', e.target.value)
                  }}
                />
              </label>
              <label>
                实际正文
                <textarea
                  value={actualBody}
                  onChange={(e) => {
                    setBody(e.target.value)
                    remember(draftKey + '/body', e.target.value)
                  }}
                />
              </label>
            </details>
          )}
          {raw && issue && <div role="alert">{issue}</div>}
          {error && <div role="alert">{error}</div>}
          {matched ? (
            <div className="post-detected between">
              <small>
                已识别{a.channel}链接 · {time ? time.replace('T', ' ') : '刚刚发布'}
              </small>
              <details>
                <summary>修改实际发布时间</summary>
                <input
                  type="datetime-local"
                  aria-label="实际发布时间"
                  max={now()}
                  value={time}
                  onChange={(e) => {
                    when(e.target.value)
                    remember(draftKey + '/time', e.target.value)
                    warn('')
                  }}
                />
              </details>
            </div>
          ) : (
            step && (
              <div className="between post-wait">
                {checking ? (
                  <small>已标记平台审核中</small>
                ) : (
                  <button className="link3" onClick={() => change('审核中')}>
                    <IconClock size={14} />
                    已提交，审核中
                  </button>
                )}
                <button className="link3" onClick={() => change()}>
                  {checking ? '未通过，重新准备' : '还没发'}
                </button>
              </div>
            )
          )}
        </>
      ) : null}
    </section>
  )
}
export default function Publish(p: DetailProps) {
  const { db, c, me } = p
  const v = latest(c)!
  const accounts = [...new Set(c.targets)]
    .map((id) => db.accounts.find((a) => a.id === id))
    .filter((a): a is Account => !!a)
    .sort((a, b) => Number(a.channel === '抖音') - Number(b.channel === '抖音'))
  const remaining = unposted(c),
    complete = publicationComplete(c)
  const names = [
    ...new Set(
      activeTasks(c)
        .filter((t) => remaining.includes(t.accountId))
        .map((t) => t.assigneeId),
    ),
  ]
  const responsible = names.length === 1 ? names[0] : '',
    responsibleNames = names.map((id) => name(db, id)).join('、'),
    assigned = db.members.find((m) => canPublish(m, c))
  const healthy =
    validTargets(c) &&
    accounts.length === c.targets.length &&
    accounts.every(
      (a) =>
        !c.receipts.some(
          (r) =>
            r.availability !== 'removed' &&
            r.account === a.id &&
            r.revision === v.rev &&
            (!r.clipId || r.clipId === v.id),
        ) || !!receiptFor(c, a.id),
    )
  const mine = healthy ? accounts.filter((a) => a.active && canPublishTask(me, c, taskFor(c, a.id))) : []
  const dual = new Set(accounts.map((a) => a.channel)).size > 1
  const todo = accounts.filter((a) => remaining.includes(a.id))
  const selected = useRef('')
  const total = c.targets.length,
    done = total - remaining.length
  const area = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const parent = area.current?.closest('.sheet-body')
    if (parent) parent.scrollTop = 0
  }, [done])
  const material = v.link ? (
    <Drive url={v.link} label={'定稿母版 · V' + v.rev} toast={p.toast} />
  ) : (
    <small>使用剪映导出的精剪 V{v.rev} 原文件。</small>
  )
  return (
    <div ref={area} className="post-flow stack">
      {!healthy && <div role="alert">发布账号或链接有误，请让管理员检查发布安排。</div>}
      {!complete && material}
      <div className="between">
        <Copy
          label="复制发布内容"
          text={[c.title, c.coverTitle, ...c.caption.split('\n').slice(1)].filter(Boolean).join('\n')}
          toast={p.toast}
        />
        {c.adReady && <small>推荐投流</small>}
        {c.complianceChecked && <small>已人工核对隐私与字幕</small>}
      </div>
      <div className="post-heading between">
        <b className="row">
          {complete ? (
            <>
              <IconCircleCheckFilled size={18} />
              全部账号已发布 · 已归档
            </>
          ) : (
            <>
              {dual ? '双平台发布' : '扫码发布'} · {responsible === editor(c) ? '剪辑 ' : ''}
              {responsibleNames}
              {mine.length ? '（我）' : ''}
            </>
          )}
        </b>
        <small>
          {done} / {total} 个账号已回填
        </small>
      </div>
      <div className="post-destinations">
        {accounts.map((a) => (
          <Destination
            key={'destination:' + JSON.stringify([a.id, v.id, receiptFor(c, a.id)?.key])}
            p={p}
            a={a}
            mine={mine}
            selected={selected}
          />
        ))}
      </div>
      {!complete &&
        (!assigned ? (
          <div role="alert">账号任务已锁定或缺少发布人，请管理员核对授权与分工。</div>
        ) : (
          <small>
            {mine.length
              ? done && todo.length === 1
                ? '还剩' + todo[0].channel + '「' + todo[0].name + '」待回填。'
                : '在官网扫码发布，作品公开后回填对应链接。'
              : '等待 ' + responsibleNames + ' 回填作品链接。'}
          </small>
        ))}
      {complete && canExtend(c, me) && <Additional p={p} />}
      {complete && (
        <details>
          <summary>查看定稿母版 · V{v.rev}</summary>
          {material}
        </details>
      )}
    </div>
  )
}

function Correction({ p, r }: { p: DetailProps; r: Receipt }) {
  const { c, me, update } = p,
    key = ['xsj-post', c.id, me.id, r.account, latest(c)!.id, 'correct', r.key].join('/')
  const [text, set] = useState(() => saved(key)),
    [open, show] = useState(false),
    [error, warn] = useState('')
  async function correct() {
    const found = parsePost(text)
    if (!found || found.platform !== r.platform) return warn('请核对链接和原发布平台')
    if (found.key === r.key) return warn('链接没有实际变化')
    if (
      await update((x, d) => {
        const current = receiptFor(x, r.account)
        if (!current || current.id !== r.id || !canCorrect(x, me, current))
          throw Error('请检查发布链接和当前账号')
        if (duplicatePost(d, found.key, current)) throw Error('这个链接已经收录')
        const change = { id: r.id, from: r.url, to: found.url, oldKey: r.key, newKey: found.key }
        ;(current.corrections ??= []).push({ ...change, by: me.id, at: new Date().toISOString() })
        Object.assign(current, {
          url: found.url,
          key: found.key,
          correctedBy: me.id,
          correctedAt: now(),
          correctionCount: (r.correctionCount || 0) + 1,
        })
        log(x, me, '更正链接 · ' + r.platform + ' / ' + r.name, 'publication.updated', change)
      }, '链接已更正，原发布时间不变')
    ) {
      remember(key, '')
      set('')
      show(false)
    }
  }
  return (
    <div className="stack slim">
      <button className="link3" onClick={() => show(!open)}>
        {open ? '取消更正' : '更正链接'}
      </button>
      {open && (
        <>
          <small>{r.url}</small>
          <div className="post-input">
            <input
              aria-label="更正作品链接"
              placeholder="粘贴正确的作品链接"
              value={text}
              onChange={(e) => {
                set(e.target.value)
                remember(key, e.target.value)
                warn('')
              }}
            />
            <button className="btn" onClick={correct}>
              保存更正
            </button>
          </div>
          {error && <small role="alert">{error}</small>}
        </>
      )}
    </div>
  )
}
function Additional({ p }: { p: DetailProps }) {
  const { db, me, c, update } = p
  const choices = db.accounts.filter((a) => a.active && !c.targets.includes(a.id))
  const [ids, pick] = useState<string[]>([]),
    [next, assign] = useState('')
  const missingOwners = ids.filter(
    (id) => !db.members.some((m) => m.id === routing(db, c, id).assigneeId && m.rights.includes('发布')),
  )
  const needsOwner = missingOwners.length > 0
  if (!choices.length) return null
  return (
    <details>
      <summary>追加发布账号</summary>
      <div className="stack slim">
        {choices.map((a) => (
          <label className="check" key={'additional:' + a.id}>
            <input
              type="checkbox"
              checked={ids.includes(a.id)}
              onChange={() => pick(ids.includes(a.id) ? ids.filter((i) => i !== a.id) : [...ids, a.id])}
            />
            {a.channel} · {a.name} · {a.ip || '通用'}
          </label>
        ))}
        {needsOwner && manages(me) && (
          <label>
            新发布人
            <select value={next} onChange={(e) => assign(e.target.value)}>
              <option value="">请重新指定</option>
              {db.members
                .filter((m) => m.rights.includes('发布'))
                .map((m) => (
                  <option key={'publisher:' + m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
            </select>
          </label>
        )}
        <button
          className="btn"
          disabled={!ids.length || (needsOwner && !next)}
          onClick={async () => {
            if (
              await update((x, d) => {
                if (
                  !canExtend(x, me) ||
                  !ids.every((id) => account(d, id)?.active && !x.targets.includes(id))
                )
                  throw Error('目标或权限已变化')
                x.targets.push(...ids)
                ensureTasks(d, x, false, Object.fromEntries(missingOwners.map((id) => [id, next])))
                log(
                  x,
                  me,
                  '追加账号 · ' +
                    ids.map((id) => account(d, id)!.name).join('、') +
                    '，由 ' +
                    ids.map((id) => name(d, taskFor(x, id)!.assigneeId)).join('、') +
                    ' 发布',
                  'targets.extended',
                  { ids },
                )
              }, '已回到待发布')
            )
              p.open(c.id)
          }}
        >
          确认追加
        </button>
      </div>
    </details>
  )
}
