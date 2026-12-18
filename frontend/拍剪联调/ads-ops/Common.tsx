import type { App, DB } from '../core/model'
import { capable, manages } from '../core/permissions'
export type OpsProps = { p: App; d: DB; go: (view: string, focus?: string) => void; focus: string }
export function access(me: App['me']) {
  const funds = capable(me, '资金查看'),
    finance = funds && capable(me, '预算对账'),
    operate = capable(me, '投放操作'),
    review = capable(me, '运营复盘')
  return { funds, finance, operate, review, manage: manages(me) }
}
export function tabsFor(me: App['me']) {
  const { funds, operate, review, manage } = access(me)
  return [
    ['ops', '投放概览', operate || review || funds],
    ['ops-library', '作品复盘', operate || review || me.rights.includes('发布')],
    ['inbox', '数据收件箱', operate || review || funds],
    ['leads', '获客与质量', operate || review],
    ['rules', '规则与账号', manage],
  ]
    .filter((x) => x[2])
    .map(([id, label]) => [String(id), String(label)])
}
export function Tabs({
  labels,
  value,
  onChange,
}: {
  labels: string[]
  value: string
  onChange: (s: string) => void
}) {
  return (
    <div className="ops-tabs">
      {labels.map((s) => (
        <button key={'tab:' + s} aria-pressed={value === s} onClick={() => onChange(s)}>
          {s}
        </button>
      ))}
    </div>
  )
}
export const fmtTime = (s: string) =>
  new Date(s).toLocaleString('zh-CN', {
    timeZone: 'Asia/Shanghai',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
export function Stats({ items }: { items: [string, string | number, string?][] }) {
  return (
    <div className="ops-stats">
      {items.map(([label, value, sub]) => (
        <div key={'kpi:' + label}>
          <small>{label}</small>
          <strong>{value}</strong>
          {sub && <small>{sub}</small>}
        </div>
      ))}
    </div>
  )
}
export const fieldsOf = (form: HTMLFormElement) =>
  Object.fromEntries(new FormData(form)) as Record<string, string>
