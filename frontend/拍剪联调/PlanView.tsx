import { useEffect, useState, useRef } from 'react'
import { IconChevronRight, IconX, IconLink } from '@tabler/icons-react'
import { type App, type Card, master, activeCard, receiptsFor } from './model'
import { type Days, type Item, yuan, count } from './ads-ops/haitun'
import { capable } from './permissions'
import { cover } from './media'
export const linkKey = 'xsj-work-plan-links-preview-v1'
const key = linkKey
type Links = Record<string, string>
export function readLinks(): Links {
  try {
    return JSON.parse(localStorage.getItem(key) || '{}') || {}
  } catch {
    return {}
  }
}
const handle = (r: Item) => JSON.stringify([r.channel, r.id])
const work = (c: Card) => JSON.stringify([c.id, master(c)?.id])
export const valid = (c: Card) =>
  activeCard(c) &&
  !!master(c) &&
  receiptsFor(c).some((r) => r.platform === '视频号' && r.availability === 'online')
const unitCost = (r: Item) => yuan(r.adds ? Math.round(r.amount / r.adds) : undefined)
export function RelatedPlans({ c, days }: { c: Card; days: Days }) {
  const links = readLinks(),
    hits = new Map<string, Item>()
  if (valid(c))
    for (const d of Object.keys(days).sort())
      for (const row of days[d].plans || []) {
        if (links[handle(row)] === work(c)) hits.set(handle(row), row)
      }
  return (
    <section className="asset-section">
      <h3>投放表现</h3>
      {hits.size ? (
        [...hits.values()].map((r) => (
          <div key={handle(r)} className="asset-linked">
            <b>{r.title}</b>
            <small>
              {r.stamp} · 累计消耗 {yuan(r.amount)} · 添加 {count(r.adds)} 人 · 每人 {unitCost(r)}
            </small>
          </div>
        ))
      ) : (
        <p className="r-none">暂无已关联的投放计划</p>
      )}
    </section>
  )
}
export function PlanSheet({
  p,
  row,
  links,
  link,
  boss,
  close,
  tools,
  changes,
}: {
  p: App
  row: Item
  links: Links
  link: (r: Item, id: string) => void
  boss: boolean
  close: () => void
  tools?: React.ReactNode
  changes?: React.ReactNode
}) {
  const dlg = useRef<HTMLDialogElement>(null)
  const works = p.db.cards.filter(valid),
    related = works.find((c) => work(c) === links[handle(row)])
  const [choice, set] = useState(''),
    [changing, change] = useState(false)
  useEffect(() => {
    const d = dlg.current!,
      old = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    d.showModal()
    return () => {
      d.close()
      document.body.style.overflow = old
    }
  }, [])
  return (
    <dialog
      ref={dlg}
      className="ad-panel"
      aria-label="投放记录"
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <div className="ad-pad">
        <div className="between">
          <span className={'ht-status ' + (/加热中|投放中|在投/.test(row.status) ? 'active' : '')}>
            {row.status}
          </span>
          <button aria-label="关闭详情" className="icon-btn" onClick={close}>
            <IconX size={19} />
          </button>
        </div>
        <h2>{row.title}</h2>
        <small>
          {row.owner || row.channel}
          {row.stamp ? ' · ' + row.stamp + ' 更新' : ''}
        </small>
        <div className="ad-detail-kpi">
          {[
            ['累计消耗', yuan(row.amount)],
            ['成功添加人数', count(row.adds)],
            ['每人添加成本', unitCost(row)],
            ['组件点击次数', count(row.clicks)],
          ].map(([n, v]) => (
            <div key={n}>
              <small>{n}</small>
              <strong>{v}</strong>
            </div>
          ))}
        </div>
        {changes}
        <p className="ad-caution">按这条计划开始以来的累计数据计算，不能与上方的区间消耗直接相加。</p>
        {tools}
        <div className="ad-info">
          <small>计划 ID</small>
          <span>{row.id}</span>
          <small>投放号</small>
          <span>{row.channel}</span>
          {row.owner && (
            <>
              <small>被投号</small>
              <span>{row.owner}</span>
            </>
          )}
        </div>
        <section className="ad-connection">
          <div className="between">
            <h3>对应作品</h3>
            {!boss && capable(p.me, '投放操作') && !changing && (
              <button className="r-link" onClick={() => change(true)}>
                {related ? '更改关联' : '关联作品'}
              </button>
            )}
          </div>
          {changing ? (
            <div className="stack slim">
              <small>仅关联已核实的单作品计划。多条素材混投时，请保持未关联。</small>
              <select aria-label="选择已发布作品" value={choice} onChange={(e) => set(e.target.value)}>
                <option value="">选择已在视频号发布的作品</option>
                {works.map((c) => (
                  <option key={c.id} value={work(c)}>
                    {c.title} · {c.ip}
                  </option>
                ))}
              </select>
              <div className="between">
                {related && (
                  <button
                    className="link3 danger"
                    onClick={() => {
                      link(row, '')
                      change(false)
                    }}
                  >
                    解除关联
                  </button>
                )}
                <div className="row">
                  <button className="btn" onClick={() => change(false)}>
                    取消
                  </button>
                  <button
                    disabled={!choice}
                    className="btn primary"
                    onClick={() => {
                      link(row, choice)
                      change(false)
                    }}
                  >
                    确认关联
                  </button>
                </div>
              </div>
            </div>
          ) : related ? (
            <button
              className="ad-linked"
              onClick={() => {
                close()
                p.jump?.('file', related.id)
              }}
            >
              <img alt="" src={cover(related.thumb)} />
              <span>{related.title}</span>
              <IconChevronRight size={16} />
            </button>
          ) : (
            <p className="r-none">这条计划尚未关联到作品库。</p>
          )}
        </section>
      </div>
    </dialog>
  )
}
export function Plans({ p, rows, stamp, boss }: { p: App; rows: Item[]; stamp: string; boss: boolean }) {
  const [pick, select] = useState(''),
    [links, set] = useState(readLinks),
    [q, search] = useState('')
  const focus = rows.find((r) => handle(r) === pick)
  const shown = rows.filter((r) =>
    [r.channel, r.owner, r.title, r.id].join(' ').toLowerCase().includes(q.trim().toLowerCase()),
  )
  const max = Math.max(1, ...rows.map((r) => r.amount))
  function link(row: Item, id: string) {
    if (boss || !capable(p.me, '投放操作')) return
    const all = readLinks()
    if (id) all[handle(row)] = id
    else delete all[handle(row)]
    try {
      localStorage.setItem(key, JSON.stringify(all))
      set(all)
      p.toast(id ? '已关联到作品档案' : '已解除关联')
    } catch {
      p.toast('未保存，请检查本机存储')
    }
  }
  return (
    <section className="ad-list">
      <div className="ad-section">
        <h2>
          投放计划 <small>{rows.length} 条</small>
        </h2>
        {rows.length > 6 ? (
          <input
            type="search"
            aria-label="搜索计划"
            placeholder="搜索作品或投放号"
            value={q}
            onChange={(e) => search(e.target.value)}
          />
        ) : (
          <small>计划累计 · {stamp} 更新</small>
        )}
      </div>
      <div className="ad-line ad-label">
        <span>视频 / 被投号</span>
        <span>状态</span>
        <span>累计消耗</span>
        <span>添加人数</span>
        <span>添加成本 / 人</span>
        <span />
      </div>
      {shown.map((r) => (
        <button className="ad-line ad-record" key={handle(r)} onClick={() => select(handle(r))}>
          <span className="ad-vid">
            <b>{r.title}</b>
            <small>
              {links[handle(r)] && p.db.cards.some((c) => work(c) === links[handle(r)] && valid(c)) && (
                <IconLink size={13} />
              )}
              {r.owner || r.channel}
            </small>
          </span>
          <span className={'ht-status ' + (/加热中|投放中|在投/.test(r.status) ? 'active' : '')}>
            {r.status}
          </span>
          <span className="ad-spend" data-col="累计消耗">
            {yuan(r.amount)}
            <i>
              <u style={{ width: (100 * r.amount) / max + '%' }} />
            </i>
          </span>
          <span data-col="添加人数">{count(r.adds)}</span>
          <span data-col="每人添加成本">{unitCost(r)}</span>
          <IconChevronRight size={15} />
        </button>
      ))}
      {!shown.length && <p className="r-none">没有匹配的计划</p>}
      {focus && (
        <PlanSheet p={p} row={focus} boss={boss} close={() => select('')} links={links} link={link} />
      )}
    </section>
  )
}
