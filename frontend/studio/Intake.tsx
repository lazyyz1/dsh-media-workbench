import {useRef,useState} from 'react'
import {IconFileText,IconUpload,IconArrowRight} from '@tabler/icons-react'
import {readManuscripts,duplicateKey} from './mdReader'
import {normalizeIP,inactive,has,type App,type Script,type BusinessLine} from './model'
import {Shell,Copy} from './shared'
import {createProduction,runProduction,scopes} from './commands'
import {ProductionCrew} from './Production'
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
  const {db,me,toast}=p
  const [kind,choose]=useState('导入稿件'),[text,type]=useState(''),[error,warn]=useState('')
  const [index,select]=useState(0),[busy,lock]=useState(false),[idea,describe]=useState('')
  const [crew,setCrew]=useState<any>({}),[idx,setIndex]=useState(0)
  const [session,setSession]=useState('')
  const [adding,appendText]=useState(false)
  const candidates=scopes(p),scope=candidates[idx]
  const keys=useRef(new Map<string,string>())
  const file = useRef<HTMLInputElement>(null)
  const add = (list: Script[], prior: Row[]) => {
    const names = new Set([...db.cards, ...prior].map(fingerprint))
    const originals=new Set(prior.map(r=>r.original&&duplicateKey(r.original)).filter(Boolean))
    return list.map((r) => {
      const key = fingerprint(r),
        raw=r.original&&duplicateKey(r.original),
        duplicate = names.has(key)||!!raw&&originals.has(raw)
      names.add(key)
      if(raw)originals.add(raw)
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
    if(busy||!list.length)return
    lock(true)
    try {
      const rows:Script[]=[],failures:string[]=[]
      for(const [index,entry] of list.entries()){
        try{
          const parsed=await readFiles([entry])
          if(!parsed.length)throw Error('没有可识别的稿件。')
          rows.push(...parsed)
        }catch(e){failures.push('文件 '+(index+1)+' · '+(e as Error).message)}
      }
      if(rows.length){
        set(previous=>[...previous,...add(rows,previous)])
        select(items.length)
      }
      warn(failures.join('　'))
    } catch (e) {
      warn((e as Error).message)
    } finally {
      lock(false)
    }
  }
  function append(){
    try{
      const rows=decode(text)
      if(!rows.length)return warn('未能读到有效正文。')
      set([...items,...add(rows,items)])
      select(items.length)
      type('');appendText(false);warn('')
    }catch{warn('请核对粘贴的稿件格式。')}
  }
  const direct=kind!=='导入稿件'
  async function submit(){
    if(busy)return
    if(adding&&text.trim())return warn('还有未追加的内容，请先确认追加或取消。')
    const rows=direct?[{title:idea.trim()}]:selected
    if(!rows.length || rows.some((r:any)=>!r.title.trim()||!direct&&!r.body.trim()))return warn('请选择稿件并填写标题和正文')
    if(!scope||!crew.destinationId||!crew.assignedShooterId||!crew.assignedEditorId)return warn('请确认出镜账号和拍剪分工')
    if(crew.assignedShooterId===crew.assignedEditorId)return warn('请指定不同的拍摄人和剪辑人')
    if(direct&&!confirm('确认直接安排这次拍摄与剪辑？'))return
    const completed=new Map<any,string>()
    lock(true);warn('')
    try{
      const fields={...crew,assignedReviewerId:crew.assignedReviewerId||null,...session.trim()&&{shootSession:session.trim()}}
      const ok=await runProduction(p,async api=>{
        for(const row of rows){
          const fingerprint=JSON.stringify([scope,row,fields,kind,items.indexOf(row as Row)])
          if(!keys.current.has(fingerprint))keys.current.set(fingerprint,crypto.randomUUID())
          try{
            const receipt=await createProduction(api,scope,row,fields,kind,keys.current.get(fingerprint)!)
            completed.set(row,receipt.videoId)
          }catch(e:any){
            if(completed.size)throw Object.assign(Error('已完成 '+completed.size+' 篇。'+e.message),{partial:true})
            throw e
          }
        }
      },direct?'已确认分工':'已送审 '+rows.length+' 篇',warn)
      if(ok){close();if(rows.length===1)p.open(completed.get(rows[0])!)}
      else if(completed.size){set(items.map(r=>completed.has(r)?{...r,active:false}:r))}
    }finally{lock(false)}
  }
  const handoff=<>
    <label>发布账号<select value={idx} onChange={e=>{setIndex(Number(e.target.value));setCrew({})}}>
      {candidates.map((s:any,i:number)=><option key={i} value={i}>{db.accounts.find(a=>a.id===s.accountId)?.name||s.accountId} · {({education:'教培',B:'B 端',C:'C 端'} as any)[s.businessLine]||s.businessLine}</option>)}
    </select></label>
    <ProductionCrew p={p} scope={scope} value={crew} onChange={setCrew} includeIP/>
    <details className="x-more"><summary>同场拍摄（选填）</summary>
      <label>场次名称<input maxLength={36} value={session} onChange={e=>setSession(e.target.value)}/></label>
    </details>
  </>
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
                  setCrew({})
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
                
                <div className="between">
                  <strong>
                    共 {items.length} 篇 · 已选 {selected.length} 篇
                  </strong>
                  <div className="row">
                    <button className="link3" disabled={busy} onClick={() => file.current?.click()}>
                      再加文件
                    </button>
                    <button className="link3" disabled={busy||adding} onClick={()=>{type('');appendText(true)}}>追加粘贴稿</button>
                    <button
                      className="link3"
                      disabled={busy}
                      onClick={() => {
                        set([])
                        type('')
                        keys.current.clear()
                        appendText(false)
                        select(0)
                        warn('')
                      }}
                    >
                      重新导入
                    </button>
                  </div>
                </div>
                {adding&&<div className="stack slim">
                  <label>追加稿件<textarea rows={4} value={text} onChange={e=>type(e.target.value)}/></label>
                  <div className="row">
                    <button className="btn" onClick={()=>{type('');appendText(false)}}>取消追加</button>
                    <button className="btn primary" disabled={!text.trim()||busy} onClick={append}>确认追加</button>
                  </div>
                </div>}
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

                    {current.shots?.length>0&&<details><summary>已提取 {current.shots.length} 条分镜</summary>{current.shots.map((s,i)=><p key={i}>{s.duration} {s.visual} {s.speech}</p>)}</details>}
                    <details className="x-more"><summary>封面与出镜人</summary>
                      <label>封面大字<input value={current.coverTitle||''} onChange={e=>edit({coverTitle:e.target.value})}/></label>
                      <label>出镜人<input value={current.ip||''} onChange={e=>edit({ip:e.target.value})}/></label>
                    </details>
                  </>
                )}
                {handoff}
                <div className="actionbar x-approve">
                  <small>审稿通过后交给拍摄人。</small>
                  <button className="btn primary" disabled={busy||!selected.length} onClick={submit}>提交审稿 · {selected.length} 篇</button>
                </div>
              </>
            )}
          </>
        ) : (
          <>
            <label>{kind==='临时拍摄'?'拍什么':'视频名称或剪辑要求'}
              <input placeholder="一句话即可" value={idea} onChange={e=>describe(e.target.value)}/></label>
            {handoff}
            {kind==='已有原片'&&<small>由原拍摄人登录后交接链接。</small>}
            <button className="btn primary" disabled={busy||!idea.trim()} onClick={submit}>确认分派并记录</button>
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
  return (await Promise.all(files.map(async f=>{
    let text:string
    try{text=new TextDecoder('utf-8',{fatal:true}).decode(await f.arrayBuffer())}
    catch{throw Error('请另存为 UTF-8 后重试。')}
    return decode(text,f.name)
  }))).flat()
}
