import { useState, type ReactNode } from 'react'
import { IconClock, IconCloud, IconCopy, IconExternalLink, IconX } from '@tabler/icons-react'
import { type DB, type Right, type Card, people, now, date, eligible, defaultCut } from './model'
import { safeCloudUrl, demoCloudUrl } from './cloudUtils'
export function SelectPerson({
  d,
  role,
  value,
  label,
  set,
}: {
  d: Pick<DB, 'members'>
  role: Right
  value: string
  label: string
  set: (s: string) => void
}) {
  return (
    <label>
      {label}
      <select aria-label={label} value={value} onChange={(e) => set(e.target.value)}>
        <option value="">请选择</option>
        {people(d, role).map((m) => (
          <option key={'person:' + m.id} value={m.id}>
            {m.name}
          </option>
        ))}
      </select>
    </label>
  )
}
type CrewProps = {
  d: Pick<DB, 'members' | 'defaults'>
  worker: string
  cut: string
  change: (worker: string, cut: string) => void
  prefix?: string
  onlyEditor?: boolean
}
export function CrewFields({ d, worker, cut, change, prefix = '', onlyEditor }: CrewProps) {
  const choices=people(d,'剪辑').filter(m=>m.id!==worker)
  return (
    <>
      {!onlyEditor && (
        <SelectPerson
          d={d}
          role="拍摄"
          label={prefix + '拍摄人'}
          value={worker}
          set={(id) => change(id, cut && cut!==id && eligible(d,cut,'剪辑')?cut:defaultCut(d, id))}
        />
      )}
      <label>
        {prefix + '剪辑人'}
        <select aria-label={prefix + '剪辑人'} value={cut} onChange={(e) => change(worker, e.target.value)}>
          <option value="">{choices.length?'请选择剪辑人':'请先配置独立的剪辑人'}</option>
          {choices.map((m) => (
            <option key={'cut:' + m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </select>
      </label>
    </>
  )
}
export function Shell({
  title,
  sub,
  children,
  close,
  wide = false,
}: {
  title: string
  sub?: string
  children: ReactNode
  close: () => void
  wide?: boolean
}) {
  return (
    <div
      className="scrim"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <section role="dialog" aria-modal="true" aria-label={title} className={'sheet ' + (wide ? 'wide' : '')}>
        <header className="between">
          <div>
            {sub && <small>{sub}</small>}
            <h2>{title}</h2>
          </div>
          <button className="icon-btn" aria-label="关闭" onClick={close}>
            <IconX size={20} />
          </button>
        </header>
        <div className="sheet-body">{children}</div>
      </section>
    </div>
  )
}
export function Copy({
  text,
  toast,
  label = '复制链接',
}: {
  text: string
  toast: (s: string) => void
  label?: string
}) {
  const [manual, show] = useState(false)
  return (
    <>
      <button
        className="link3"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(text)
            toast('已复制')
          } catch {
            show(true)
          }
        }}
      >
        <IconCopy size={15} />
        {label}
      </button>
      {manual && <textarea readOnly value={text} autoFocus onFocus={(e) => e.target.select()} />}
    </>
  )
}
export function Drive({ url, label, toast }: { url: string; label: string; toast: (s: string) => void }) {
  const valid = safeCloudUrl(url)
  if (!valid) return null
  return (
    <div className="drive">
      <div className="between">
        <b className="row">
          <IconCloud size={19} />
          {label}
        </b>
        <div className="row">
          {demoCloudUrl(url) ? (
            <small>演示地址</small>
          ) : (
            <a target="_blank" rel="noopener noreferrer" href={valid}>
              打开云盘 <IconExternalLink size={14} />
            </a>
          )}
          <Copy text={valid} toast={toast} />
        </div>
      </div>
      <small>{valid}</small>
    </div>
  )
}
export function ScriptText({ c, full = false }: { c: Card; full?: boolean }) {
  const content = (
    <>
      <p className="prose">{c.body || '临时任务，按现场安排拍摄。'}</p>
      {!!c.shots?.length && <details className="x-more" open={full}><summary>拍摄提示 · {c.shots.length} 个分镜</summary>{c.shots.map((s,i)=><div className="x-shot" key={i}><b>{s.duration || '镜头 '+(i+1)}</b><div>{s.visual}{s.speech && <p>{s.speech}</p>}</div></div>)}</details>}
        {c.original && (
        <details>
          <summary>原始稿件</summary>
          <p className="prose">{c.original}</p>
        </details>
      )}
    </>
  )
  return full ? (
    content
  ) : (
    <details className="script">
      <summary>查看拍摄稿 · {c.body.length} 字</summary>
      {content}
    </details>
  )
}
export const firstTime = () => (now().slice(11) < '15:00' ? date() + 'T15:00' : date(1) + 'T10:00')
export function Slot({
  time,
  place,
  onTime,
  onPlace,
}: {
  time: string
  place: string
  onTime: (s: string) => void
  onPlace: (s: string) => void
}) {
  return (
    <div className="pair">
      <label>
        拍摄时间
        <input type="datetime-local" value={time} onChange={(e) => onTime(e.target.value)} />
      </label>
      <label>
        地点（选填）
        <input value={place} onChange={(e) => onPlace(e.target.value)} placeholder="例如 二楼会议室" />
      </label>
    </div>
  )
}
export function Trail({ c }: { c: Card }) {
  return (
    <details className="trail">
      <summary>操作记录 · {c.history.length} 条</summary>
      {c.history.map((r, i) => (
        <div key={'trail:' + i} className="line">
          <small className="row">
            <IconClock size={14} />
            {r.when}　{r.who}
          </small>
          <p>{r.what}</p>
        </div>
      ))}
    </details>
  )
}
