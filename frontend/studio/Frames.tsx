import React, { useEffect, useRef, useState } from 'react'
import {
  IconX,
  IconArrowUpRight,
  IconSquare,
  IconPencil,
  IconArrowBackUp,
  IconCheck,
  IconChevronLeft,
  IconChevronRight,
  IconDownload,
  IconCamera,
} from '@tabler/icons-react'
import { Comment, Video, clock, uid, stamp } from './model'
import { mediaFile, deleteMedia, frameThumb } from './media'
import './frames.css'
type Point = { x: number; y: number }
type Shape = { kind: string; color: string; points: Point[] }
function paint(c: HTMLCanvasElement, b: HTMLCanvasElement, shapes: Shape[]) {
  const ctx = c.getContext('2d')!
  ctx.drawImage(b, 0, 0)
  for (const s of shapes) {
    const a = s.points[0],
      z = s.points[s.points.length - 1],
      dx = z.x - a.x,
      dy = z.y - a.y,
      u = Math.max(2.5, Math.max(c.width, c.height) / 210)
    ctx.strokeStyle = s.color
    ctx.fillStyle = s.color
    ctx.lineWidth = u
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.shadowColor = '#061330aa'
    ctx.shadowBlur = 0.8 * u
    ctx.beginPath()
    if (Math.hypot(dx, dy) < u && s.points.length <= 2) {
      ctx.arc(a.x, a.y, 3 * u, 0, Math.PI * 2)
      ctx.stroke()
      continue
    }
    if (s.kind === 'box') ctx.strokeRect(a.x, a.y, dx, dy)
    else if (s.kind === 'pen') {
      ctx.moveTo(a.x, a.y)
      s.points.forEach((q) => ctx.lineTo(q.x, q.y))
      ctx.stroke()
    } else {
      const theta = Math.atan2(dy, dx)
      ctx.moveTo(a.x, a.y)
      ctx.lineTo(z.x, z.y)
      for (const side of [-1, 1]) {
        ctx.moveTo(z.x, z.y)
        ctx.lineTo(z.x - 5 * u * Math.cos(theta + 0.48 * side), z.y - 5 * u * Math.sin(theta + 0.48 * side))
      }
      ctx.stroke()
    }
  }
}
export function FrameEditor({
  video,
  v,
  who,
  close,
  save,
  initial,
}: {
  initial?: string
  video: HTMLVideoElement
  v: Video
  who: string
  close: () => void
  save: (c: Comment) => Promise<boolean>
}) {
  const [shapes, all] = useState<Shape[]>([]),
    [brush, tool] = useState('box'),
    [color, ink] = useState('#ff4d43'),
    [at, time] = useState(video.currentTime),
    [note, text] = useState(initial || ''),
    [category, tag] = useState('画面'),
    [message, alert] = useState(''),
    [busy, work] = useState(false)
  const retry = useRef(0)
  const [ratio, aspect] = useState(9 / 16),
    [seeking, setSeeking] = useState(false),
    [ready, loaded] = useState(false)
  const canvas = useRef<HTMLCanvasElement>(null),
    base = useRef(document.createElement('canvas')),
    line = useRef<Shape | null>(null)
  function grab() {
    const out = canvas.current,
      b = base.current
    if (!out || video.readyState < 2 || !video.videoWidth || video.seeking) return
    const scale = Math.min(1, 1440 / Math.max(video.videoWidth, video.videoHeight))
    b.width = out.width = Math.round(video.videoWidth * scale)
    b.height = out.height = Math.round(video.videoHeight * scale)
    aspect(out.width / out.height)
    const pen = b.getContext('2d')!
    try {
      pen.drawImage(video, 0, 0, b.width, b.height)
      const alpha = pen.getImageData(Math.floor(b.width / 2), Math.floor(b.height / 2), 1, 1).data[3]
      if (alpha === 0 && retry.current < 2) {
        retry.current++
        setSeeking(true)
        video.currentTime = video.currentTime
        return
      }
      if (!alpha) {
        loaded(false)
        alert('当前视频画面还未就绪，请拖动进度条选择画面。')
        setSeeking(false)
        return
      }
      retry.current = 0
      paint(out, b, [])
      all([])
      time(video.currentTime)
      loaded(true)
      alert('')
    } catch {
      alert('浏览器不允许读取此文件的画面，请在本机预览服务中使用截图，或重新选择本地视频。')
    }
    setSeeking(false)
  }
  useEffect(() => {
    video.pause()
    video.addEventListener('loadeddata', grab)
    video.addEventListener('seeked', grab)
    grab()
    return () => {
      video.removeEventListener('loadeddata', grab)
      video.removeEventListener('seeked', grab)
    }
  }, [video])
  const go = (s: number) => {
    if (!isFinite(video.duration) || shapes.length || busy) return
    const n = Math.max(0, Math.min(video.duration - 0.002, s))
    if (Math.abs(n - video.currentTime) < 0.0001) return
    setSeeking(true)
    video.currentTime = n
    time(n)
  }
  const point = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    return {
      x: ((e.clientX - r.left) * e.currentTarget.width) / r.width,
      y: ((e.clientY - r.top) * e.currentTarget.height) / r.height,
    }
  }
  function down(e: React.PointerEvent<HTMLCanvasElement>) {
    if (!ready || seeking || busy) return
    e.currentTarget.setPointerCapture(e.pointerId)
    line.current = { color, kind: brush, points: [point(e)] }
  }
  function move(e: React.PointerEvent<HTMLCanvasElement>) {
    if (!line.current) return
    const s = line.current
    s.points = s.kind === 'pen' ? [...s.points, point(e)] : [s.points[0], point(e)]
    paint(e.currentTarget, base.current, [...shapes, s])
  }
  function up(e: React.PointerEvent<HTMLCanvasElement>) {
    if (!line.current) return
    move(e)
    all([...shapes, line.current])
    line.current = null
  }
  function undo(empty = false) {
    const next = empty ? [] : shapes.slice(0, -1)
    all(next)
    paint(canvas.current!, base.current, next)
  }
  async function send() {
    if (!ready || busy || seeking) return
    if (!note.trim() && !shapes.length) {
      alert('请在画面上标记或填写批注')
      return
    }
    const c = canvas.current!
    work(true)
    let added = ''
    try {
      const blob = await new Promise<Blob>((resolve, reject) =>
        c.toBlob((b) => (b ? resolve(b) : reject()), 'image/jpeg', 0.94),
      )
      const id = uid(),
        key = 'frame:' + id + '-' + uid()
      added = key
      await mediaFile(key, new File([blob], 'frame.jpg', { type: blob.type }))
      const mini = document.createElement('canvas'),
        factor = 128 / Math.max(c.width, c.height)
      mini.width = c.width * factor
      mini.height = c.height * factor
      mini.getContext('2d')!.drawImage(c, 0, 0, mini.width, mini.height)
      const ok = await save({
        id,
        who,
        time: stamp(),
        at,
        rev: v.rev,
        text: note.trim() || '请查看标记位置',
        done: false,
        category,
        frame: mini.toDataURL('image/jpeg', 0.68),
        frameKey: key,
        frameSource: v.source,
      })
      if (!ok) {
        await deleteMedia(key)
        work(false)
        alert('保存未成功，请核对当前版本后再试。')
      }
    } catch {
      if (added) await deleteMedia(added)
      work(false)
      alert('截图保存失败，请检查当前浏览器的可用存储。')
    }
  }
  return (
    <div className="overlay3">
      <section className="frame-editor" role="dialog" aria-label="截帧批注">
        <div className="m-head">
          <h3 className="row3">
            <IconCamera size={21} />
            截帧批注
          </h3>
          <span className="cut3">
            V{v.rev}　{v.title}
          </span>
          <button
            className="icon-btn"
            title="关闭"
            disabled={busy}
            onClick={() => {
              if (!shapes.length || window.confirm('放弃未保存的画面标记？')) close()
            }}
          >
            <IconX />
          </button>
        </div>
        <div className="fe-grid">
          <div className="fe-player">
            <div className="fe-image">
              <canvas
                ref={canvas}
                onPointerDown={down}
                onPointerMove={move}
                onPointerUp={up}
                onPointerCancel={() => {
                  line.current = null
                  paint(canvas.current!, base.current, shapes)
                }}
                style={{ aspectRatio: String(ratio), width: 'min(100cqw, ' + ratio * 100 + 'cqh)' }}
              />
              {!ready && <small>{message || '正在读取画面…'}</small>}
            </div>
            <div className="fe-time">
              <button disabled={!!shapes.length || seeking} onClick={() => go(at - 1 / 25)}>
                <IconChevronLeft size={15} />
                前一格
              </button>
              <strong>
                {clock(at)}.
                {Math.floor((at % 1) * 1000)
                  .toString()
                  .padStart(3, '0')}
              </strong>
              <button disabled={!!shapes.length || seeking} onClick={() => go(at + 1 / 25)}>
                后一格
                <IconChevronRight size={15} />
              </button>
            </div>
            <input
              aria-label="选取截图时间"
              type="range"
              value={at}
              step=".01"
              min="0"
              max={video.duration || v.seconds || 1}
              disabled={!!shapes.length || busy}
              onChange={(e) => go(+e.target.value)}
            />
          </div>
          <div className="fe-panel">
            <h4>标记画面</h4>
            <div className="fe-tools">
              {[
                ['box', '矩形', IconSquare],
                ['arrow', '箭头', IconArrowUpRight],
                ['pen', '画笔', IconPencil],
              ].map(([k, n, I]: any) => (
                <button
                  className={'btn ' + (brush === k ? 'accent3' : '')}
                  key={'tool:' + k}
                  onClick={() => tool(k)}
                >
                  <I size={16} />
                  {n}
                </button>
              ))}
            </div>
            <div className="row3 fe-ink">
              {['#ff4d43', '#ffd23e', '#20d4bc', '#ffffff'].map((x, i) => (
                <button
                  key={'ink:' + x}
                  onClick={() => ink(x)}
                  aria-label={['红色', '黄色', '青色', '白色'][i]}
                  style={{ background: x }}
                >
                  {x === color && <IconCheck size={15} color="#202c3c" />}
                </button>
              ))}
              <button className="link3" disabled={!shapes.length} onClick={() => undo()}>
                <IconArrowBackUp size={15} />
                撤销
              </button>
              <button className="link3" disabled={!shapes.length} onClick={() => undo(true)}>
                清空
              </button>
            </div>
            <small className="muted3">
              {shapes.length
                ? '清空标记后可重新选帧。'
                : '拖动进度条选帧，按 0.04 秒微调。在画面上拖动即可标记。'}
            </small>
            <select
              className="input"
              aria-label="问题类型"
              value={category}
              onChange={(e) => tag(e.target.value)}
            >
              {['画面', '字幕花字', '脚本', '节奏', '声音'].map((c) => (
                <option key={'category:' + c}>{c}</option>
              ))}
            </select>
            <textarea
              className="input"
              rows={4}
              placeholder="写下这一帧的具体修改意见…"
              value={note}
              onChange={(e) => text(e.target.value)}
            />
            {message && <small style={{ color: 'var(--red)' }}>{message}</small>}
            <button className="btn primary" disabled={!ready || busy || seeking} onClick={send}>
              <IconCheck size={17} />
              {busy ? '正在保存' : '保存截图与批注'}
            </button>
          </div>
        </div>
      </section>
    </div>
  )
}
export function FrameImage({ c }: { c: Comment }) {
  const [enlarged, view] = useState(false),
    [url, source] = useState('')
  useEffect(() => {
    let live = true,
      local = ''
    if (c.frameKey && enlarged)
      mediaFile(c.frameKey)
        .then((b) => {
          if (live && b) {
            local = URL.createObjectURL(b)
            source(local)
          }
        })
        .catch(() => {})
    return () => {
      live = false
      if (local) URL.revokeObjectURL(local)
    }
  }, [enlarged, c.frameKey])
  if (!frameThumb(c.frame)) return null
  return (
    <>
      <button
        className="fe-thumb"
        title="查看截帧批注"
        onClick={() => {
          source('')
          view(true)
        }}
      >
        <img alt="截帧标记" src={c.frame} />
        <span>{c.category} · 查看大图</span>
      </button>
      {enlarged && (
        <div className="overlay3 fe-full" onClick={() => view(false)}>
          <div onClick={(e) => e.stopPropagation()}>
            <div className="r3">
              <b>
                V{c.rev}　{clock(c.at)}　{c.who}
              </b>
              <div className="row3">
                <a href={url || c.frame} className="link3" download={'批注-' + c.id + '.jpg'}>
                  <IconDownload size={16} />
                  保存图片
                </a>
                <button className="icon-btn" onClick={() => view(false)}>
                  <IconX />
                </button>
              </div>
            </div>
            <img src={url || c.frame} alt={c.text} />
            <p>{c.text}</p>
          </div>
        </div>
      )}
    </>
  )
}
