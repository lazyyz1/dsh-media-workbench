import './desk-ops.css'

import { useState, useEffect, useMemo, useRef, type ReactNode } from 'react'
import { IconArrowUpRight, IconX, IconLink, IconFileImport, IconChevronRight } from '@tabler/icons-react'
import { type App, type Card, master } from '../model'
import { Copy } from '../shared'
import {bindings} from './trace'
import { capable } from '../permissions'

export function PostChannel({ p, c, id }: { p: App; c: Card; id: string }) {
  const [rows, set] = useState(bindings)
  useEffect(() => {
    const update = () => set(bindings())
    window.addEventListener('storage', update)
    return () => window.removeEventListener('storage', update)
  }, [])
  const item = rows.find(
    (x) =>
      !x.plan &&
      x.card === c.id &&
      x.clip === master(c)?.id &&
      x.account === id &&
      c.publishTasks.some((t) => t.id === x.task && t.status !== 'canceled'),
  )
  if (!item) return null
  return (
    <div className="op-code-mini">
      <small>本作品渠道码　{item.code}</small>
      <Copy text={item.code} label="复制渠道码" toast={p.toast} />
    </div>
  )
}
export function SourceReport({ p }: { p: App }) {
  return <main className="op-page m1-page">
    <div className="between op-title"><div><h1>客资来源</h1><small>按作品查看销售反馈，平台添加和有效咨询分别统计。</small></div></div>
    {p.db.cards.filter(c=>c.receipts.length).map(c=><section className="box between" key={c.id}>
      <h3>{c.title}</h3>
      <button className="btn" onClick={()=>location.hash='#dossier/'+c.id+'/data'}>查看渠道与反馈 <IconChevronRight size={16}/></button>
    </section>)}
    {!p.db.cards.some(c=>c.receipts.length)&&<p>还没有可核对的已发布作品。</p>}
  </main>
}
export function SourceOnFile({c}) {
  return <section className="asset-section"><button className="r-link" onClick={()=>location.hash='#dossier/'+c.id+'/data'}>查看渠道与反馈 <IconChevronRight size={16}/></button></section>
}
