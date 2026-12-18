import { recordOperation } from './operationLog'
import { Plans } from '../PlanView'
import { VideoDesk } from './insights/VideoDesk'
import './desk-ops.css'
import { useEffect, useRef, useState } from 'react'
import {
  IconArrowUpRight,
  IconClipboard,
  IconUpload,
  IconFileSpreadsheet,
  IconChartBar,
  IconInfoCircle,
  IconX,
} from '@tabler/icons-react'
import { type OpsProps, access } from './Common'
import {
  vendor,
  localKey,
  avg,
  count,
  yuan,
  today,
  readDays,
  writeDay,
  fromFile,
  fromText,
  type Day,
  type Days,
  type Stats,
} from './haitun'
import './haitun.css'

const moment = (s?: string) =>
  s
    ? new Date(s).toLocaleString('zh-CN', {
        timeZone: 'Asia/Shanghai',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      })
    : ''
const message = (e: unknown) => (e instanceof Error ? e.message : '未成功读取，请检查数据')
function results(s: Stats) {
  return [
    ['消耗金额', yuan(s.spend)],
    ['组件点击人数', count(s.visitors)],
    ['成功添加人数', count(s.adds)],
    ['单人添加成本', yuan(avg(s))],
  ]
}
function ImportBox({
  actor,
  days,
  close,
  save,
}: {
  actor: string
  days: Days
  close: () => void
  save: (next: Days, day: string) => void
}) {
  const [date, pick] = useState(today()),
    [raw, type] = useState(''),
    [error, warn] = useState(''),
    [busy, wait] = useState(false)
  const [part, preview] = useState<Day>(),
    [file, label] = useState('')
  const field = useRef<HTMLTextAreaElement>(null),
    dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = dialog.current!
    d.showModal()
    return () => d.close()
  }, [])
  const prev = days[date]
  function stage(next: Day) {
    preview(next)
    if (next.reportDay) pick(next.reportDay)
  }
  function paste(s: string) {
    type(s)
    label('')
    warn('')
    preview(undefined)
    if (!s.trim()) return
    try {
      stage(fromText(s))
    } catch (err) {
      warn(message(err))
    }
  }
  async function read(f?: File) {
    if (!f || busy) return
    label(f.name)
    wait(true)
    warn('')
    preview(undefined)
    type('')
    try {
      stage(await fromFile(f))
    } catch (err) {
      warn(message(err))
    } finally {
      wait(false)
    }
  }
  const existing = prev?.sample ? undefined : part?.summary ? prev?.summary : prev?.plans
  const repeated =
    !!part &&
    !prev?.sample &&
    (!part.summary || JSON.stringify(part.summary) === JSON.stringify(prev?.summary)) &&
    (!part.plans || JSON.stringify(part.plans) === JSON.stringify(prev?.plans))
  function submit() {
    if (!part || busy || repeated) return
    try {
      save(writeDay(date, part, prev), date)
      recordOperation(
        actor,
        '更新投放',
        date +
          ' · ' +
          (part.summary && part.plans ? '投放汇总和计划' : part.summary ? '投放汇总' : '投放计划'),
      )
    } catch (err) {
      warn(message(err))
    }
  }
  return (
    <dialog
      ref={dialog}
      className="ht-modal"
      aria-label="更新投放数据"
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault()
        e.stopPropagation()
        void read(e.dataTransfer.files[0])
      }}
    >
      <div className="ht-modal-head">
        <h2>更新投放数据</h2>
        <button aria-label="关闭" onClick={close}>
          <IconX size={19} />
        </button>
      </div>
      <p>在海豚智投「短视频 → 投放数据」选择单日同步时间，点「更多 → 加企微」，复制汇总数字和字段名。</p>
      <label className="ht-date">
        统计日期
        <input
          type="date"
          disabled={!!part?.reportDay}
          value={date}
          max={today()}
          onChange={(e) => pick(e.target.value)}
        />
      </label>
      <textarea
        disabled={busy}
        autoFocus
        ref={field}
        aria-label="海豚智投数据"
        placeholder="在这里粘贴整段汇总，或拖入报表文件"
        value={raw}
        onChange={(e) => paste(e.target.value)}
      />
      <div className="ht-filebar">
        <button
          disabled={busy}
          onClick={async () => {
            try {
              paste(await navigator.clipboard.readText())
            } catch {
              warn('可直接在文本框里粘贴。')
              field.current?.focus()
            }
          }}
        >
          <IconClipboard size={16} />
          粘贴
        </button>
        <label>
          <IconFileSpreadsheet size={16} />
          选择报表
          <input
            type="file"
            hidden
            disabled={busy}
            accept=".xlsx,.csv,.tsv,.txt,.json"
            onChange={(e) => {
              void read(e.target.files?.[0])
              e.target.value = ''
            }}
          />
        </label>
      </div>
      {file && <small>{busy ? '读取中…' : file}</small>}
      {error && <div role="alert">{error}</div>}
      {part ? (
        <section className="ht-proof">
          {part.summary ? (
            <>
              {results(part.summary).map(([k, n]) => (
                <div key={k}>
                  <small>{k}</small>
                  <b>{n}</b>
                </div>
              ))}
            </>
          ) : (
            <>
              <b>{part.plans?.length} 条计划</b>
              <small>更新计划明细，保留当日汇总。</small>
            </>
          )}
          {part.summary && part.plans && <span>另含 {part.plans.length} 条累计计划，分开保存。</span>}
          <span>
            {repeated
              ? '这份数据已经保存，无需重复导入。'
              : existing
                ? '将替换同日的' +
                  (part.summary && part.plans ? '汇总及明细' : part.summary ? '汇总' : '明细') +
                  '，不会累加。'
                : '确认后，老板看板可在本机查看。'}
          </span>
        </section>
      ) : (
        <small>计划明细可另导入按订单导出的 XLSX / CSV，需包含计划ID、投放号和消耗金额。原表不上传。</small>
      )}
      <div className="ht-bottom">
        <button className="btn" onClick={close}>
          取消
        </button>
        <button className="btn primary" disabled={busy || !date || !part || repeated} onClick={submit}>
          保存到看板
        </button>
      </div>
    </dialog>
  )
}
function load() {
  try {
    return { days: readDays(), error: '' }
  } catch (e) {
    return { days: {}, error: message(e) }
  }
}
export default function Haitun({ p, boss = false }: { p: OpsProps['p']; boss?: boolean }) {
  const [{ days, error }, replace] = useState(load)
  const [date, pick] = useState(''),
    [adding, add] = useState(false),
    [info, expand] = useState(false)
  const { operate, funds } = access(p.me)
  const edit = operate && funds && !boss
  useEffect(() => {
    const sync = (e: StorageEvent) => {
      if (e.key === localKey || e.key === null) replace(load())
    }
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  }, [])
  const dates = Object.keys(days).sort().reverse()
  const when = date && days[date] ? date : dates[0] || today()
  const day = days[when] || {},
    s = day.summary,
    rows = day.plans || []
  const chips = s ? results(s) : []
  const canSee = funds
  if (!boss && operate && canSee && !error)
    return (
      <>
        <VideoDesk
          p={p}
          days={days}
          day={day}
          when={when}
          dates={dates}
          pick={pick}
          update={() => add(true)}
        />
        {adding && (
          <ImportBox
            actor={p.me.id}
            days={days}
            close={() => add(false)}
            save={(next, day) => {
              replace({ days: next, error: '' })
              pick(day)
              add(false)
              p.toast('已更新本机看板')
            }}
          />
        )}
      </>
    )
  return (
    <main className="ht-page">
      <div className="ht-top">
        <div>
          <div className="ht-title">
            <h1>{boss ? '投放效果' : '投放概览'}</h1>
            {canSee && dates.length > 0 && (
              <select
                aria-label="统计日期"
                value={when}
                onChange={(e) => {
                  pick(e.target.value)
                }}
              >
                {dates.map((day) => (
                  <option key={day} value={day}>
                    {day === today() ? '今天 · ' : ''}
                    {day}
                  </option>
                ))}
              </select>
            )}
          </div>
          <div className="ht-source">
            {day.sample ? '示例数据' : '海豚智投'}
            {canSee && day.saved ? '　·　按同步时间　·　' + moment(day.saved) + ' 更新' : ''}
            {canSee && when !== today() && <b>历史数据</b>}
          </div>
        </div>
        <div className="ht-actions">
          {!boss && (
            <a className="btn primary" href={vendor} target="_blank" rel="noreferrer noopener">
              去海豚投流
              <IconArrowUpRight size={16} />
            </a>
          )}
          {edit && (
            <button className="btn" onClick={() => add(true)}>
              <IconUpload size={16} />
              更新数据
            </button>
          )}
        </div>
      </div>
      {!canSee ? (
        <div className="ht-empty">当前身份没有资金查看权限。请在海豚智投查看授权范围内的计划。</div>
      ) : error ? (
        <div role="alert">{error}</div>
      ) : (
        <>
          {s ? (
            <section className="ht-summary" aria-label="加企微汇总">
              <div className="ht-stats">
                {chips.map(([k, v], i) => (
                  <div key={k}>
                    <div>{k}</div>
                    <strong>{v}</strong>
                    <small>
                      {
                        [
                          s.cash != null && s.beans
                            ? '现金 ' + yuan(s.cash) + ' · 微信豆折合 ' + yuan(s.beans)
                            : s.cash === s.spend
                              ? '现金消耗'
                              : '海豚汇总金额',
                          s.clicks == null ? '按人数统计' : '共点击 ' + count(s.clicks) + ' 次',
                          '平台通讯录添加人数',
                          s.adds === 0
                            ? '暂无成功添加'
                            : s.cost == null
                              ? '按总消耗 ÷ 添加人数'
                              : '海豚平台口径',
                        ][i]
                      }
                    </small>
                  </div>
                ))}
              </div>
              <div className="ht-extra">
                <span>
                  浏览数 <b>{count(s.views)}</b>
                </span>
                {s.visitors != null && s.visitors > 0 && s.adds <= s.visitors && (
                  <span>
                    添加人数 / 点击人数 <b>{((s.adds / s.visitors) * 100).toFixed(1)}%</b>
                  </span>
                )}
                <button onClick={() => expand(!info)} aria-expanded={info}>
                  <IconInfoCircle size={15} />
                  统计说明
                </button>
              </div>
              {info && (
                <p className="ht-help">
                  按海豚智投「加企微」汇总展示。添加人数来自平台，未按销售客户去重。消耗不含未花完的预算。数据来自手动更新，只保存在此浏览器。
                </p>
              )}
            </section>
          ) : (
            <section className="ht-empty">
              <IconChartBar size={32} />
              <h2>{rows.length ? '已录入计划，尚缺区间汇总' : '还没有投放汇总'}</h2>
              <p>
                {edit
                  ? '复制海豚智投的加企微汇总，点右上角“更新数据”即可。'
                  : '投手更新数据后，这里将显示消耗和添加效果。'}
              </p>
            </section>
          )}
          {rows.length > 0 ? (
            <Plans key={when} p={p} boss={boss} rows={rows} stamp={moment(day.loaded)} />
          ) : s && edit ? (
            <small>需要按视频查看时，可从“更新数据”补充计划明细。</small>
          ) : null}
          <small className="ht-foot">
            {day.sample
              ? '当前为演示样本，未计入海豚真实数据。'
              : '按同步时间查看区间汇总。下方为各计划累计，不能直接相加。'}
          </small>
        </>
      )}
      {edit && adding && (
        <ImportBox
          actor={p.me.id}
          days={days}
          close={() => add(false)}
          save={(next, day) => {
            replace({ days: next, error: '' })
            pick(day)

            add(false)
            p.toast('已更新本机看板')
          }}
        />
      )}
    </main>
  )
}
