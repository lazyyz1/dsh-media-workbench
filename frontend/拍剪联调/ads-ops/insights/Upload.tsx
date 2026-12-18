import { useState, useRef, useEffect } from 'react'
import { IconCheck, IconPhotoPlus, IconLoader2, IconPhoto, IconX, IconClipboard } from '@tabler/icons-react'
import { type App, now, receiptsFor, type OrganicSnapshot } from '../../model'
import { currentCard } from '../../storage'
import { capable } from '../../permissions'
import { recordOperation } from '../operationLog'
import {
  type Film,
  fields,
  names,
  type Field,
  type Capture,
  type Span,
  labels,
  spans,
  storePrefix,
  localData,
} from './insights'
import { scan, parse, textWords } from './reader'
import { Dialog } from './Modal'

function demoFile() {
  const canvas = document.createElement('canvas')
  canvas.width = 900
  canvas.height = 510
  const f = canvas.getContext('2d')!
  f.fillStyle = '#fff'
  f.fillRect(0, 0, 900, 510)
  f.fillStyle = '#0c182d'
  f.font = 'bold 32px Microsoft YaHei'
  f.fillText('课程结束后，怎么做一次复盘？', 36, 55)
  f.fillStyle = '#506378'
  f.font = '24px Microsoft YaHei'
  f.fillText('视频号    示例校区', 36, 100)
  for (let i = 0; i < 9; i++) {
    const u = 34 + (i % 3) * 285,
      v = 160 + Math.floor(i / 3) * 123
    f.font = '25px Microsoft YaHei'
    f.fillStyle = '#657084'
    f.fillText(
      ['播放量', '完播率', '3秒留存率', '点赞', '评论', '转发', '收藏', '新增关注', '平均播放时长'][i],
      u,
      v,
    )
    f.font = 'bold 34px Arial, Microsoft YaHei'
    f.fillStyle = '#182437'
    f.fillText(['12,685', '43.8%', '78.2%', '410', '53', '127', '89', '40', '18.6秒'][i], u, v + 49)
  }

  return new Promise<File>((resolve) =>
    canvas.toBlob((blob) => resolve(new File([blob!], '体验截图.png', { type: 'image/png' }))),
  )
}
type Task = {
  id: number
  file?: File
  url?: string
  name: string
  raw?: string
  status: '等待识别' | '识别中' | '请确认' | '已保存' | '识别失败'
  receipt: string
  values: Partial<Record<Field, string>>
  weak: Field[]
  scope: Capture['scope']
  window: Span
  when: string
  text?: string
  hash?: string
  warning?: string
}
export function Upload({
  p,
  films,
  files,
  selected,
  close,
  changed,
}: {
  p: App
  films: Film[]
  files: File[]
  selected: string
  close: () => void
  changed: () => void
}) {
  const [tasks, set] = useState<Task[]>([]),
    [index, choose] = useState(0),
    [written, type] = useState(''),
    [paste, show] = useState(false),
    [err, warn] = useState(''),
    [working, busy] = useState(false),
    [drag, highlight] = useState(false)
  const input = useRef<HTMLInputElement>(null),
    next = useRef(1),
    urls = useRef<string[]>([]),
    alive = useRef(false),
    running = useRef(false)
  const item = tasks[index]
  function patch(id: number, v: Partial<Task>) {
    set((old) => old.map((t) => (t.id === id ? { ...t, ...v } : t)))
  }
  function append(more: File[], raw?: string) {
    const allowed = more.filter((f) => /^image\/(png|jpeg|webp)$/i.test(f.type) && f.size <= 15 * 1024 * 1024)
    if (tasks.length + allowed.length + (raw ? 1 : 0) > 12) return warn('一次最多 12 张截图。')
    if (!raw && (!allowed.length || allowed.length !== more.length))
      return warn('请选择 15 MB 以内的 PNG、JPG 或 WebP 截图。')
    warn('')
    const batch: Task[] = (raw ? [undefined] : allowed).map((file) => {
      const url = file && URL.createObjectURL(file)
      if (url) urls.current.push(url)
      return {
        id: next.current++,
        file,
        url,
        name: file?.name || '粘贴文字',
        raw,
        status: '等待识别',
        receipt: selected,
        values: {},
        weak: [],
        scope: 'total',
        window: 'total',
        when: now(),
      }
    })
    choose(tasks.length)
    set((old) => [...old, ...batch])
    show(false)
    type('')
  }
  useEffect(() => {
    alive.current = true
    if (files.length) append(files)
    return () => {
      alive.current = false
      urls.current.forEach((u) => URL.revokeObjectURL(u))
      window.xsjReader?.dispose()
    }
  }, [])
  useEffect(() => {
    const handler = (e: ClipboardEvent) => {
      const pics = Array.from(e.clipboardData?.files || [])
      if (!pics.length) return
      e.preventDefault()
      e.stopPropagation()
      append(pics)
    }
    window.addEventListener('paste', handler, true)
    return () => window.removeEventListener('paste', handler, true)
  })
  useEffect(() => {
    const t = tasks.find((x) => x.status === '等待识别')
    if (!t || running.current) return
    running.current = true
    patch(t.id, { status: '识别中' })
    ;(async () => {
      try {
        const { words, hash } = t.file
          ? await scan(t.file)
          : { words: textWords(t.raw || ''), hash: undefined }
        const { fields: values, weak, text, probable } = parse(words, films)
        const matched = selected && probable && selected !== probable ? '' : selected || probable
        if (!alive.current) return
        patch(t.id, {
          values: Object.fromEntries(Object.entries(values).map(([k, n]) => [k, String(n)])),
          weak,
          text,
          hash,
          status: '请确认',
          receipt: matched,
          warning: !Object.keys(values).length
            ? '未找到可用指标。可以手动填写，或换一张更清楚的截图。'
            : !matched
              ? '未能唯一确定作品，请选择对应的发布账号。'
              : undefined,
        })
      } catch (e) {
        if (alive.current)
          patch(t.id, {
            status: '识别失败',
            warning:
              location.protocol === 'file:' && !window.xsjReader
                ? '此离线版不含识别模型。可粘贴文字或打开完整版。'
                : '这张图没有识别成功，请更换清晰截图或手动补充。',
          })
      } finally {
        running.current = false
      }
    })()
  }, [tasks])
  async function save() {
    const v = films.find((v) => v.id === item.receipt)
    if (item.name === '体验截图.png' && v?.id !== 'r8') return warn('试用截图只能保存到对应的样片。')
    if (!v || !v.release.id) return warn('请先选择对应的作品及发布账号。')
    if (!capable(p.me, '运营复盘')) return warn('没有作品数据权限')
    const ts = new Date(item.when).getTime(),
      ago = { total: 0, '24h': 24, '72h': 72, '7d': 168 }[item.window]
    if (!Number.isFinite(ts) || ts > Date.now()) return warn('请选择已发生的统计时间。')
    if (ts + 59999 < Date.parse(v.release.at) + ago * 36e5)
      return warn('截图时刻早于发布或所选观察期，请调整时间。')
    const at = new Date(Math.max(ts, Date.parse(v.release.at) + ago * 36e5))
    if (at.getTime() > Date.now()) return warn('还未达到所选观察期。')
    const row: Capture = {
      window: item.window,
      receiptId: v.release.id,
      observedAt: at.toISOString(),
      scope: item.scope,
      source: item.raw ? '后台文字' : '截图确认',
      key: item.hash,
    }
    let num = 0
    for (const f of names) {
      const raw = item.values[f]?.trim()
      if (!raw) continue
      const n = Number(raw)
      if (
        !Number.isFinite(n) ||
        n < 0 ||
        n > 1e11 ||
        (f === 'finishRate' || f === 'hold3s' ? n > 100 : f !== 'avgWatchSec' && !Number.isInteger(n))
      )
        return warn('请检查' + fields[f] + '，百分比填 0 到 100。')
      row[f] = n
      num++
    }
    if (!num) return warn('请至少填写一个数据。')
    const previous = localData().filter((x) => x.receiptId === row.receiptId)
    if (
      (item.hash && previous.some((x) => x.key === item.hash)) ||
      v.records.some((r) => r.source === '截图确认 ' + item.hash)
    )
      return warn('该作品已收录这张截图，无需重复保存。')
    if (
      [...previous, ...v.records].some(
        (r) => r.window === row.window && row.scope === r.scope && r.observedAt === row.observedAt,
      )
    )
      return warn('这个时间已有一份记录，请核对截图时间。')
    busy(true)
    try {
      if (
        row.scope === 'organic' &&
        [row.plays, row.likes, row.comments, row.shares, row.saves].every((n) => n != null)
      ) {
        const { scope, key, ...metrics } = row
        const ok = await p.save((d) => {
          const c = currentCard(d, v.card)
          if (!receiptsFor(c).some((r) => r.id === row.receiptId)) throw Error('发布记录已更新')
          d.media.organic.push({
            ...metrics,
            source: key ? '截图确认 ' + key : metrics.source,
            commentHighlights: [],
          } as OrganicSnapshot)
        })
        if (!ok) return warn('保存失败，请核对发布记录。')
      } else {
        const key = storePrefix + JSON.stringify([row.receiptId, row.scope, row.window, row.observedAt])
        if (localStorage.getItem(key)) return warn('该时刻已记录。')
        localStorage.setItem(key, JSON.stringify(row))
      }
      recordOperation(p.me.id, '补录数据', v.title, v.card.id)
      changed()
      warn('')
      patch(item.id, { status: '已保存' })
      const next = tasks.findIndex((t) => t.id !== item.id && t.status !== '已保存')
      if (next === -1) {
        close()
        p.toast('已保存作品数据，截图未上传')
      } else choose(next)
    } catch {
      warn('浏览器未能保存记录，请检查存储空间。')
    } finally {
      busy(false)
    }
  }
  const ready = item && ['请确认', '识别失败'].includes(item.status)
  return (
    <Dialog title="导入作品数据" close={close} large={!!item}>
      <div
        className={'vi-upload' + (drag ? ' on' : '')}
        onDragOver={(e) => {
          e.preventDefault()
          e.stopPropagation()
          highlight(true)
        }}
        onDragLeave={() => highlight(false)}
        onDrop={(e) => {
          e.preventDefault()
          e.stopPropagation()
          highlight(false)
          append(Array.from(e.dataTransfer.files))
        }}
      >
        <input
          ref={input}
          type="file"
          hidden
          accept="image/png,image/webp,image/jpeg"
          aria-label="选择截图文件"
          multiple
          onChange={(e) => {
            append(Array.from(e.target.files || []))
            e.target.value = ''
          }}
        />
        {!item && !paste && (
          <button className="vi-drop" onClick={() => input.current?.click()}>
            <IconPhotoPlus size={34} />
            <b>拖入截图，或点击选择</b>
            <span>支持 Ctrl + V 粘贴 · 每批最多 12 张</span>
          </button>
        )}
        <div className="vi-flex vi-add">
          {!item && !paste && !selected && films.some((v) => v.id === 'r8') && (
            <button className="vi-link vi-demo" onClick={async () => append([await demoFile()])}>
              试用示例截图
            </button>
          )}
          {!!item && (
            <button className="vi-link" onClick={() => input.current?.click()}>
              <IconPhoto size={16} />
              继续添加
            </button>
          )}
          <button className="vi-link" onClick={() => show(!paste)}>
            <IconClipboard size={16} />
            {paste ? '返回截图' : '粘贴后台文字'}
          </button>
          <small>本机识别，仅保存确认后的数字</small>
        </div>
        {paste && (
          <div className="vi-text">
            <textarea
              value={written}
              onChange={(e) => type(e.target.value)}
              placeholder="粘贴视频标题和数据，例如 播放量 12860 完播率 36%"
            />
            <button className="vi-btn primary" disabled={!written.trim()} onClick={() => append([], written)}>
              识别文字
            </button>
          </div>
        )}
        {item && (
          <>
            <div className="vi-tasks">
              {tasks.map((t, i) => (
                <button
                  key={t.id}
                  aria-pressed={i === index}
                  onClick={() => {
                    warn('')
                    choose(i)
                  }}
                >
                  {t.status === '已保存' ? <IconCheck size={14} /> : i + 1} · {t.status}
                </button>
              ))}
            </div>
            <div className="vi-check">
              <div className="vi-preview">
                {item.url ? <img src={item.url} alt="待识别截图" /> : <pre>{item.raw}</pre>}
              </div>
              {!ready ? (
                <div className="vi-wait">
                  {item.status === '已保存' ? <IconCheck /> : <IconLoader2 className="vi-load" />}
                  <b>{item.status}</b>
                  <small>
                    {item.status === '已保存' ? '该条数据已归档' : '首次加载本机中文模型需要几秒钟'}
                  </small>
                </div>
              ) : (
                <div className="vi-form">
                  {item.warning && <p className="vi-note">{item.warning}</p>}
                  <label>
                    作品与发布账号
                    <select
                      aria-label="作品与发布账号"
                      value={item.receipt}
                      onChange={(e) => patch(item.id, { receipt: e.target.value, warning: undefined })}
                    >
                      <option value="">选择已发布作品</option>
                      {films.map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.title} · {f.channel} / {f.release.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <div className="vi-sides">
                    <label>
                      数据范围
                      <select
                        value={item.scope}
                        onChange={(e) => patch(item.id, { scope: e.target.value as Capture['scope'] })}
                      >
                        <option value="total">平台总量</option>
                        <option value="organic">明确标注自然流量</option>
                      </select>
                    </label>
                    <label>
                      观察期
                      <select
                        value={item.window}
                        onChange={(e) => patch(item.id, { window: e.target.value as Span })}
                      >
                        {spans.map((s) => (
                          <option key={s} value={s}>
                            {s === 'total' ? '截至截图时' : labels[s]}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <label>
                    截图统计时间
                    <input
                      type="datetime-local"
                      value={item.when}
                      max={now()}
                      onChange={(e) => patch(item.id, { when: e.target.value })}
                    />
                  </label>
                  <div className="vi-fields">
                    {names.map((f) => (
                      <label key={f} className={item.weak.includes(f) ? 'check' : ''}>
                        {fields[f]}
                        {f === 'avgWatchSec' ? ' (秒)' : f === 'hold3s' || f === 'finishRate' ? ' (%)' : ''}
                        <input
                          type="number"
                          aria-label={fields[f]}
                          min="0"
                          step="any"
                          placeholder="—"
                          value={item.values[f] ?? ''}
                          onChange={(e) =>
                            patch(item.id, {
                              values: { ...item.values, [f]: e.target.value },
                              weak: item.weak.filter((k) => k !== f),
                            })
                          }
                        />
                      </label>
                    ))}
                  </div>
                  <small>
                    {item.weak.length ? '橙色字段请重点核对。' : ''}未识别的可以留空，缺失数据不补零。
                  </small>
                  {item.text && (
                    <details>
                      <summary>查看识别原文</summary>
                      <pre>{item.text}</pre>
                    </details>
                  )}
                </div>
              )}
            </div>
          </>
        )}
        {err && (
          <p className="vi-note" role="alert">
            {err}
          </p>
        )}
        {item && (
          <footer>
            <button
              className="vi-link"
              disabled={working || item.status === '识别中'}
              onClick={() => {
                set((old) => old.filter((t) => t.id !== item.id))
                choose(0)
                warn('')
              }}
            >
              <IconX size={14} />
              移除此项
            </button>
            <button className="vi-btn primary" disabled={!ready || working} onClick={save}>
              {tasks.filter((t) => t.status !== '已保存').length > 1 ? '保存并继续' : '确认保存'}
            </button>
          </footer>
        )}
      </div>
    </Dialog>
  )
}
