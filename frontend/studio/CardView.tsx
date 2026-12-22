import {useEffect,useState,useRef} from 'react'
import {IconAdjustments,IconCheck,IconArrowRight,IconCalendar} from '@tabler/icons-react'
import {Handoff,ProductionRecord} from '../CrewDesk'
import {Parent, Retrospective} from './Archive'
import {activeCard,stage,stages,editor,label,writer,name,has,crewLabel,latest,fmt,owners,inactive,roughPending,type Card,type App,type DetailProps} from './model'
import {canFinalReview,queueFor} from './permissions'
import {ProductionCrew,Delegation,VersionHistory} from './Production'
import {Shell,ScriptText,Trail,firstTime} from './shared'
import {ReviewDesk,type FixedQueue} from './Review'
import {Viewing,Delivery} from './Cuts'
import Publish from './Publish'
import {allows,command,editCrew,markdown,pathFor,runProduction,schedule,wb} from './commands'

const fromCard=(v:any)=>({assignedShooterId:v.assignedShooterId,assignedEditorId:v.assignedEditorId,
  assignedReviewerId:v.assignedReviewerId||''})
const fields=(crew:any)=>({...crew,assignedReviewerId:crew.assignedReviewerId||null})
function Manuscript(p:DetailProps) {
  const {db,c,me}=p,v=wb(c),m=v.latestManuscript
  const [crew,change]=useState(fromCard(v)),[time,book]=useState(c.slot||''),[deadline,setDeadline]=useState(c.due||'')
  const [editTime,setEditTime]=useState(c.editSlot||''),[text,type]=useState(c.body),[title,nameIt]=useState(c.title)
  const [note,write]=useState(''),[error,warn]=useState(''),[mode,act]=useState('')
  const can=allows(v,'manuscript.review')&&m?.reviewStatus==='submitted'
  const url=pathFor(c)+'/manuscripts'
  const endpoint=url+'/'+m?.revisionNo+'/review'
  function pass(){
    if(!crew.assignedShooterId||!crew.assignedEditorId||crew.assignedEditorId===crew.assignedShooterId)return warn('请选择不同的拍摄人和剪辑人。')
    return runProduction(p,async api=>{
      const before=await editCrew(api,c,fields(crew))
      let result
      try{result=await command(api,endpoint,{version:before.version,decision:'approved'})}
      catch(e:any){throw Object.assign(e,{partial:before.version!==v.version})}
      if(time!==(c.slot||'')||deadline!==(c.due||'')||editTime!==(c.editSlot||'')){
        try{await schedule(api,c,{slot:time,due:deadline,editSlot:editTime},result.version)}
        catch(e:any){throw Object.assign(Error('审稿已通过，排期未保存。'+e.message),{partial:true})}
      }
    },'稿件已通过并派拍',warn)
  }
  function respond(){
    if(!note.trim())return warn('请填写退改意见。')
    return runProduction(p,api=>command(api,endpoint,{version:v.version,decision:'returned',reason:note.trim()}),'已退回修改',warn)
  }
  function resubmit(){
    if(!title.trim()||!text.trim()||(title.trim()===c.title&&text.trim()===c.body))return warn('请先修改稿件内容再提交。')
    return runProduction(p,api=>command(api,url,{version:v.version,contentMarkdown:markdown({...c,title,body:text})}),'已交回审稿',warn)
  }
  return (
    <div className="stack">
      <div className="between">
        <b>
          第 {c.revision} 稿　{c.ip && '· ' + c.ip + ' 出镜'}
        </b>
        <small>
          {name(db, writer(c))} 交稿 → {name(db, c.reviewer)} 审稿
        </small>
      </div>
      {c.previous && (
        <details className="mutebox">
          <summary>对照上次退改</summary>
          <p>{c.history.find((l) => l.what.startsWith('退回修改'))?.what}</p>
          <p className="prose">{c.previous.body}</p>
        </details>
      )}
      {c.feedback && (
        <div className="notice">
          {c.rejected ? '未采用' : '修改要求'}　{c.feedback}
        </div>
      )}
      {c.feedback && !c.rejected && allows(v,'manuscript.write') ? (
        <>
          <label>
            标题
            <input value={title} onChange={(e) => nameIt(e.target.value)} />
          </label>
          <label>
            口播正文
            <textarea rows={8} value={text} onChange={(e) => type(e.target.value)} />
          </label>
          <button className="btn primary" disabled={p.busy} onClick={resubmit}>
            修改后重新送审
          </button>
        </>
      ) : (
        <>
          <ScriptText c={c} full />
          {!c.feedback && can && (
            <>
              {!mode ? (
                <>
                  <div className="divider" />

                  <div className="crew-route"><b>拍摄与剪辑分工</b><small>确认后交给拍摄人。</small></div>
                  <ProductionCrew p={p} value={crew} scope={v} onChange={change} locked={!allows(v,'crew.write')}/>
                  {allows(v,'manuscript.review')&&<details className="x-more">
                    <summary>拍摄与剪辑排期（选填）</summary>
                    <label>拍摄时间<input type="datetime-local" value={time} onChange={e=>book(e.target.value)}/></label>
                    <div className="pair">
                      <label>开剪时间（默认 60 分钟）<input type="datetime-local" value={editTime} onChange={e=>setEditTime(e.target.value)}/></label>
                      <label>成片交期<input type="datetime-local" value={deadline} onChange={e=>setDeadline(e.target.value)}/></label>
                    </div>
                  </details>}
                  <div className="actionbar">
                    <button className="btn" onClick={() => act('退回修改')}>
                      退改
                    </button>
                    <button className="btn primary" disabled={p.busy} onClick={pass}>
                      确认稿件并派拍 <IconArrowRight size={16} />
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <label>
                    {mode}原因
                    <textarea autoFocus rows={3} value={note} onChange={(e) => write(e.target.value)} />
                  </label>
                  <div className="actionbar">
                    <button
                      className="btn"
                      onClick={() => {
                        act('')
                        warn('')
                      }}
                    >
                      取消
                    </button>
                    <button className="btn primary" disabled={p.busy} onClick={respond}>
                      确认{mode}
                    </button>
                  </div>
                </>
              )}
            </>
          )}
        </>
      )}
      {error && <div role="alert">{error}</div>}
    </div>
  )
}

function Filming(p:DetailProps) {
  const {db,c}=p,v=wb(c)
  const [time,book]=useState(c.slot||firstTime()),[edit,show]=useState(!c.slot),[error,warn]=useState('')
  const save=async()=>{
    if(!time)return warn('请选择拍摄时间')
    if(await runProduction(p,api=>schedule(api,c,{slot:time}),'拍摄时间已更新',warn))show(false)
  }
  return <div className="stack">
    <div className="mutebox between"><div><b>{crewLabel(db,c)}</b><p>{c.slot?fmt(c.slot):'拍摄时间待定'}</p></div>
    {allows(v,'schedule.write')&&!edit&&<button className="link3" onClick={()=>show(true)}>调整时间</button>}</div>
    {allows(v,'schedule.write')&&edit&&<><label>拍摄时间<input type="datetime-local" value={time} onChange={e=>book(e.target.value)}/></label>
    <div className="actionbar">{c.slot&&<button className="btn" onClick={()=>show(false)}>取消</button>}
    <button className="btn primary" onClick={save}><IconCalendar size={16}/>确定拍摄时间</button></div></>}
    {error&&<div role="alert">{error}</div>}
    <Handoff p={p}/>
    <ScriptText c={c} full/>
  </div>
}
function ChangePeople({p,close}:any){
  const v=wb(p.c),[crew,change]=useState(fromCard(v)),[error,warn]=useState('')
  async function submit(){
    if(!crew.assignedShooterId||!crew.assignedEditorId||crew.assignedShooterId===crew.assignedEditorId)return warn('请指定不同的拍摄和剪辑人员。')
    if(await runProduction(p,api=>editCrew(api,p.c,fields(crew)),'本片分工已更新',warn))close()
  }
  return <section className="stack"><h3>调整本卡分工</h3>
    <ProductionCrew p={p} scope={v} value={crew} onChange={change}/>
    {error&&<div role="alert">{error}</div>}
    <div className="actionbar"><button className="btn" onClick={close}>取消</button>
      <button className="btn primary" onClick={submit}>确认分工</button></div></section>
}

export default function CardView({
  app,
  c,
  close,
  assign = false,
  queue,
  onDecision,
  onBusy,
}: {
  app: App
  c: Card
  queue?: FixedQueue
  onDecision?: DetailProps['onDecision']
  onBusy?: DetailProps['onBusy']
  assign?: boolean
  close: () => void
}) {
  const v=wb(c),last=latest(c),s=stage(c),{db,me}=app
  const [changing,show]=useState(assign)
  const [error,warn]=useState('')
  const ready=!!v?.cuts
  useEffect(()=>{
    if(!ready)(app as any).ensure(c.id).catch((e:any)=>warn(e.message))
  },[c.id,ready])
  if(!ready)return <Shell title={c.title} close={close}><p role="status">{error||'正在读取制作记录…'}</p></Shell>
  const p:DetailProps={...app,c,onDecision,onBusy,update:(fn,msg)=>app.save(d=>{
    const x=d.cards.find(a=>a.id===c.id)
    if(!x||x.rowVersion!==c.rowVersion)throw Error('本片版本已变化。')
    fn(x,d)
  },msg)}
  const publishing=s==='已发布'||s==='待发布'
  const edit=allows(v,'cut.upload')
  const reviewing=last&&activeCard(c)&&!publishing&&last.id===v.latestCut?.cutVersionId&&
    (s==='待审片'||(s==='剪辑中'&&last.kind==='初剪'))&&allows(wb(last),'playback.issue')
  const assignment=allows(v,'crew.write')&&changing
  const watching=!!last
  const title=label(c)+'　·　'+(owners(db,c).map(id=>name(db,id)).join('、')||'制作记录')
  if(reviewing&&!assignment){
    return <ReviewDesk key={'studio:'+last.id} p={p} close={close} queue={queue} tools={<Delegation p={p}/>}
      records={<><b>拍摄稿 · 第 {c.revision} 稿</b><ScriptText c={c} full/><VersionHistory p={p}/><Parent p={p}/><Trail c={c}/></>}
      delivery={edit&&<details className="desk-deliver" open={last.kind==='初剪'}>
        <summary>{last.kind==='初剪'?'继续交精剪':'保留原版，提交新版本'}</summary><Delivery {...p}/></details>}/>
  }
  return (
    <Shell title={c.title} sub={title} close={close} wide={!!watching}>
      <div className="stack card-content">
        <div className="step-head">
          {activeCard(c) && (
            <div className="progress">
              {stages.slice(0, 5).map((s1, i) => (
                <span
                  key={'stageName:' + s1}
                  className={i < stages.indexOf(s) ? 'done' : i === stages.indexOf(s) ? 'active' : ''}
                >
                  {i < stages.indexOf(s) ? <IconCheck size={14} /> : <i>{i + 1}</i>}
                  {['审稿', '拍摄', '剪辑', '审片', '发布'][i]}
                </span>
              ))}
            </div>
          )}
          {!queue && allows(v,'crew.write') && s !== '已发布' && activeCard(c) && !changing && (
            <button className="link3 small-action" onClick={() => show(true)}>
              <IconAdjustments size={15} />
              调整本卡分工
            </button>
          )}
        </div>
        {inactive(c)?<><p className="notice">{c.cancelReason||c.feedback}</p><ScriptText c={c} full/></>:
        assignment?<ChangePeople p={p} close={()=>show(false)}/>:<div className="stack" key={[s,c.revision,c.feedback,last?.id,c.worker,editor(c)].join(':')}>
          {s==='待审稿'&&<Manuscript {...p}/>}
          {s==='待拍摄'&&<Filming {...p}/>}
          {s==='剪辑中'&&<><Handoff p={p}/>{last&&<Viewing {...p} compact/>}{edit&&<Delivery {...p}/>}</>}
          {s==='待审片'&&<><p className="notice">已交审片人处理。</p>{allows(v,'handoff.repair')&&<Handoff p={p}/>}</>}
          {publishing&&<>{s==='已发布'&&<ProductionRecord p={p} c={c}/>}<Publish {...p}/><Viewing {...p} compact/></>}
          {c.raw&&<ScriptText c={c}/>}
          {s==='已发布'&&<Retrospective key={c.id} p={p}/>}
          <Parent p={p}/>
        </div>}
        <VersionHistory p={p}/>
        <Trail c={c}/>
      </div>
    </Shell>
  )
}
type Items = ReturnType<typeof queueFor>
export function ReviewQueue({ app, items, close }: { app: App; items: Items; close: () => void }) {
  const { db, me } = app
  const [index, select] = useState(0),
    [results, set] = useState<Record<string, string>>({}),
    [busy, wait] = useState(false)
  const entry = items[index]
  const current = db.cards.find((c) => c.id === entry?.cardId)
  const locked = useRef(false)
  function block(b: boolean) {
    locked.current = b
    wait(b)
  }
  function move(step: number, result?: string, target?: number) {
    if (locked.current || document.querySelector('.overlay3')) return
    const d=db
    const actor = d.members.find((x) => x.id === me.id)
    if (!actor || !has(actor, '审片')) {
      close()
      app.toast('审片权限已变化，已退出连续审片')
      return
    }
    const done = { ...results }
    if (result) done[entry.cardId] = result
    for (let i = 1; i <= items.length; i++) {
      const n = ((target ?? index + step) + step * (i - 1) + items.length) % items.length
      const t = items[n],
        c = d.cards.find((x) => x.id === t.cardId)
      if (done[t.cardId]) continue
      if (c && latest(c)?.id === t.clipId && canFinalReview(c, actor)) {
        set(done)
        select(n)
        return
      }
      done[t.cardId] = '跳过'
    }
    set(done)
    select(items.length)
  }
  useEffect(() => {
    if (!has(me, '审片')) {
      close()
      app.toast('审片权限已变化，已退出连续审片')
      return
    }
    if (entry && (!current || latest(current)?.id !== entry.clipId || !canFinalReview(current, me)) && !busy)
      move(1, '跳过')
  }, [db, index, busy])
  if (!entry) {
    const count = (r: string) => Object.values(results).filter((x) => x === r).length
    return (
      <Shell title="本轮审片完成" close={close}>
        <h3>
          通过 {count('通过')} 条　退回 {count('需修改')} 条　跳过 {count('跳过')} 条
        </h3>
        <p>还有 {queueFor(db, me).length} 条精剪待审</p>
        <button className="btn primary" onClick={close}>
          回到看板
        </button>
      </Shell>
    )
  }
  if (!current || !canFinalReview(current, me) || latest(current)?.id !== entry.clipId) return null
  return (
    <CardView
      key={'queue:' + JSON.stringify([entry.cardId, entry.clipId])}
      app={app}
      c={current}
      close={() => {
        if (!busy && !document.querySelector('.overlay3')) close()
      }}
      onBusy={block}
      onDecision={(value) => move(1, value)}
      queue={{
        items,
        index,
        results,
        busy,
        move: (step) => move(step),
        jump: (target) => move(1, undefined, target),
      }}
    />
  )
}
