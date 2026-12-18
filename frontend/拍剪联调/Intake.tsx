import { useRef, useState } from 'react'
import { IconFileText, IconUpload, IconArrowRight } from '@tabler/icons-react'
import {useLibrary} from '../knowledge'
import {archive} from '../dossiers'
import {safeText} from './core/projection'
import { readManuscripts, duplicateKey } from './mdReader'
import {
  createCard,
  eligible,
  editor,
  crewLabel,
  normalizeIP,
  inactive,
  has,
  people,
  name,
  log,
  type App,
  type Script,
} from './model'
import { CrewFields, SelectPerson, Shell, Copy } from './shared'
import { parseRawShare } from './cloudUtils'
import { manages } from './permissions'
import { routeValid } from './core/publishing'
import type { BusinessLine } from './model'
import { provideRaw } from './scheduling'

export const sample =
  '# 小团队怎样做好课后回访？\n出镜人：林老师\n口播：每次下课都说下次再聊，家长真正想知道的是什么？\n\n先说一件今天孩子独立完成的事，再留一个回家就能做的小练习。'
export function decode(s: string, file?: string): Script[] {
  const parsed = readManuscripts(s, file, false)
  return parsed.map((r) => ({
    title: r.title || r.script.slice(0, 36),
    body: r.script || r.title,
    ip: r.ip || '',
    coverTitle: r.coverTitle || '',
    caption: [r.title, r.caption].filter(Boolean).join('\n'),
    shots: r.shots,
    original: r.rawMarkdown,
    referenceKey: r.ref?.trim()||'',
  }))
}
const template = `# 选题标题

出镜人：林老师

封面文案：封面大字

口播：填写完整口播正文。

发布文案：填写作品描述和话题。`
const fingerprint = (r: Pick<Script, 'title' | 'ip'>) => duplicateKey(r.title) + '/' + normalizeIP(r.ip)
type Row = Script & {
  referenceKey?: string
  businessLine?: BusinessLine
  active: boolean
  due?: string
  urgent?: boolean
  suggestedWorkerId?: string
  suggestedEditorId?: string
}
export default function Intake({ p, initial, close }: { p: App; initial: Script[]; close: () => void }) {
  const { db, me, save, toast } = p
  const library=useLibrary(false)
  const sources=[...library.items.filter(e=>!e.demo&&!e.example),...archive]
  const sourceOf=(r:Row)=>sources.find(s=>s.key===r.referenceKey)
  const [checking, reviewBatch] = useState(false)
  const [kind, choose] = useState('导入稿件'),
    [text, type] = useState(''),
    [who, assign] = useState(db.defaults.reviewer),
    [crew, give] = useState(db.defaults.worker),
    [cut, setCut] = useState(db.defaults.editor || ''),
    [onlyCut, setOnlyCut] = useState(db.defaults.editor || '')
  const changeCrew = (worker: string, editor: string) => {
    give(worker)
    setCut(editor)
  }
  const [idea, describe] = useState(''),
    [raw, link] = useState(''),
    [error, warn] = useState(''),
    [index, select] = useState(0)
  const [ip, setIP] = useState(''),
    [due, date] = useState(''),
    [urgent, rush] = useState(false)
  const [busy, lock] = useState(false)
  const file = useRef<HTMLInputElement>(null)
  const add = (list: Script[], prior: Row[]) => {
    const names = new Set([...db.cards, ...prior].map(fingerprint))
    return list.map((r) => {
      const key = fingerprint(r),
        duplicate = names.has(key)
      names.add(key)
      return { ...r, duplicate, active: !duplicate }
    })
  }
  const [items, set] = useState<Row[]>(() => add(initial, []))
  function duplicate(row: Row, i: number) {
    const k = fingerprint(row)
    if (
      items.slice(0, i).some((r) => fingerprint(r) === k) ||
      db.cards.some((r) => !inactive(r) && fingerprint(r) === k)
    )
      return '疑似重复'
    if (db.cards.some((r) => inactive(r) && fingerprint(r) === k)) return '已有同名历史稿件，可重新启用或另建'
  }
  const current = items[index],
    selected = items.filter((i) => i.active)
  function edit(data: Partial<Row>) {
    set(items.map((x, i) => (i === index ? { ...x, ...data } : x)))
    warn('')
  }
  async function pick(list: File[]) {
    lock(true)
    try {
      const rows = await readFiles(list)
      if (!rows.length) return warn('没有可识别的稿件，请检查文件。')
      set([...items, ...add(rows, items)])
      select(items.length)
      warn('')
    } catch (e) {
      warn((e as Error).message)
    } finally {
      lock(false)
    }
  }
  const direct = kind === '临时拍摄' || kind === '已有原片'
  const [line, setLine] = useState<BusinessLine>('unknown')
  const [alternate, setAlternate] = useState('')
  const needsPublisher =
    db.defaults.policy !== 'OPS_CENTRALIZED' &&
    (direct
      ? !eligible(db, kind === '已有原片' ? onlyCut : cut, '发布')
      : selected.some(
          (x) => !eligible(db, (x.suggestedEditorId ?? cut), '发布'),
        ))
  const handoff = needsPublisher && manages(me) && (
    <SelectPerson d={db} role="发布" label="无发布权时交给" value={alternate} set={setAlternate} />
  )
  async function submit(pass: boolean) {
    if (!has(me, '交稿') || (pass && !(direct && has(me,'审稿'))))
      return warn('派拍权限已变化，请重新打开')
    if (direct && !idea.trim()) return warn('请写一个任务名或一句要求。')
    if (kind === '已有原片' && raw.trim() && !parseRawShare(raw))
      return warn('请贴上有效的 HTTPS 原片云盘链接。')
    if (!direct && (!selected.length || selected.some((x) => !x.title.trim() || !x.body.trim())))
      return warn('请勾选需要建立的稿件，并补齐标题和正文。')
    if (!pass && !people(db, '审稿').some((m) => m.id === who)) return warn('请指定审稿人。')
    const inputs: Row[] = direct
      ? [
          {
            title: idea.trim().slice(0, 52),
            body: idea.trim(),
            caption: idea.trim().slice(0, 52),
            ip,
            shots: [],
            active: true,
          },
        ]
      : selected
    const cards = inputs.map((x) => {
      const c = createCard(db, me, {
        title: x.title.trim(),
        body: x.body.trim(),
        ip: x.ip.trim(),
        coverTitle: x.coverTitle,
        shots: x.shots,
        original: x.original,
        caption: [x.title.trim(), ...x.caption.split('\n').slice(1)].join('\n'),
      })
      c.loopKey=c.id
      c.loop={example:false,nonce:c.id,question:x.title,action:'',metric:'',refs:[],via:'外部导入',createdAt:new Date().toISOString()}
      const source=sourceOf(x)
      if(source){
        const {key,title,source:id,goal,baseline,metric,revision,verdict,round}=source
        c.goal=goal
        c.loop={...c.loop,goal,from:id,metric,action:source.action,refs:[{key,title,source:id,kind:goal,metric,baseline,revision,round,verdict,action:safeText(source.action),enough:!!source.enough}]}
      }
      c.businessLine = x.businessLine || line
      if (c.businessLine !== 'unknown') {
        const matching = db.accounts.filter(
          (a) => a.active && a.businessLine === c.businessLine && (!a.ip || a.ip === c.ip),
        )
        c.targets = matching.filter((a) => c.targets.includes(a.id)).map((a) => a.id)
        if (!c.targets.length) c.targets = matching.map((a) => a.id)
      }
      c.reviewer = pass ? me.id : who
      c.worker = kind === '已有原片' ? '' : (x.suggestedWorkerId ?? crew)
      c.editor = kind === '已有原片' ? onlyCut : (x.suggestedEditorId ?? cut)
      if (manages(me) && alternate && !eligible(db, editor(c), '发布')) c.publisher = alternate
      c.approved = pass
      c.suggestedWorkerId = c.worker
      c.urgent = x.urgent ?? urgent
      c.due = x.due ?? due
      if (pass) {
        c.history = []
        log(c,me,'创建任务 · '+kind)
        if (kind === '已有原片') {
          c.rawOwnerId = db.defaults.worker
          if (raw.trim()) provideRaw(c, me, raw)
          else {
            c.rawPending = true
          }
        }
        log(
          c,
          me,
          (direct ? kind : '稿件通过') +
            '，交给 ' +
            crewLabel(db, c) +
            (c.rawPending ? ' · 等 ' + name(db, db.defaults.worker) + ' 补原片' : ''),
        )
      } else {
        c.history = []
        log(c, me, '导入稿件 · 第 1 稿')
        if(source)log(c,me,'参考《'+source.title+'》','reference.linked')
        log(c, me, '提交给 ' + name(db, who) + ' 审稿')
      }
      return c
    })
    for (const c of cards) {
      if (kind !== '已有原片' && !eligible(db, c.worker, '拍摄')) return warn('请指定拍摄人')
      if (!eligible(db, editor(c), '剪辑')) return warn('请指定剪辑人')
      if(c.worker===editor(c))return warn('请将拍摄和剪辑分给两个人')
      if (editor(c) === c.judge) return warn('剪辑与审片人不能是同一个人')
      if (pass && !routeValid(db, c)) return warn('请指定有发布权限的成员，或先送审并在单卡交接发布')
    }
    if (busy) return
    lock(true)
    try {
      if (
        await save(
          (d) => {
            d.cards.unshift(...cards)
          },
          direct ? '已交给 '+name(db,kind==='已有原片'?onlyCut:crew) : '已送审 '+cards.length+' 篇 · 等'+name(db,who)+'确认派拍',
        )
      ) {
        close()
        if (cards.length === 1) p.open(cards[0].id)
      }
    } finally {
      lock(false)
    }
  }
  function extras(r?: Row) {
    return (
      <div className="stack slim">
        <div className="between">
          <label>
            业务线
            <select
              value={r?.businessLine || line}
              onChange={(e) =>
                r
                  ? edit({ businessLine: e.target.value as BusinessLine })
                  : setLine(e.target.value as BusinessLine)
              }
            >
              <option value="unknown">待确认</option>
              <option value="B">B · 教培机构</option>
              <option value="C">C · 示例课堂</option>
            </select>
          </label>
          <label>
            出镜人
            <input
              list="ips"
              placeholder="选填或手输"
              value={r ? r.ip : ip}
              onChange={(e) => (r ? edit({ ip: e.target.value }) : setIP(e.target.value))}
            />
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={r?.urgent ?? urgent}
              onChange={(e) => (r ? edit({ urgent: e.target.checked }) : rush(e.target.checked))}
            />
            加急
          </label>
        </div>
        <details>
          <summary>
            期望成片交期{r?.due || due ? ' · ' + (r?.due ?? due).replace('T', ' ') : '（选填）'}
            {r ? '与封面' : ''}
          </summary>
          <label>
            成片交期
            <input
              type="datetime-local"
              value={r?.due ?? due}
              onChange={(e) => (r ? edit({ due: e.target.value }) : date(e.target.value))}
            />
          </label>
          {r && (
            <label>
              封面大字
              <input value={r.coverTitle || ''} onChange={(e) => edit({ coverTitle: e.target.value })} />
            </label>
          )}
          {r && items.length > 1 && (
            <>
              <CrewFields
                prefix="本篇建议"
                d={db}
                worker={r.suggestedWorkerId ?? crew}
                cut={r.suggestedEditorId ?? cut}
                change={(worker, editor) => edit({ suggestedWorkerId: worker, suggestedEditorId: editor })}
              />
              <button
                className="link3"
                onClick={() => {
                  date(r.due ?? due)
                  rush(r.urgent ?? urgent)
                  changeCrew(r.suggestedWorkerId ?? crew, r.suggestedEditorId ?? cut)
                  set(
                    items.map((x) => ({
                      ...x,
                      due: undefined,
                      urgent: undefined,
                      suggestedWorkerId: undefined,
                      suggestedEditorId: undefined,
                    })),
                  )
                }}
              >
                将交期、加急与分工应用到全部
              </button>
            </>
          )}
        </details>
      </div>
    )
  }
  return (
    <Shell title={direct ? kind : '导入拍摄稿'} close={close}>
    {!direct && <div className="x-rail"><b>01　导入文稿</b><i/><b className={items.length?'':'idle'}>02　核对送审</b><i/><b className="idle">03　确认派拍</b></div>}
      <div className="stack">
        {has(me, '审稿') && !items.length && (
          <div className="switch">
            {['导入稿件', '临时拍摄', '已有原片'].map((t) => (
              <button
                key={'kind:' + t}
                onClick={() => {
                  choose(t)
                  reviewBatch(false)
                  warn('')
                }}
                className={kind === t ? 'chosen' : ''}
              >
                {t}
              </button>
            ))}
          </div>
        )}
        {!direct ? (
          <>
            <input
              ref={file}
              type="file"
              accept=".md,.markdown,.txt"
              hidden
              multiple
              onChange={(e) => {
                void pick(Array.from(e.target.files || []))
                e.target.value = ''
              }}
            />
            {!items.length ? (
              <>
                <button
                  className="drop"
                  disabled={busy}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault()
                    e.stopPropagation()
                    void pick(Array.from(e.dataTransfer.files))
                  }}
                  onClick={() => file.current?.click()}
                >
                  <IconUpload size={27} />
                  <strong>拖入写好的稿件，或点击选择</strong>
                  <small>支持 Markdown、TXT 和多文件。每篇自动建一张卡。</small>
                </button>
                <Copy toast={toast} text={template} label="复制给 AI 的写稿格式" />
                <label>
                  直接粘贴
                  <textarea
                    rows={6}
                    onPaste={(e) => {
                      const raw = e.clipboardData.getData('text/plain')
                      if (!text.trim() && raw.trim()) {
                        const rows = decode(raw)
                        if (rows.length) {
                          e.preventDefault()
                          type(raw)
                          set(add(rows, []))
                          select(0)
                          warn('')
                        }
                      }
                    }}
                    value={text}
                    onChange={(e) => type(e.target.value)}
                    placeholder="标题 + 正文，多篇请用一级标题 # 分隔"
                  />
                </label>
                <div className="between">
                  <button
                    className="link3"
                    onClick={() => {
                      type(sample)
                      warn('')
                    }}
                  >
                    试用示例
                  </button>
                  <button
                    className="btn primary"
                    disabled={!text.trim()}
                    onClick={() => {
                      const l = decode(text)
                      if (!l.length) return warn('未能读到有效正文')
                      set(add(l, []))
                      warn('')
                    }}
                  >
                    识别稿件 <IconArrowRight size={16} />
                  </button>
                </div>
              </>
            ) : (
              <>
                <SelectPerson label="交给谁审稿" role="审稿" d={db} value={who} set={assign} />
                <div className="between">
                  <strong>
                    共 {items.length} 篇 · 已选 {selected.length} 篇
                  </strong>
                  <div className="row">
                    <button className="link3" onClick={() => file.current?.click()}>
                      再加文件
                    </button>
                    <button
                      className="link3"
                      onClick={() => {
                        set([])
                        select(0)
                        warn('')
                      }}
                    >
                      重新导入
                    </button>
                  </div>
                </div>
                <div className="import-list">
                  {items.map((r, i) => (
                    <div className={i === index ? 'current' : ''} key={'importRow:' + i}>
                      <input
                        type="checkbox"
                        aria-label={'收录第' + (i + 1) + '篇'}
                        checked={r.active}
                        onChange={() => set(items.map((x, n) => (n === i ? { ...x, active: !x.active } : x)))}
                      />
                      <button onClick={() => select(i)}>
                        <IconFileText size={16} />
                        {r.title}
                        {r.ip && <small> · {r.ip}</small>}
                        {duplicate(r, i) && <small>{duplicate(r, i)}</small>}
                      </button>
                    </div>
                  ))}
                </div>
                {current && (
                  <>
                    <label>
                      选题标题
                      <input value={current.title} onChange={(e) => edit({ title: e.target.value })} />
                    </label>
                    <label>
                      口播正文
                      <textarea
                        rows={3}
                        value={current.body}
                        onChange={(e) => edit({ body: e.target.value })}
                      />
                    </label>
                    <details className="crew-ref" open={!!current.referenceKey} key={'refs-'+index}>
                      <summary>{sourceOf(current)?'已关联历史复盘 · '+sourceOf(current).title:current.referenceKey?'未匹配参考案例，可手动选择':'关联历史复盘（选填）'}</summary>
                      <label>本篇参考<select value={sourceOf(current)?.key || ''} onChange={e=>edit({referenceKey:e.target.value})}>
                      <option value="">独立创作</option>{sources.map(r=><option key={r.key} value={r.key}>{r.title}</option>)}</select></label>
                      {sourceOf(current)&&<p>这次尝试　{sourceOf(current).action}</p>}
                    </details>
                    {current.coverTitle && <small>封面 {current.coverTitle}</small>}
                    {current.shots?.length>0 && <details><summary>已提取 {current.shots.length} 条分镜</summary>{current.shots.map((s,i)=><p key={i}>{s.duration} {s.visual} {s.speech}</p>)}</details>}
                  </>
                )}

                <details className="x-more"><summary>更多设置 · {current?.ip || '出镜人'}、交期与建议分工</summary>
                {current && extras(current)}
                <div className="pair"><CrewFields prefix="建议" d={db} worker={crew} cut={cut} change={changeCrew} /></div>
                {handoff}</details>
                <div className="actionbar x-approve">
                  <small>{who === me.id ? '送审后由我核稿派拍' : '由' + name(db,who) + '确认后派拍'}</small>
                  <button className="btn primary" disabled={busy} onClick={() => submit(false)}>
                    提交审稿 · {selected.length} 篇
                  </button>
                </div>
              </>
            )}
          </>
        ) : (
          <>
            <label>
              {kind === '临时拍摄' ? '拍什么' : '视频名称或剪辑要求'}
              <input placeholder="一句话即可" value={idea} onChange={(e) => describe(e.target.value)} />
            </label>
            {kind === '已有原片' && (
              <label>
                原片云盘链接
                <input value={raw} placeholder="https://" onChange={(e) => link(e.target.value)} />
              </label>
            )}
            {extras()}
            {kind === '已有原片' ? (
              <SelectPerson d={db} role="剪辑" label="剪辑人" value={onlyCut} set={setOnlyCut} />
            ) : (
              <div className="pair">
                <CrewFields d={db} worker={crew} cut={cut} change={changeCrew} />
              </div>
            )}
            {handoff}
            <small>
              {kind === '临时拍摄'
                ? '建卡后可由拍摄人或管理员定时间。'
                : '链接留空时，由 ' + name(db, db.defaults.worker) + ' 补原片。'}
              初剪、精剪仍按同一流程交给审片人。
            </small>
            {checking ? <div className="x-more">
              <b>确认任务 · {idea}</b><p>{kind} → {name(db, kind === '已有原片' ? onlyCut : crew)}</p>
              <div className="actionbar"><button className="btn" onClick={()=>reviewBatch(false)}>返回核对</button><button className="btn primary" disabled={busy} onClick={()=>submit(true)}>确认分派并记录</button></div></div> :
            <button className="btn primary" disabled={busy||!idea.trim()} onClick={()=>reviewBatch(true)}>核对分工</button>}
          </>
        )}
        {error && <div role="alert">{error}</div>}
      </div>
    </Shell>
  )
}
export async function readFiles(files: File[]) {
  if (!files.length || files.some((f) => !/[.](md|markdown|txt)$/i.test(f.name) || f.size > 1500000))
    throw Error('请导入 Markdown 或 TXT 稿件，单个文件不超过 1.5 MB。')
  return (await Promise.all(files.map(async (f) => decode(await f.text(), f.name)))).flat()
}
