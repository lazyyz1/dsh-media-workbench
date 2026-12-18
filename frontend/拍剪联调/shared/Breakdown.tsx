import { useState } from 'react'
import { type Card, type Segment, type VideoBreakdown, type Receipt, facts, uid } from '../model'
import { stampMs, type Point } from './MediaPlayer'
export const sourceName = (r: Receipt) =>
  r.contentSource === 'manual'
    ? '人工确认'
    : r.contentSource === 'link_parsed'
      ? '分享链接解析'
      : '卡片回退 · 实际文案暂未采集'
const layers = ['一句话主线', '面向谁', '观众获得什么', '最值得借鉴']
const fields = {
  subject: '讲什么',
  role: '起什么作用',
  progression: '前后推进',
  shot: '画面景别',
  speech: '口播花字',
  technique: '剪辑手法',
}
const copyFields = {
  transcript: '实际口播',
  subtitles: '字幕与花字',
  hook: '前 3 秒钩子',
  argument: '主线论据',
  audience: '筛人话术',
  cta: '结尾 CTA',
}
const tags = ['高光', '筛人', '踩坑', '转化'] as const
export function newSegment(b: VideoBreakdown, startMs: number): Segment {
  return {
    id: uid(),
    cardId: b.cardId,
    clipId: b.clipId,
    startMs,
    endMs: startMs + 3000,
    subject: '',
    role: '',
    progression: '',
    shot: '',
    speech: '',
    technique: '',
    mark: '高光',
    factKind: 'fact',
  }
}
type Props = {
  c: Card
  b: VideoBreakdown
  edit: boolean
  locate: (p: Point) => void
  draft?: Segment
  setDraft: (s?: Segment) => void
  save: (b: VideoBreakdown) => Promise<boolean>
}
export default function Breakdown({ c, b, edit, locate, draft, setDraft, save }: Props) {
  const [form, set] = useState<VideoBreakdown>()
  const [error, warn] = useState('')
  const [full, expand] = useState(false)
  const lineEvidence = layers.map((_, i) => b.segments.find((s) => s.id === b.lineEvidence?.[i]))
  const copy = b.copyCraft
  const scripts = c.scriptVersions
  const receipts = c.receipts.filter((r) => r.clipId === b.clipId)
  const original = scripts.find((s) => s.revision === 1)
  const shooting = scripts.find((s) => s.revision === copy.shootingRevision)
  const texts = [
    ['原始稿', original?.original || original?.body],
    ['最终拍摄稿', shooting?.body],
    ['成片实际口播', copy.transcript],
    ['成片字幕花字', copy.subtitles],
    ...receipts.map((r) => [
      '发布正文 · ' + r.platform + ' / ' + r.name + ' · ' + sourceName(r),
      r.contentSource === 'card_fallback'
        ? ''
        : [r.actualTitle || '标题暂未采集', r.actualBody || '正文暂未采集'].join('\n'),
    ]),
  ]
  if (!receipts.length) texts.push(['各平台实际发布正文', ''])
  async function saveSegment() {
    if (!draft) return
    if (
      ![draft.startMs, draft.endMs].every(Number.isSafeInteger) ||
      draft.startMs < 0 ||
      draft.startMs >= draft.endMs ||
      !draft.subject.trim()
    )
      return warn('请填写内容与有效的起止毫秒，结束时间需大于开始时间。')
    const segments = [...b.segments.filter((s) => s.id !== draft.id), draft].sort(
      (a, b) => a.startMs - b.startMs,
    )
    if (await save({ ...b, segments })) {
      locate(draft)
      setDraft()
      warn('')
    }
  }
  return (
    <div className="stack">
      <div className="between">
        <h3>一眼读懂四句话</h3>
        {edit && (
          <button className="link3" onClick={() => set(form ? undefined : structuredClone(b))}>
            {form ? '取消编辑' : '编辑四句话与手法'}
          </button>
        )}
      </div>
      {form ? (
        <div className="stack nested">
          {layers.map((l, i) => (
            <label key={'line:' + i}>
              {l}
              <input
                value={form.fourLines[i]}
                onChange={(e) => {
                  const next = structuredClone(form)
                  next.fourLines[i] = e.target.value
                  set(next)
                }}
              />
              <select
                aria-label={l + '证据'}
                value={form.lineEvidence?.[i] || ''}
                onChange={(e) => {
                  const next = structuredClone(form)
                  ;(next.lineEvidence ??= ['', '', '', ''])[i] = e.target.value
                  set(next)
                }}
              >
                <option value="">未关联证据</option>
                {b.segments.map((s) => (
                  <option key={'line-ref:' + s.id} value={s.id}>
                    {stampMs(s.startMs)} · {s.subject}
                  </option>
                ))}
              </select>
            </label>
          ))}
          {(['visualCraft', 'editCraft', 'missingNotes'] as const).map((k, i) => (
            <label key={'craft:' + k}>
              {['画面与拍摄', '剪辑与视听', '缺失材料说明'][i]}
              <textarea value={form[k]} onChange={(e) => set({ ...form, [k]: e.target.value })} />
            </label>
          ))}
          {Object.entries(copyFields).map(([k, label]) => (
            <label key={'copy:' + k}>
              {label}
              <textarea
                value={form.copyCraft[k as keyof typeof copyFields]}
                onChange={(e) => set({ ...form, copyCraft: { ...form.copyCraft, [k]: e.target.value } })}
              />
            </label>
          ))}
          <button
            className="btn primary"
            onClick={async () => {
              if (await save({ ...form, segments: b.segments })) set(undefined)
            }}
          >
            保存拆解卡
          </button>
        </div>
      ) : (
        <div className="four-lines">
          {layers.map((l, i) => (
            <div key={'line:' + i}>
              <small>{l}</small>
              <p>{b.fourLines[i] || '待补充'}</p>
              {lineEvidence[i] && (
                <button className="link3" onClick={() => locate(lineEvidence[i]!)}>
                  {stampMs(lineEvidence[i]!.startMs)}
                </button>
              )}
            </div>
          ))}
        </div>
      )}
      {b.missingNotes && <p className="notice">{b.missingNotes}</p>}
      <div className="between">
        <h3>分段结构时间轴</h3>
        {edit && (
          <button className="link3" onClick={() => setDraft(newSegment(b, b.segments.at(-1)?.endMs || 0))}>
            ＋ 新增片段
          </button>
        )}
      </div>
      {edit && draft && (
        <div className="segment-edit nested">
          {(['startMs', 'endMs'] as const).map((k) => (
            <label key={'ms:' + k}>
              {k === 'startMs' ? '起点' : '终点'}（毫秒）
              <input
                type="number"
                min="0"
                value={draft[k]}
                onChange={(e) => setDraft({ ...draft, [k]: Number(e.target.value) })}
              />
            </label>
          ))}
          {Object.entries(fields).map(([k, title]) => (
            <label key={'field:' + k}>
              {title}
              <input
                value={draft[k as keyof typeof fields]}
                onChange={(e) => setDraft({ ...draft, [k]: e.target.value })}
              />
            </label>
          ))}
          <label>
            证据标记
            <select
              value={draft.mark}
              onChange={(e) => setDraft({ ...draft, mark: e.target.value as Segment['mark'] })}
            >
              {tags.map((t) => (
                <option key={'tag:' + t}>{t}</option>
              ))}
            </select>
          </label>
          <label>
            事实分层
            <select
              value={draft.factKind}
              onChange={(e) => setDraft({ ...draft, factKind: e.target.value as Segment['factKind'] })}
            >
              {Object.entries(facts).map(([k, t]) => (
                <option key={'fact:' + k} value={k}>
                  {t}
                </option>
              ))}
            </select>
          </label>
          <button className="btn" onClick={() => setDraft()}>
            取消
          </button>
          <button className="btn primary" onClick={saveSegment}>
            保存片段
          </button>
          {error && <p role="alert">{error}</p>}
        </div>
      )}
      {!b.segments.length && !draft && <small>暂无时间码。可按版本补充证据。</small>}
      {b.segments.map((s) => (
        <article key={'seg:' + s.id} className="segment" data-kind={s.mark}>
          <div className="between">
            <button className="link3" onClick={() => locate(s)}>
              {stampMs(s.startMs)} – {stampMs(s.endMs)}
            </button>
            <small>
              {s.mark} · {facts[s.factKind]}
            </small>
            {edit && (
              <button
                className="link3"
                onClick={() => {
                  locate(s)
                  setDraft(s)
                }}
              >
                编辑片段
              </button>
            )}
          </div>
          <h3>{s.subject}</h3>
          <p>
            {s.role}　{s.progression}
          </p>
          <small>{[s.shot, s.speech, s.technique].filter(Boolean).join(' / ')}</small>
        </article>
      ))}
      <details>
        <summary>画面与拍摄卡</summary>
        <p>{b.visualCraft || '首帧、构图、光线、景别与隐私核查暂未采集'}</p>
      </details>
      <details>
        <summary>五份文本与差异对照</summary>
        <button className="link3" onClick={() => expand(!full)}>
          {full ? '只看变化段落' : '展开全文'}
        </button>
        {texts.map(([title, text], i) => {
          const prev = texts[i > 4 ? 3 : i - 1]?.[1]?.split('\n')
          const lines = text?.split('\n').filter((l, j) => full || l !== prev?.[j])
          return (
            <div className="text-diff" key={'text:' + i}>
              <b>{title}</b>
              <p>{!text ? '暂未采集' : lines?.length ? lines.join('\n') : '与上一份一致'}</p>
            </div>
          )
        })}
        <p>
          {[copy.hook, copy.argument, copy.audience, copy.cta]
            .map((v, i) => ['钩子', '论据', '筛人', 'CTA'][i] + ' · ' + (v || '待采集'))
            .join('\n')}
        </p>
      </details>
      <details>
        <summary>剪辑与视听手法卡</summary>
        <p>{b.editCraft || '切镜、字幕层级、配乐与 CTA 节点暂未采集'}</p>
      </details>
    </div>
  )
}
