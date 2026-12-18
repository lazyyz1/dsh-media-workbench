import {useState,useEffect,type ReactNode} from 'react'
import {IconArrowRight,IconArrowUpRight,IconChevronLeft,IconChevronRight,IconClock,IconClipboardText,IconDownload,IconFileText,IconMessageCircle,IconMovie,IconShare3,IconStack2} from '@tabler/icons-react'
import {type App,type Card,activeCard,date,editor,has,label,master,name,receiptsFor,stage,timecode} from './model'
import {canSeeFull} from './productionSchedule'
import {manages,capable} from './permissions'
import {Copy,Shell} from './shared'
import {cover,frameThumb} from './media'
import {categories,clockAt,compareDayOne,creativeLinks,dailyFacts,displayTime,durationReport,isSample,median,notesFor,phaseEnds,phaseLabels,reserve,spanText,type Origin,type RefRow} from './creativeFacts'
import {archive,fromFeishu} from '../dossiers'
import {makeReleaseId,obsFor,reviewURL,nextTopic} from '../bridge'
import {useLibrary} from '../knowledge'
import {bookRoute} from '../MediaNav'

const count=(n:number)=>n.toLocaleString('zh-CN')

const palette=['#3165db','#65afce','#0e9b89','#7164d7','#db942c','#7f93ae']
const sections=[
  ['works','全部成片',IconMovie],['reserve','成片库存',IconStack2],['duration','制作耗时',IconClock],
  ['comments','审片意见',IconMessageCircle],['lineage','创作关系',IconShare3]
] as const
export const labModes=sections.map(x=>x[0]) as string[]
const poster=(c:Card)=>cover(c.thumb)||frameThumb(c.thumb)
function Thumb({c}:{c:Card}){
 const src=poster(c)
 return <span className="lab-thumb">{src?<img src={src} alt=""/>:<IconMovie size={19}/>}</span>
}
function Empty({children}:{children:ReactNode}){
 return <div className="lab-empty"><IconFileText size={25}/>{children}</div>
}
function Segment({options,value,pick}:{options:string[];value:string;pick:(s:string)=>void}){
 return <div className="lab-segment">{options.map(k=><button key={k} aria-pressed={value===k} onClick={()=>pick(k)}>{k}</button>)}</div>
}
function DataBand({values}:{values:Array<[string,ReactNode,string]>}){
 return <div className="lab-kpis">{values.map(([k,n,hint])=><div key={k}><span>{k}</span><b>{n}</b><small>{hint}</small></div>)}</div>
}
export function LabTabs({mode,choose}:{mode:string;choose:(s:string)=>void}){
 return <nav aria-label="作品分析" className="lab-tabs">{sections.map(([id,title,I])=>
  <button key={id} aria-pressed={mode===id} onClick={()=>choose(id)}><I size={17}/>{title}</button>)}</nav>
}
type Props={p:App;cards:Card[];inspect:(c:Card)=>void}
function FilmRow({c,p,inspect,caption}:{c:Card;caption?:string}&Omit<Props,'cards'>){
 return <button className="lab-film" onClick={()=>inspect(c)}>
  <Thumb c={c}/><span><b>{c.title}</b><small>{caption||[c.ip,name(p.db,editor(c))+' 剪辑',label(c)].filter(Boolean).join(' · ')}</small></span><IconChevronRight size={16}/>
 </button>
}
function Stock({p,cards,inspect}:Props){
 const [days,set]=useState('14 天'),[key,choose]=useState(''),[bucket,pick]=useState('')
 const window=Number.parseInt(days)
 const list=reserve(cards,window)
 const chosen=list.find(x=>x.ip===key)||list.find(x=>x.stock.length)||list[0]
 const total=(f:'stock'|'production'|'releases')=>list.reduce((n,r)=>n+r[f].length,0)
 const group=bucket&&chosen?.ip===key?bucket:chosen?.stock.length?'可首发':chosen?.production.length?'制作中':'已首发'
 const selected=chosen&&(group==='可首发'?chosen.stock:group==='制作中'?chosen.production:chosen.releases)
 if(!chosen)return <Empty>还没有已确认的作品。</Empty>
 return <>
  <div className="lab-head"><div><h2>还能发几天？</h2><p>按近 {window} 天的首发速度估算。每条成片只计一次，部分已发和平台审核中的作品不算新库存。</p></div>
   <Segment value={days} options={['7 天','14 天','30 天']} pick={set}/>
  </div>
  <DataBand values={[[ '可首发',total('stock')+' 条','定稿且可公开，尚未发布'],['制作中',total('production')+' 条','已派拍，未定稿'],['近 '+window+' 天首发',total('releases')+' 条','按作品去重'],['建议补拍',list.filter(r=>r.low).length+' 个','已无库存或预计不足 3 天']]}/>
  <div className="lab-split"><section className="lab-paper">
   <div className="lab-head"><h3>按出镜人看库存</h3><small>进度条上限 7 天</small></div>
   {list.map(row=><button key={row.ip} className="lab-stock" aria-pressed={chosen.ip===row.ip} onClick={()=>{choose(row.ip);pick(row.stock.length?'可首发':row.production.length?'制作中':'已首发')}}>
    <div><i>{row.ip.slice(0,1)}</i><span><b>{row.ip}</b><small>近 {window} 天首发 {row.releases.length} 条 · 制作中 {row.production.length} 条</small></span></div>
    <div><strong>{row.stock.length} 条可发</strong><em data-low={row.low}>{!row.stock.length?'需要补拍':row.remaining==null?'暂无发布基准':'约 '+Number(row.remaining.toFixed(1))+' 天'}</em></div>
    <span className="lab-stock-line"><i style={{width:(row.remaining==null?0:Math.min(row.remaining/7*100,100))+'%',background:row.low?'#dc8941':'#138c81'}}/></span>
   </button>)}
   <p className="lab-footnote">可发天数 = 可首发成片数 × 统计天数 ÷ 期间首发作品数。样本少时仅供排拍参考。</p>
  </section><section className="lab-paper"><h3>{chosen.ip} · 作品明细</h3>
  <Segment value={group} options={['可首发','制作中','已首发']} pick={value=>{choose(chosen.ip);pick(value)}}/>
  {selected.map(c=><FilmRow key={c.id} {...{p,c,inspect}}/>)}
  {!selected.length&&<Empty>这个分类里还没有作品。{group==='可首发'?'可切换到制作中，看看哪条快能发了。':''}</Empty>}
  </section></div>
 </>
}

function Timing({p,cards,inspect}:Props){
 const reports=cards.filter(c=>c.approved).map(durationReport)
 const [id,select]=useState('')
 const all=reports.filter(r=>r.total!=null)
 const values=phaseLabels.map((title,i)=>{
  const numbers=reports.map(r=>r.parts[i]).filter((x):x is number=>x!=null)
  return {title,n:numbers.length,value:median(numbers)}
 })
 const sorted=reports.slice().sort((a,b)=>(b.total??-1)-(a.total??-1))
 const chosen=reports.find(r=>r.c.id===id)||sorted[0]
 if(!chosen)return <Empty>暂无制作记录。</Empty>
 const max=Math.max(0,...values.map(x=>x.value??0))
 const slow=values.find(t=>t.value===max&&max>0)
 const time=chosen.points
 return <>
  <div className="lab-head"><div><h2>制作时间花在哪里</h2><p>取各环节有完整起止时间的作品，按实际经过时间统计，包含非工作时段。</p></div></div>
  <DataBand values={[[ '交稿到首发',spanText(median(all.map(r=>r.total))),all.length+' 条可计算 · 中位数'],['耗时最长的环节',slow?.title||'待积累',slow?spanText(slow.value)+' · 中位数':'缺少完整记录'],['精剪退回',reports.reduce((n,r)=>n+r.returns,0)+' 次','按退回版本计数'],['进行中',reports.filter(r=>!master(r.c)).length+' 条','已确认、未定稿']]}/>
  <div className="lab-split"><section className="lab-paper"><h3>各环节用时中位数</h3>
    <div className="lab-bars">{values.map((v,i)=><div className="lab-phase" key={v.title}><span>{v.title}</span><small>{v.n} 条</small><strong>{spanText(v.value)}</strong><div><i style={{background:palette[i],width:(v.value==null?0:Math.min(100,Math.max(0.8,v.value/Math.max(max,1)*100)))+'%'}}/></div></div>)}</div>
    <p className="lab-footnote">最后精剪等审片仅计算末版提交到通过。已退改的时间留在上一环节。各环节样本可不同，不相加。</p>
   </section>
   <section className="lab-paper"><h3>单片时间线</h3>
   <select aria-label="选择时间线作品" value={chosen.c.id} onChange={e=>select(e.target.value)}>{sorted.map(r=><option value={r.c.id} key={r.c.id}>{r.c.title}</option>)}</select>
   <div className="lab-steps">{phaseEnds.map((k,i)=><div key={k} data-missing={time[i]==null}><i/><span>{k}</span><time>{displayTime(time[i])}</time><b>{i?spanText(chosen.parts[i-1]):'起点'}</b></div>)}</div>
   {chosen.invalid&&<p className="lab-warn">时间顺序有冲突，暂不计算从交稿到首发的总时长。</p>}
   <button className="r-link" onClick={()=>inspect(chosen.c)}>查看{master(chosen.c)?'作品档案':'当前任务'} <IconArrowRight size={15}/></button></section>
  </div>
 </>
}

function Feedback({p,cards,inspect}:Props){
 const [key,choose]=useState('全部'),[filter,pick]=useState('全部意见'),[term,search]=useState('')
 const all=notesFor(cards)
 const pool=all.filter(r=>(filter==='全部意见'||(filter==='退回版本'?r.returned:r.open))&&[r.c.title,r.c.ip,r.n.text].join(' ').includes(term.trim()))
 const selected=pool.filter(r=>key==='全部'||r.tag===key)
 const totals=categories.map(k=>({k,n:pool.filter(r=>r.tag===k).length})).sort((a,b)=>b.n-a.n)
 const versions=new Set(all.filter(r=>r.returned).map(r=>r.v.id))
 return <>
  <div className="lab-head"><div><h2>审片意见与返修</h2><p>优先采用审片人的分类。没有分类的按关键词整理，撤回的意见不统计。</p></div>
   <Segment options={['全部意见','退回版本','待处理']} value={filter} pick={x=>{pick(x);choose('全部')}}/>
  </div>
  <DataBand values={[[ '审片意见',all.length+' 条',new Set(all.map(r=>r.c.id)).size+' 条作品'],['有意见的退回版本',versions.size+' 版','同一版多条意见不重复算退回'],['待处理意见',all.filter(r=>r.open).length+' 条','当前退改版本尚未处理'],['最常见类别',totals[0].n?totals[0].k:'—','当前筛选范围']]}/>
  <div className="lab-split feedback"><section className="lab-paper">
    <div className="lab-head"><h3>意见分布</h3><button className="r-link" onClick={()=>choose('全部')}>全部 {pool.length}</button></div>
    {totals.map(({k,n})=><button key={k} aria-pressed={key===k} onClick={()=>choose(k===key?'全部':k)} className="lab-feedback-bar"><b>{k}</b><span><i style={{width:(n/Math.max(pool.length,1))*100+'%',background:palette[categories.indexOf(k)]}}/></span><strong>{n}</strong></button>)}
    <p className="lab-footnote">点击分类定位意见。批注可能是建议，只有实际退回的版本才计入返修。</p>
   </section>
   <section className="lab-paper">
    <div className="lab-head"><h3>{key} · {selected.length} 条</h3><input type="search" placeholder="搜片名或意见" aria-label="搜片名或意见" value={term} onChange={e=>{search(e.target.value);choose('全部')}}/></div>
    <div className="lab-scroll">{selected.map(({c,v,n,tag,time,automatic,returned,open})=><button key={c.id+'-'+v.id+'-'+n.id} className="lab-comment" onClick={()=>inspect(c)}>
     <span><em style={{color:palette[categories.indexOf(tag)]}}>{tag}{automatic?' · 自动':''}</em><small>{v.kind} V{v.rev}　{n.scope==='time'?timecode(n.at||0):'整片'}</small>
     {returned&&<small className="lab-warn">{open?'待处理':n.done?'已处理':'退回版本'}</small>}</span>
     <b>{n.text}</b><small>{c.title} · {displayTime(time)} <IconChevronRight size={13}/></small>
    </button>)}</div>
    {!selected.length&&<Empty>此范围暂无审片意见。</Empty>}
   </section>
  </div>
 </>
}


const amount=(fen?:number)=>fen==null?'—':'¥'+(fen/100).toFixed(2)
function RelationNode({c,p,focus,inspect}:{c:Card;p:App;focus?:()=>void;inspect:(c:Card)=>void}){
 const receipts=receiptsFor(c)
 const funds=capable(p.me,'资金查看')
 const pickTime=(s:{at:string})=>s.at
 return <div className="lab-node">
  <button className="lab-node-head" onClick={()=>inspect(c)}><Thumb c={c}/><span><small>{c.ip||'未填出镜人'} · {label(c)}</small><b>{c.title}</b></span><IconChevronRight size={16}/></button>
  {receipts.map(r=>{
    const id=makeReleaseId(c,r)
    const organic=p.db.media.organic.find(m=>m.receiptId===r.id&&m.window==='24h')
    const row=obsFor({id}).slice().sort((a:any,b:any)=>pickTime(b).localeCompare(pickTime(a)))
    const ad=funds?row.find((m:any)=>m.type==='ad'):null
    const historic=funds&&!ad&&r.id?p.recordedAd?.(c.id,r.id):undefined
    const vid=row.find((m:any)=>m.type==='organic'||m.type==='all')
    const a=ad?.vals||historic
    return <div key={id} className="lab-metrics"><span>{r.platform} · {r.name}</span>
     {a&&<b>消耗 {amount(a.spend)} · 添加 {a.adds??'—'} 人 · 每人 {amount(a.spend!=null&&a.adds>0?a.spend/a.adds:undefined)}</b>}
     {vid&&<b>播放 {vid.vals.plays==null?'—':count(vid.vals.plays)} · 完播 {vid.vals.finishRate==null?'—':vid.vals.finishRate+'%'}</b>}
     {(!vid&&organic)&&<b>24 小时播放 {count(organic.plays)} · 完播 {organic.finishRate==null?'—':organic.finishRate+'%'}</b>}
     {historic&&<small>{isSample(c)?'演示 · ':''}单素材计划{historic.excluded?' · 排除 '+historic.excluded+' 个混投计划':''}</small>}
     {!a&&!vid&&!organic&&<small>暂无可核对的数据</small>}
     {ad&&<small>投流记录　{displayTime(Date.parse(ad.at))}</small>}
     {vid&&<small>作品记录　{displayTime(Date.parse(vid.at))}</small>}
     {c.loopKey&&funds&&<button className="r-link" onClick={()=>location.hash=reviewURL(id,r.intent==='paid'?'paid':'natural',false)}>单片复盘</button>}
    </div>
  })}
  {!receipts.length&&<small className="lab-node-note">还没发布 · {name(p.db,editor(c))} 剪辑</small>}
  {focus&&<button className="lab-forward" onClick={focus}>沿这条片继续看 <IconArrowRight size={15}/></button>}
 </div>
}

function Lineage({p,cards,inspect,refs}:{refs:RefRow[]}&Props){
 const [key,pick]=useState(''),[query,search]=useState(''),[detail,view]=useState('')
 const {items}=useLibrary(false)
 const sources=new Map<number,Origin>()
 const examples=new Set(refs.filter(r=>r.example).map(r=>r.cardId))
 const active=cards.filter(c=>!examples.has(c.id))
 for(const c of active)for(const r of receiptsFor(c)){
   sources.set(makeReleaseId(c,r),{key:c.id,title:c.title,kind:'原作品',card:c,source:makeReleaseId(c,r)})
 }
 for(const r of archive)sources.set(r.source,{key:'archive-'+r.key,title:r.title,kind:'历史案例',source:r.source,archived:true})
 for(const lesson of items)if(!sources.has(lesson.source))sources.set(lesson.source,{key:'record-'+lesson.source,title:lesson.title,source:lesson.source,kind:'复盘引用',lesson:lesson.key})
 const edges=creativeLinks(active,refs,sources)
 const roots=[...new Map(edges.map(e=>[e.from.key,e.from])).values()]
 const visible=roots.filter(r=>[r.title,r.card?.ip,...edges.filter(e=>e.from.key===r.key).map(e=>e.to.title)].join(' ').toLowerCase().includes(query.trim().toLowerCase()))
 const root=visible.find(r=>r.key===key)||visible[0]
 const children=edges.filter(e=>e.from.key===root?.key)
 const earlier=edges.filter(e=>e.to.id===root?.key)
 const original=archive.find(x=>x.source===root?.source)
 const signed=(n:number)=>(n>0?'+':'')+Number(n.toFixed(1))
 const jump=(id:string)=>{search('');pick(id);view('')}
 const childIds=new Set(edges.map(x=>x.to.id))
 const pickable=items.find(l=>l.key===root?.lesson)||items.find(l=>l.source===root?.source)||original
 const demoRows=edges.some(e=>isSample(e.to))
 return <>
 <div className="lab-head"><div><h2>从哪条片得到启发，后来拍了什么？</h2><p>只连接有母片或明确复盘编号的稿件。各平台单独展示，先核对观察时间再比较。</p></div>
 <input type="search" aria-label="搜索创作关系" placeholder="搜母片或新稿标题" value={query} onChange={e=>search(e.target.value)}/></div>
 <DataBand values={[[ '被引用来源',roots.length+' 个','母片、历史案例与复盘'],['衍生稿件',childIds.size+' 篇','按作品去重'],['已发衍生片',active.filter(c=>childIds.has(c.id)&&receiptsFor(c).length).length+' 条','至少有一个平台回执'],['引用关系',edges.length+' 组',demoRows?'含本机示例，来源有标识':'只使用已知关联']]}/>
 {root?<section className="lab-paper tree-paper">
  <div className="lab-head"><select aria-label="选择创作来源" value={root.key} onChange={e=>jump(e.target.value)}>{visible.map(r=>
    <option value={r.key} key={r.key}>{r.title} · {edges.filter(t=>t.from.key===r.key).length} 条衍生</option>)}</select>
    <span className="lab-badge">{root.card&&isSample(root.card)?'演示案例':root.archived?'飞书历史案例':'工作台记录'}</span>
  </div>
  {earlier.map(e=><button className="r-link" key={e.from.key} onClick={()=>jump(e.from.key)}><IconChevronLeft size={16}/>上游 · {e.from.title}</button>)}
  <div className="lab-tree">
   <div className="lab-parent"><h3>灵感来源</h3>
    {root.card?<RelationNode c={root.card} p={p} inspect={inspect}/>:<div className="lab-node"><h3>{root.title}</h3><p>{original?.reason||pickable?.fact}</p>
     {original&&<div className="lab-metrics"><b>加微 {original.adds} 人{capable(p.me,'资金查看')?' · 每人 '+amount(original.spend*100/original.adds):''}</b><span>{original.status}</span></div>}
     <button className="r-link" onClick={()=>location.hash=original?fromFeishu(original.key):bookRoute(false,root.lesson)}>查看来源 <IconArrowUpRight size={14}/></button>
    </div>}
    {pickable&&<div className="lab-source"><small>值得再试的地方</small><p>{pickable.action}</p>
     {has(p.me,'交稿')&&<button className="btn primary" onClick={()=>nextTopic({id:pickable.source},pickable.goal,false,pickable.key)}>用它写下一条 <IconArrowRight size={15}/></button>}</div>}
   </div>
   <div className="lab-tree-lines" aria-hidden="true"><i/><IconArrowRight size={23}/></div>
   <div className="lab-children"><h3>衍生作品 · {children.length}</h3>
    {children.map(({from,to})=>{
      const related=roots.find(r=>r.key===to.id)
      const change=from.card&&compareDayOne(p.db,from.card,to)
      const note=p.db.media.retros.find(x=>x.cardId===to.id)
      const saved=manages(p.me)&&capable(p.me,'资金查看')?items.find(x=>receiptsFor(to).some(r=>x.source===makeReleaseId(to,r))):undefined
      return <section key={to.id}>
       <small>{from.kind}{isSample(to)?' · 示例':''}</small>
       <RelationNode p={p} c={to} inspect={inspect} focus={related?()=>jump(to.id):undefined}/>
       {change&&(change.play!=null||change.finish!=null)&&<div className="lab-delta"><small>{change.platform} · 同账号首日对比</small><div>{change.play!=null&&<b>播放 {signed(change.play)}%</b>}{change.finish!=null&&<b>完播 {signed(change.finish)} 个百分点</b>}</div><small>仅说明数据差异，不能单独确定改动效果。</small></div>}
       {(note||saved)&&<button className="lab-verdict" onClick={()=>view(detail===to.id?'':to.id)}>{detail===to.id?'收起复盘':'看这次改动和结论'} <IconChevronRight size={15}/></button>}
       {detail===to.id&&<p>{saved?.fact||note?.oneLineSummary}<br/>下一次　{saved?.action||note?.nextVerify}</p>}
      </section>
    })}
   </div>
  </div>
 </section>:<Empty>{query?'没有找到这条作品。':'用知识库经验写新稿或从作品档案发起二创后，关联会出现在这里。'}</Empty>}
 </>
}

export function CreativeLab({p,refs,mode,inspect}:{p:App;refs:RefRow[];mode:string;inspect:(c:Card)=>void}){
 const [scope,toggle]=useState('全部记录')
 const [ip,set]=useState('')
 const allowed=manages(p.me)
 const pool=p.db.cards.filter(c=>activeCard(c)&&(allowed||canSeeFull(p.db,c,p.me)))
 const source=pool.filter(c=>scope==='全部记录'||!isSample(c)&&!refs.find(x=>x.cardId===c.id)?.example)
 const cards=source.filter(c=>mode==='lineage'||!ip||c.ip===ip)
 const props={p,cards,inspect}
 return <div className="lab-view">
   <div className="lab-context">
    <Segment value={scope} options={['全部记录','排除示例']} pick={s=>{toggle(s);set('')}}/>
    {mode!=='lineage'&&<select aria-label="分析出镜人" value={ip} onChange={e=>set(e.target.value)}>
     <option value="">全部出镜人</option>{[...new Set(source.map(c=>c.ip).filter(Boolean))].map(k=><option key={k}>{k}</option>)}
    </select>}
    <small>{allowed?'团队范围':'仅我参与的作品'}{scope==='全部记录'&&source.some(isSample)?' · 含本机示例':''}</small>
   </div>
   {mode==='reserve'?<Stock {...props}/>:mode==='duration'?<Timing {...props}/>:mode==='comments'?<Feedback {...props}/>:<Lineage {...props} refs={refs}/>}
 </div>
}
export function DailyButton({p}:{p:App}){
 const [open,show]=useState(false),[day,select]=useState(date()),[person,choose]=useState(p.me.id)
 const [sample,setSample]=useState(()=>p.db.cards.length>0 && p.db.cards.every(isSample))
 const manager=manages(p.me)
 const me=(manager&&p.db.members.find(m=>m.id===person))||p.me
 const data=sample?p.db:{...p.db,cards:p.db.cards.filter(c=>!isSample(c))}
 const report=dailyFacts(data,me,day)
 useEffect(()=>{
  if(!open)return
  const escape=(e:KeyboardEvent)=>{if(e.key==='Escape'){e.stopImmediatePropagation();show(false)}}
  window.addEventListener('keydown',escape,true)
  return ()=>window.removeEventListener('keydown',escape,true)
 },[open])
 const summary=(sample?'含演示数据\n':'')+report.text
 function download(){
   const a=document.createElement('a')
   a.href=URL.createObjectURL(new Blob([summary],{type:'text/plain;charset=utf-8'}))
   a.download=me.name+'-'+day+'-工作日报.txt'
   a.click()
   setTimeout(()=>URL.revokeObjectURL(a.href),1000)
 }
 return <><button className="btn" onClick={()=>show(true)}><IconClipboardText size={16}/>{manager?'工作日报':'我的日报'}</button>
 {open&&<Shell title={me.name+'的工作日报'} close={()=>show(false)}>
  <div className="lab-day">
   <div className="lab-context">
     <input type="date" aria-label="日报日期" max={date()} value={day} onChange={e=>{if(e.target.value&&e.target.value<=date())select(e.target.value)}}/>
     {manager&&<select aria-label="日报人员" value={me.id} onChange={e=>choose(e.target.value)}>{p.db.members.filter(m=>m.rights.length).map(m=><option key={m.id} value={m.id}>{m.name}</option>)}</select>}
     <label className="check"><input type="checkbox" checked={sample} onChange={e=>setSample(e.target.checked)}/>含示例</label>
   </div>
   <p>按当天实际记录整理。{sample?'包含演示任务。':'已排除预置示例。'}未保存身份或时间的操作不计入日报。</p>
   <div className="lab-day-number"><div><strong>{report.distinct}</strong> 条作品</div><div><strong>{report.events.length}</strong> 项记录</div>{day===date()&&<div><strong>{report.tasks.length}</strong> 项待办</div>}</div>
   {report.events.length>0?<><div className="lab-legend">{report.kinds.map(k=><span key={k.kind}>{k.kind} {k.n}</span>)}</div>
   <div className="lab-scroll">{report.events.map(e=><div className="lab-event" key={e.id}><time>{clockAt(e.t)}</time><span><b>{e.c.title}</b><small>{e.note}</small></span></div>)}</div></>:<Empty>当天还没有可核对的记录。</Empty>}
   {day===date()&&report.tasks.length>0&&<details open><summary>接下来要做 · {report.tasks.length}</summary>
   {report.tasks.map(({c,text})=><button key={c.id} className="lab-reminder" onClick={()=>{show(false);p.open(c.id)}}><span>{c.title}</span><b>{text} ›</b></button>)}</details>}
   <div className="actionbar"><Copy label="复制日报" text={summary} toast={p.toast}/><button className="btn primary" onClick={download}><IconDownload size={16}/>下载文本</button></div>
  </div>
 </Shell>}</>
}
