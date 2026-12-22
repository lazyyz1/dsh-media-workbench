import {post} from '../../session'
import { useEffect, useRef, useState, type ComponentPropsWithRef } from 'react'
import { type Clip, type Evidence, type VideoBreakdown, type Comment, clock } from '../model'
import { previewSource, mediaFile, frameThumb } from '../media'

export const stampMs = (ms: number) => clock(ms / 1000) + '.' + String(Math.round(ms) % 1000).padStart(3, '0')
export type Point = Evidence & { scope?: 'all' | 'time'; text?: string; frame?: string }
export const commentPoint = (cardId: string, v: Clip, n: Comment): Point => ({
  cardId,
  clipId: v.id,
  scope: n.scope,
  startMs: Math.round(n.at * 1000),
  text: n.text,
  frame: n.frame,
  frameKey: n.frameKey,
})
export function useMediaSource(
  v: Clip,
  load: (s: string) => void,
  fail: (b: boolean) => void,
  temporary?: File,
) {
  useEffect(() => {
    if (temporary) return
    let live = true,
      tmp = ''
    load('')
    fail(false)
    let timer=0,handle=''
    async function renew(){
      try{
        const grant=await post('/videos/'+v.videoId+'/cuts/'+v.id+'/playback',handle?{handle}:{})
        if(!live)return
        if(grant.videoId!==v.videoId||grant.cutVersionId!==v.id||!/^[-\w]+$/.test(grant.handle))throw Error()
        handle=grant.handle
        load('/media/api/v1/playback/'+handle)
        timer=window.setTimeout(renew,Math.max(1000,grant.expiresAt-Date.now()-20000))
      }catch{if(live){load('');fail(true)}}
    }
    if(v.videoId)renew()
    else fail(true)
    return () => {
      clearTimeout(timer)
      live = false
      if (tmp) URL.revokeObjectURL(tmp)
    }
  }, [v.id, v.source, temporary])
}
export function seek(el: HTMLVideoElement, ms: number) {
  if (!Number.isFinite(ms) || !Number.isFinite(el.duration)) return
  el.pause()
  el.currentTime = Math.max(0, Math.min(el.duration, ms / 1000))
}
export function Timeline({ at, len, jump }: { at: number; len: number; jump: (seconds: number) => void }) {
  return (
    <input
      aria-label="播放进度"
      type="range"
      step="0.001"
      min={0}
      max={len || 1}
      value={at}
      onChange={(e) => jump(Number(e.target.value))}
      style={{ background: 'linear-gradient(to right,#82a9ff ' + (100 * at) / (len || 1) + '%,#526078 0)' }}
    />
  )
}
type PlayerProps =
  | { mode: 'review'; videoProps: ComponentPropsWithRef<'video'> }
  | {
      mode: 'breakdown' | 'readonly'
      clip: Clip
      data: VideoBreakdown
      point: Point
      locate: (p: Point) => void
      mark?: (ms: number) => void
    }
export default function MediaPlayer(props: PlayerProps) {
  if (props.mode === 'review') return <video data-mode="review" {...props.videoProps} />
  return <EvidencePlayer key={'player:' + props.clip.id} {...props} />
}
function EvidencePlayer({
  clip: v,
  data,
  point,
  locate,
  mode,
  mark,
}: Exclude<PlayerProps, { mode: 'review' }>) {
  const [src, load] = useState(''),
    [bad, fail] = useState(false),
    [duration, setDuration] = useState(0),
    [at, setAt] = useState(0)
  const video = useRef<HTMLVideoElement>(null)
  useMediaSource(v, load, fail)
  const [still, setStill] = useState('')
  useEffect(() => {
    let live = true,
      url = ''
    setStill('')
    if (point.frameKey)
      mediaFile(point.frameKey)
        .then((f) => {
          if (live && f) {
            url = URL.createObjectURL(f)
            setStill(url)
          }
        })
        .catch(() => {})
    return () => {
      live = false
      if (url) URL.revokeObjectURL(url)
    }
  }, [point])
  useEffect(() => {
    const el = video.current
    if (!el || !duration || point.cardId !== data.cardId || point.clipId !== v.id || point.scope === 'all')
      return
    if (point.startMs > duration * 1000) {
      el.pause()
      return
    }
    seek(el, point.startMs)
  }, [duration, point, src, v.id, data.cardId])
  const marks = [
    ...data.segments.map((s) => ({ point: s, label: s.subject, kind: s.mark })),
    ...v.notes
      .filter((n) => !n.withdrawnAt && n.scope !== 'all')
      .map((n) => ({ point: commentPoint(data.cardId, v, n), kind: '审片', label: n.text })),
  ]
  const len = duration || Math.max(1, ...marks.map((m) => m.point.startMs / 1000 + 1))
  const excerpt =
    point.text ||
    data.segments.find((s) => s.startMs <= point.startMs && s.endMs > point.startMs)?.speech ||
    data.copyCraft.transcript
  return (
    <section className="evidence-player" data-mode={mode} data-clip={v.id}>
      {src && !bad ? (
        <video
          ref={video}
          playsInline
          controls
          src={src}
          onError={() => fail(true)}
          onLoadedMetadata={(e) => setDuration(e.currentTarget.duration)}
          onTimeUpdate={(e) => setAt(e.currentTarget.currentTime)}
        />
      ) : (
        <div className="evidence-fallback">
          {(still || frameThumb(point.frame)) && (
            <img alt="证据截帧" src={still || frameThumb(point.frame)} />
          )}
          <b>本版无本机视频 · {point.scope === 'all' ? '整片' : stampMs(point.startMs)}</b>
          <span>{excerpt || '暂无对应文字或截帧'}</span>
        </div>
      )}
      <div className="mark-track">
        <Timeline
          at={src && !bad ? at : point.startMs / 1000}
          len={len}
          jump={(s) => locate({ cardId: data.cardId, clipId: v.id, startMs: Math.round(s * 1000) })}
        />
        {marks.map(({ point: p, kind, label }, i) => (
          <button
            key={'point:' + i}
            title={kind + ' · ' + stampMs(p.startMs) + ' ' + label}
            data-kind={kind}
            style={{ left: Math.min(100, (100 * p.startMs) / 1000 / len) + '%' }}
            onClick={() => locate({ ...p, text: label })}
          />
        ))}
      </div>
      <div className="between">
        <small>
          {point.scope === 'all' ? '整片意见' : stampMs(src && !bad ? at * 1000 : point.startMs)} · V{v.rev}
        </small>
        {mode === 'breakdown' && (
          <button
            className="link3"
            onClick={() => {
              video.current?.pause()
              mark?.(Math.round((video.current?.currentTime ?? point.startMs / 1000) * 1000))
            }}
          >
            ＋ 此处打点
          </button>
        )}
      </div>
      {point.scope === 'all' && <p>{point.text}</p>}
      {src && !bad && duration > 0 && data.segments.length > 0 && (
        <Keyframes src={src} data={data} locate={locate} />
      )}
      {duration > 0 && point.startMs > duration * 1000 && <p>证据超出本版时长，请核对版本。</p>}
    </section>
  )
}

// Decode on a separate element so gallery generation never moves the visible playhead.
function Keyframes({ src, data, locate }: { src: string; data: VideoBreakdown; locate: (p: Point) => void }) {
  const [frames, set] = useState<Record<number, string>>({})
  const points = data.segments.slice(0, 8)
  const times = points.map((s) => s.startMs).join(',')
  useEffect(() => {
    const el = document.createElement('video'),
      canvas = document.createElement('canvas')
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    el.muted = true
    let i = 0,
      live = true
    const samples = times.split(',').map(Number)
    function next() {
      if (!live || i >= samples.length || samples[i] > el.duration * 1000) return
      el.currentTime = samples[i] / 1000
    }
    el.onloadedmetadata = next
    el.onseeked = () => {
      if (!live || !el.videoWidth || !el.videoHeight) return
      const ms = samples[i++]
      canvas.width = 104
      canvas.height = Math.round((104 * el.videoHeight) / el.videoWidth)
      ctx!.drawImage(el, 0, 0, canvas.width, canvas.height)
      const frame = canvas.toDataURL('image/jpeg', 0.8)
      set((old) => ({ ...old, [ms]: frame }))
      next()
    }
    el.src = src
    return () => {
      live = false
      el.onloadedmetadata = el.onseeked = null
      el.removeAttribute('src')
      el.load()
    }
  }, [src, times])
  return (
    <div className="gallery" aria-label="关键帧画廊">
      {points.map((s) => (
        <button key={'frame:' + s.id} onClick={() => locate(s)}>
          {frames[s.startMs] && <img src={frames[s.startMs]} alt={s.subject} />}
          {stampMs(s.startMs)}
        </button>
      ))}
    </div>
  )
}
