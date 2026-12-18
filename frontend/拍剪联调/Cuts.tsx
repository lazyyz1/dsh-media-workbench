import { useRef, useState, useEffect } from 'react'
import { IconUpload } from '@tabler/icons-react'
export { Viewing } from './Review'
import { type DetailProps, type Clip, latest, log, name, stamp, uid, example } from './model'
import { Drive } from './shared'
import { canDeliver } from './permissions'
import { nextRev, stage } from './model'
import { mediaFile, deleteMedia } from './media'
import { extract } from './connections'

export function Delivery(p: DetailProps) {
  const { c, me, db, update, toast } = p
  const last = latest(c),
    first = !last,
    kind = first ? '初剪' : '精剪'
  const [link, url] = useState(''),
    [file, attach] = useState<File>(),
    [sample, pick] = useState(false)
  const [busy, wait] = useState(false),
    [error, warn] = useState('')
  const input = useRef<HTMLInputElement>(null),
    test = useRef<HTMLVideoElement>(null)
  const [local, view] = useState('')
  useEffect(() => {
    if (!file) {
      view('')
      return
    }
    const u = URL.createObjectURL(file)
    view(u)
    return () => URL.revokeObjectURL(u)
  }, [file])
  function select(f?: File) {
    if (!f) return
    if (!/^video\//.test(f.type)) return warn('请选择视频文件')
    pick(false)
    attach(f)
    warn('')
  }
  async function deliver() {
    if (busy) return
    const id = uid(),
      rev = nextRev(c)
    const share = sample ? example + c.id + '/v' + rev : extract(link)
    if (file && (!test.current || !test.current.videoWidth))
      return warn('请等试播载入，无法播放时请换文件或只贴云盘链接')
    if (!share && !file) return warn('请粘贴云盘链接或拖入审片视频')
    if (link.trim() && !share) return warn('请核对云盘 HTTPS 链接')
    if (share && share === c.raw) return warn('这是原片地址，请核对剪映导出的审片版本')
    wait(true)
    let source = ''
    if (sample && !document.documentElement.hasAttribute('data-no-samples'))
      source = first ? 'media/2.mp4' : 'media/1.mp4'
    if (file) {
      try {
        await mediaFile('file:' + id, file)
        source = 'file:' + id
      } catch {
        wait(false)
        return warn('本机没有足够空间保存试播文件，请改贴云盘链接。')
      }
    }
    const clip: Clip = {
      id,
      kind,
      rev,
      link: share,
      file: file?.name || kind + ' V' + rev,
      source,
      when: stamp(),
      by: me.id,
      notes: [],
      scriptRevision: c.revision,
    }
    if (
      await update(
        (x) => {
          if (!canDeliver(x, me) || nextRev(x) !== rev || (!!share && share === x.raw))
            throw Error('版本或交片权限已变化')
          if (stage(x) === '待审片') latest(x)!.supersededBy = clip.id
          x.clips.push(clip)
          if (sample) x.thumb = first ? 'media/2.jpg' : 'media/1.jpg'
          if (file && test.current?.videoWidth) {
            const frame = document.createElement('canvas')
            frame.width = 180
            frame.height = Math.min(
              320,
              Math.round((180 * test.current.videoHeight) / test.current.videoWidth),
            )
            frame.getContext('2d')?.drawImage(test.current, 0, 0, frame.width, frame.height)
            x.thumb = frame.toDataURL('image/jpeg', 0.7)
          }
          log(x, me, '交' + kind + ' V' + rev + ' 给 ' + name(db, c.judge))
        },
        first ? '初剪已交，可以直接做精剪' : '精剪已交，等待审片人确认',
      )
    ) {
      attach(undefined)
      url('')
      pick(false)
      warn('')
    } else if (file) await deleteMedia(source)
    wait(false)
  }
  return (
    <div className="stack">
      <div className="crew-note-line"><strong>原片已接收</strong>　{name(db,c.rawProvidedBy||c.worker)} 交片　·　{name(db,me.id)} 剪辑{c.footageMemo && <p>{c.footageMemo}</p>}</div>
      <Drive label="下载原片" toast={toast} url={c.raw} />
      {c.rawNote && <small>网盘提取码　{c.rawNote}</small>}
      <div className="mutebox">
        {first
          ? '用剪映完成初剪，核对内容顺序、口播和收音。'
          : '用剪映完成字幕、画面和声音，核对本次导出的最终文件。'}
        {first ? '提交后不用等审片即可继续精剪。' : '审片人 ' + name(db, c.judge) + ' 确认后才能发布。'}
      </div>
      <label>
        {kind}云盘链接
        <input
          type="text"
          placeholder="粘贴分享内容，自动取出链接"
          value={link}
          onChange={(e) => {
            url(e.target.value)
            pick(false)
            warn('')
          }}
        />
      </label>
      <input
        type="file"
        accept="video/*"
        hidden
        ref={input}
        onChange={(e) => {
          select(e.target.files?.[0])
          e.target.value = ''
        }}
      />
      <button
        className="drop small"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault()
          e.stopPropagation()
          select(e.dataTransfer.files[0])
        }}
        onClick={() => input.current?.click()}
      >
        <IconUpload size={19} />
        {file?.name || '或拖入审片视频 / 选择文件'}
        <small>本机演示保存至当前浏览器。跨设备审片请同时贴云盘链接。</small>
      </button>
      {file && local && (
        <>
          <video
            ref={test}
            className="test-video"
            src={local}
            controls
            playsInline
            preload="auto"
            onError={() => warn('无法试播，请换文件或只贴云盘链接')}
          />
          <button className="link3" onClick={() => attach(undefined)}>
            移除本机视频
          </button>
        </>
      )}
      {sample && <small>已选用内置样片与演示链接</small>}
      {error && <div role="alert">{error}</div>}
      <div className="between">
        <button
          className="link3"
          onClick={() => {
            pick(true)
            url('')
            attach(undefined)
            warn('')
          }}
        >
          填入演示
        </button>
        <button className="btn primary" disabled={busy} onClick={deliver}>
          {busy
            ? '正在保存…'
            : first
              ? '交初剪，继续精剪'
              : last?.kind === '精剪'
                ? '重新提交精剪'
                : '交精剪给老板'}
        </button>
      </div>
    </div>
  )
}
