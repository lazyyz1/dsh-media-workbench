import {useState,useRef,useEffect} from 'react'
import {IconArrowRight,IconChevronRight,IconPhotoScan,IconExternalLink,IconClick,IconUserPlus,IconEye,IconMovie,IconCalendar,IconUpload,IconScissors,IconSend,IconFileCheck,IconClipboardText} from '@tabler/icons-react'
import {readOneTab} from './oneFrame.mjs'
import {followUp,needsDecision,needsMetrics} from './followUp.mjs'
import {goalFor} from './bridge'
import {stage} from './拍剪联调/model'
const fmt=n=>Number(n).toLocaleString('zh-CN')
const currency=x=>x==null?'—':'¥'+(x/100).toFixed(2)
const rate=(n,d)=>d?(n*100/d).toFixed(1)+'%':'—'
const labels=['待审稿','待拍摄','剪辑中','待审片','待发布']
const icons=[IconFileCheck,IconCalendar,IconScissors,IconMovie,IconSend]
export function IntakeStrip({add,items,open}) {
 const stacks=labels.map(s=>items.filter(c=>stage(c)===s))
 const [active,choose]=useState(-1)
 return <div className="x-launch">
  <button className="x-drop" onClick={add}>
    <span className="x-file"><IconUpload size={23}/></span><span><strong>导入稿件</strong><small>拖入 MD、TXT，或粘贴多篇口播稿</small></span>
    <IconArrowRight size={20}/>
  </button>
  <div className="x-stages">{stacks.map((group,i)=>{
    const I=icons[i]
    return <button key={i} disabled={!group.length} aria-pressed={active===i} onClick={()=>choose(active===i?-1:i)}>
      <span><I size={16}/>{labels[i]}</span><b>{group.length}</b>
      <i><em style={{width:(100*group.length/Math.max(1,...stacks.map(s=>s.length)))+'%'}}/></i>
    </button>
  })}</div>
  {active>=0&&<div className="x-quick">{stacks[active].map(c=><button key={c.id} onClick={()=>open(c.id)}><span>{c.title}</span><small>{c.ip}</small><IconChevronRight size={15}/></button>)}</div>}
 </div>
}
export function WorkInbox({items,go,obs}){
 const open=items.filter(v=>followUp(v,obs))
 const count=open.filter(x=>x.pending).length
 if(!open.length) return null
 return <section className="x-inbox"><IconMovie size={20}/><b>{open.length} 条发布待跟进</b>
 <span>{count} 条待判断　·　{open.length-count} 条待补数据</span>
 <button onClick={()=>{sessionStorage.setItem('xsj.inboxNext',count?'pending':'missing');go('video')}}>{count?'判断新发布':'补充数据'} <IconArrowRight size={16}/></button></section>
}
export function StatusBar({items,obs,pick,selected}){
 const groups=[['all','全部发布'],['pending','待判断'],['natural','自然流'],['paid','投流跟进'],['missing','待补指标']]
 return <div className="x-queue">{groups.map(([id,label])=>{
 const total=items.filter(v=>id==='all'||(id==='pending'?needsDecision(v):id==='missing'?needsMetrics(v,obs):!v.pending&&goalFor(v)===id)).length
 return <button key={id} aria-pressed={selected===id} onClick={()=>pick(id)}><span>{label}</span><b>{total}</b><i><em style={{width:total*100/Math.max(items.length,1)+'%'}}/></i></button>
 })}</div>
}
export function AdChart({rows,go}){
 const [metric,pick]=useState('adds')
 const options=[['adds','添加人数'],['cost','添加成本'],['visitors','点击人数']]
 const asc=metric==='cost'
 const series=[...rows].sort((a,b)=>asc?(a.daily.cost??Infinity)-(b.daily.cost??Infinity):b.daily[metric]-a.daily[metric])
 const max=Math.max(...series.map(v=>v.daily[metric]||0),1)
 const sum=k=>rows.reduce((s,v)=>s+v.daily[k],0)
 const overall=sum('visitors')?sum('adds')/sum('visitors'):0
 return <div className="x-analytics">
 <section className="x-rank">
  <header><h2>素材表现</h2><div className="x-choice">{options.map(([k,n])=><button key={k} aria-pressed={metric===k} onClick={()=>pick(k)}>{n}</button>)}</div></header>
  <small>{asc?'单次添加成本越低越好，暂无添加的素材不计算成本。':'按当天投放数据排序，点击作品看复盘。'}</small>
  <div className="x-bars">{series.map((v,i)=>{
    const n=v.daily[metric]
    return <button onClick={()=>go('review',v.id,false,'','paid')} key={v.id} title={v.title}>
     <img src={v.src} alt=""/><span><b>{v.title}</b><small>{v.owner}</small></span>
     <i><em style={{width:(n||0)*100/max+'%'}}/></i><strong>{asc?currency(n):fmt(n)+' 人'}</strong><IconChevronRight size={14}/>
    </button>})}</div>
 </section>
 <section className="x-path">
   <header><h2>从浏览到添加</h2><small>当日 · 视频号</small></header>
   <div className="x-flow">{[['views','加热浏览','次',IconEye],['visitors','点击组件','人',IconClick],['adds','成功添加','人',IconUserPlus]].map(([key,label,unit,I],i)=><div className="x-step" key={key}>
   <i><I size={18}/></i><span>{label}</span><strong>{fmt(sum(key))}<small> {unit}</small></strong>
   </div>)}</div>
   <div className="x-convert"><svg viewBox="0 0 66 66" width="60" height="60" aria-label="点击后添加比例"><circle cx="33" cy="33" r="26" fill="none" stroke="#d9e9e8" strokeWidth="7"/><circle cx="33" cy="33" r="26" fill="none" stroke="#008673" strokeWidth="7" pathLength="100" strokeDasharray={overall*100+' 100'} transform="rotate(-90 33 33)" strokeLinecap="round"/></svg>
   <div><b>{rate(sum('adds'),sum('visitors'))}</b><span>点击后添加比例</span></div></div>
   <small>平台添加人数由海豚统计，客户是否有效由销售确认。</small>
 </section></div>
}
export function TakeSnapshot({upload}){
 const [error,msg]=useState(''),[waiting,wait]=useState(false)
 const [open,toggle]=useState(false)
 const box=useRef(null)
 useEffect(()=>{if(!open)return;function hide(e){if(e.key==='Escape'||(e.type==='pointerdown'&&!box.current?.contains(e.target)))toggle(false)}
 window.addEventListener('pointerdown',hide);window.addEventListener('keydown',hide)
 return ()=>{window.removeEventListener('pointerdown',hide);window.removeEventListener('keydown',hide)}},[open])
 async function take(){
  wait(true);msg('')
  try{
    const blob=await readOneTab()
    toggle(false)
    upload(undefined,'ad',new File([blob],'单条素材.png',{type:'image/png'}))
  } catch(e){msg(e.name==='NotAllowedError'?'未取得共享许可，可直接粘贴截图。':e.name==='Error'?e.message:'当前环境无法读取，请改用粘贴截图。')}
  finally{wait(false)}
 }
 return <div className="x-sync" ref={box}><button className="btn" aria-expanded={open} onClick={()=>toggle(!open)}><IconPhotoScan size={17}/>从海豚取数</button>
 {open&&<section><b>读取单条素材</b><p>在海豚打开一条素材的详情，确认画面里没有私人信息。选择对应的浏览器标签页，只截取一帧，在本机识别。</p>
 <a href="https://www.ieh5.com/home/short-video/launch-data/launch-data" target="_blank" rel="noreferrer">打开海豚智投 <IconExternalLink size={14}/></a>
 <button className="btn primary" disabled={waiting} onClick={take}>{waiting?'等候选择…':'选择标签页并识别'}</button>
 {error&&<p role="alert">{error}</p>}<button className="link" onClick={()=>{toggle(false);upload(undefined,'ad')}}>改用截图或后台文字</button></section>}</div>
}
export function briefText(entry){
 const text=['请根据以下历史经验，写一篇适合本次出镜人的新口播稿。保留有用的做法，换一个具体场景，不要照抄旧稿。','参考作品　'+entry.title,'方向　'+(entry.goal==='natural'?'自然传播':'投流获客'),'复盘发现　'+(entry.fact||entry.short||entry.reason||'待补'),...((entry.proof?.details?.points||[]).slice(0,4).map(p=>'拍剪提示　'+p.at+' '+p.text)),'下次尝试　'+(entry.action||entry.shoot||'待定'),...(entry.shoot?['拍摄参考　'+entry.shoot]:[]),...(entry.cut?['剪辑参考　'+entry.cut]:[]),'验证状态　'+(entry.verdict||entry.status||'待验证'),'未验证的建议请作为假设。不要虚构数据或客户案例。','请按以下 Markdown 格式输出，每篇以一级标题开头。保留参考案例编号，不要念出编号。','# 选题标题',...(entry.example||entry.demo?[]:['参考案例：'+entry.key]),'出镜人：','口播：','分镜：','封面文案：','发布文案：'].join('\n')
 return text
}
export function Brief({entry,report}){
 return <button className="btn primary" onClick={()=>report('外部写稿参考',briefText(entry))}><IconClipboardText size={17}/>导出写稿参考</button>
}
