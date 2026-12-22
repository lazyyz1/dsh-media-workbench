import {current} from '../session'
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
  return current()?.db.links??{}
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
