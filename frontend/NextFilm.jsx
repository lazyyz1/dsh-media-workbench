import {useState} from 'react'
import {IconArrowRight,IconChevronRight,IconFileText,IconClipboardText} from '@tabler/icons-react'
import {useLibrary} from './knowledge'
import {archive,fromFeishu} from './dossiers'
import {bookRoute,verdictLabel} from './MediaNav'
import {nextTopic} from './bridge'
import {probeLabel,probes} from './logic'
import {makeReleaseId} from './bridge'
import {cover} from './studio/media'

export function NextFilm({db}){
 const {items}=useLibrary(false)
 const recent=items.filter(r=>r.action && !r.demo).slice(0,5)
 const list=recent.length?recent:archive
 const [index,select]=useState(0)
 const r=list[index]||list[0]
 if(!r)return <section className="r-block reel-next"><div className="r-heading"><h2>下一条拍什么</h2><button className="r-link" onClick={()=>location.hash='#make?page=library'}>看作品 <IconArrowRight size={14}/></button></div><p>作品复盘后，值得再拍的选题会出现在这里。</p></section>
 const image=r.src || cover(db.cards.find(c=>c.receipts.some(x=>makeReleaseId(c,x)===r.source))?.thumb)
 const source=r.archived?'历史案例':(r.goal==='natural'?'自然流复盘':'投流复盘')
 const open=()=>location.hash=r.archived?fromFeishu(r.key):bookRoute(false,r.key)
 return <section className="r-block reel-next">
 <div className="r-heading"><h2>下一条拍什么</h2><button className="r-link" onClick={open}>看复盘 <IconArrowRight size={14}/></button></div>
 <div className="reel-suggest">
  <button className="reel-thumb" onClick={open} aria-label={'查看参考作品 '+r.title}>{image?<img alt="" src={image}/>:<IconFileText size={23}/>}</button>
  <div><small>{source} · {r.status||verdictLabel(r.verdict)}</small><b>{r.title}</b>
   {r.baseline!=null && <span>{probes[r.metric]} <strong>{probeLabel(r.metric,r.baseline)}</strong></span>}</div>
 </div>
 <p>{r.action}</p>
 <div className="reel-actions">
   <button className="btn primary" onClick={()=>{location.hash=(r.archived?fromFeishu(r.key):bookRoute(false,r.key))+'/brief'}}><IconClipboardText size={16}/>导出写稿参考</button>
   <button className="btn" onClick={()=>nextTopic({id:r.source},r.goal,false,r.key)}>写新稿</button>
   {list.length>1&&<button className="r-link" onClick={()=>select((index+1)%list.length)}>换一条</button>}
 </div></section>
}
const num=n=>n==null?'—':Number(n).toLocaleString('zh-CN')
const cost=n=>n==null?'—':'¥'+(n/100).toFixed(2)
export function RecentAds({rows,go}){
 const [all,setAll]=useState(false)
 if(!rows.length)return null
 return <section className="reel-ads">
 <header><h2>最新收集的投流数据</h2><small>按作品取最近一次记录，单独保留各自的统计时间</small></header>
 {rows.slice(0,all?rows.length:3).map(({v,rec})=>{
   const a=rec.vals
   return <button className="reel-row" key={v.id} onClick={()=>go('review',v.id,false,'','paid')}>
    <span><b>{v.title}</b><small>{v.owner} · {rec.at.slice(5,16).replace('T',' ')}</small></span>
    <span><small>投放消耗</small><b>{cost(a.spend)}</b></span>
    <span><small>点击人数</small><b>{num(a.visitors)}</b></span>
    <span><small>添加人数</small><b>{num(a.adds)}</b></span>
    <span><small>单次添加</small><b>{cost(a.adds>0&&a.spend!=null?a.spend/a.adds:null)}</b></span>
    <IconChevronRight size={16}/>
   </button>})}
   {rows.length>3&&<button className="link" onClick={()=>setAll(!all)}>{all?'收起':'查看全部 '+rows.length+' 条'}</button>}
 </section>
}

export function ReceiptTrend({observations,goal}){
 const paid=goal==='paid'
 const sequence=observations.filter(o=>o.type===(paid?'ad':'organic')).slice().sort((a,b)=>a.at.localeCompare(b.at))
 const [key,set]=useState(paid?'adds':'plays')
 const modes=paid?[['adds','成功添加'],['visitors','点击人数'],['spend','消耗']]:[['plays','播放'],['hold3s','3 秒留存'],['finishRate','完播率']]
 if(sequence.length<2)return null
 const selected=modes.find(x=>x[0]===key)||modes[0]
 const fmt=n=>key==='spend'?cost(n):['finishRate','hold3s'].includes(key)&&n!=null?num(n)+'%':num(n)
 const values=sequence.slice(-8).map(x=>({at:x.at.slice(5,16).replace('T',' '),number:x.vals[key]}))
 const max=Math.max(1,...values.map(v=>v.number||0))
 return <section className="paper history-plot">
 <header><h3>历次记录</h3><div className="x-choice">{modes.map(([k,label])=><button key={k} aria-pressed={k===key} onClick={()=>set(k)}>{label}</button>)}</div></header>
 <small>{selected[1]} · 最近 {values.length} 次，显示每次记录的数值</small>
 {values.map((x,i)=><div className="history-bar" key={i}><small>{x.at}</small><i><em style={{width:((x.number||0)*100/max)+'%'}}/></i><b>{fmt(x.number)}</b></div>)}
 </section>
}
