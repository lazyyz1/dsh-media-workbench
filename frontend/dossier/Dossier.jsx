import {Remake} from './Remake'
import {ArchiveTools,PerformanceTools} from './ArchiveTools'
import React,{useState,useEffect,useRef} from 'react'
import {IconPlayerPlayFilled,IconArrowRight,IconArrowUpRight,IconChevronRight,IconChevronDown,IconArrowLeft,IconClock,IconMovie,IconChartBar,IconBookmark,IconFileText,IconCopy,IconCheck,IconDownload,IconPencil,IconX,IconPlus,IconPlayerPauseFilled,IconMaximize,IconVolume,IconVolumeOff,IconExternalLink,IconScissors,IconEye,IconUsers,IconBulb,IconTargetArrow,IconNotes,IconClipboardCheck,IconFocus2,IconCamera,IconDatabase,IconFileDownload,IconNotebook,IconLayoutDashboard,IconTimeline,IconAdjustments,IconBook2,IconEdit,IconLayoutList,IconFolderOpen,IconFileCode} from '@tabler/icons-react'
import {createPlayer} from '../lib/player.mjs'
import {api,current,post,frame as getFrame} from '../session'
import {master,latest,name} from '../studio/model'
import {combined,exact} from '../connection'
import {LinkedSources} from '../HaitunArchive'
import {RelaunchPanel} from './RelaunchPanel'
import {groupPlans} from '../../shared/plan-runs.mjs'
import {checkIdentity} from '../lib/studio/submission.mjs'
const stamp=s=>String(Math.floor(s/60)).padStart(2,'0')+':'+String(Math.floor(s%60)).padStart(2,'0')
const tabs=[['复盘总览',IconLayoutDashboard],['逐段拆解',IconTimeline],['投流数据',IconChartBar],['拍剪手册',IconScissors],['档案资料',IconFolderOpen]]
const num=n=>n==null?'—':Number(n).toLocaleString('zh-CN')
const cash=n=>n==null?'—':'¥'+(n/100).toFixed(2)
const linkProps={target:'_blank',rel:'noopener noreferrer'}
function saveFile(text,name,mime='text/markdown'){
 const b=URL.createObjectURL(new Blob([text],{type:mime+';charset=utf-8'}))
 const l=document.createElement('a');l.href=b;l.download=name;l.click();setTimeout(()=>URL.revokeObjectURL(b),3000)
}
function Pair({items}){
 return <dl className="vx-pairs">{items.map(([k,v])=><div key={k}><dt>{k}</dt><dd>{v==null?'待补':v}</dd></div>)}</dl>
}
function Goto({at,play,children}){
 return <button type="button" className="vx-go" onClick={()=>play(at)}><IconPlayerPlayFilled size={11}/>{children||stamp(at)}</button>
}
function Player({h,clips,frame,video,seek,index,at,play,pause,onTick,playing,setPlaying,loadError,failed,setMark}){
 const [muted,mute]=useState(false),[speed,rate]=useState(1),[guide,safe]=useState(false)
 const el=video.current
 const toggle=()=>playing?pause():play(at>=h.original.seconds-.1?0:at)
 return <aside className="vx-aside">
   <div className="vx-player">
    <div className="vx-screen">
     <video playsInline ref={video} preload="metadata" poster={frame(0)} onClick={toggle} muted={muted} onPlay={()=>setPlaying(true)} onPause={()=>setPlaying(false)} onTimeUpdate={onTick} onEnded={()=>setPlaying(false)} onError={()=>loadError(true)}/>
     {failed&&<div className="vx-media-fail">{frame(index)&&<img src={frame(index)} alt="成片画面"/>}<span>当前无法播放，可继续查看档案。</span></div>}
     {guide&&<div className="vx-guide"><span>内部安全区参考</span></div>}
     {!playing&&!failed&&<button className="vx-play-large" onClick={toggle} aria-label="播放成片"><IconPlayerPlayFilled size={26}/></button>}
     <div className="vx-controls">
      <div className="vx-line" style={{'--played':(at/h.original.seconds*100)+'%'}}>
       <i/>{[0,1,2,3].map(j=><span key={j} style={{left:clips[j].start/h.original.seconds*100+'%'}}/>)}
       <input aria-label="定位到时间" type="range" min={0} max={h.original.seconds} value={Math.min(at,h.original.seconds)} step=".01" onChange={e=>seek(+e.target.value)}/>
      </div>
      <div><button disabled={failed} aria-label={playing?'暂停':'播放'} onClick={toggle}>{playing?<IconPlayerPauseFilled size={17}/>:<IconPlayerPlayFilled size={17}/>}</button>
      <small>{stamp(at)} <span>/ {stamp(h.original.seconds)}</span></small>
      <button className="vx-speed" onClick={()=>{const n=speed===1?1.25:speed===1.25?1.5:speed===1.5?2:1;rate(n);if(el)el.playbackRate=n}} aria-label="切换倍速">{speed}×</button>
      <button onClick={()=>mute(!muted)} aria-label="切换静音">{muted?<IconVolumeOff size={17}/>:<IconVolume size={17}/>}</button>
      <button aria-label="全屏" onClick={()=>{if(el?.requestFullscreen)el.requestFullscreen().catch(()=>el?.webkitEnterFullscreen?.());else el?.webkitEnterFullscreen?.()}}><IconMaximize size={17}/></button></div>
     </div>
    </div>
    <div className="vx-player-tools"><button aria-pressed={guide} onClick={()=>safe(!guide)}><IconFocus2 size={16}/>安全区</button>
      <button onClick={()=>{pause();setMark()}}><IconPlus size={16}/>记下这一秒</button>
    </div>
   </div>
   <div className="vx-now"><small><span/>当前片段　{stamp(clips[index].start)}</small><b>{clips[index].name}</b></div>
 </aside>
}
function Overview({play,show,card,metrics:a,clips,frame,canMoney,lesson}){
 return <>
  {canMoney&&a.spend!=null&&<div className="vx-numbers">
   <div className="vx-kpi-cap"><b>投流结果</b><span>按已确认的日数据汇总</span><button className="vx-link" onClick={()=>show(2)}>全部数据 <IconArrowRight size={15}/></button></div>
   <div className="vx-statrow">
    {[['付费播放',num(a.paid),'总播放 '+num(a.views)],['点击人数',num(a.visitors),'共点击 '+num(a.clicks)+' 次'],['成功添加',num(a.adds),'平台统计'],['单个添加成本',cash(a.cost),'消耗 '+cash(a.spend)]].map(([k,v,d])=><button key={k} onClick={()=>show(2)}>
    <span>{k}</span><strong>{v}</strong><small>{d}</small></button>)}
   </div>
  </div>}
  <section className="vx-briefing">
    <header><IconBulb size={20}/><h2>这条片，值得学什么？</h2></header>
    <p className="vx-lead">{lesson?.fact||'还没有记录复盘结论'}</p>
    <p>{lesson?.action||'回看成片和审片意见，记下下次可以尝试的改动。'}</p>
    <div className="vx-quickrow"><button className="vx-link" onClick={()=>show(3)}>查看拍剪与复盘 <IconArrowRight size={15}/></button></div>
  </section>
  {card.thumb&&<><div className="vx-subhead"><h2>回看关键片段</h2><button className="vx-link" onClick={()=>show(1)}>逐段拆解 <IconArrowRight size={15}/></button></div>
  <div className="vx-strip">{clips.map(({start,name},i)=><button key={i} onClick={()=>play(start)}>
   {frame(i)&&<img alt={name} src={frame(i)}/>}<span>{stamp(start)}</span><b>{name}</b></button>)}</div></>}
 </>
}
export function Dossier({id,snapshot,ensure,reload}){
 const [err,fail]=useState('')
 const card=snapshot.db.cards.find(x=>x.id===id)
 useEffect(()=>{if(card&&!card.loaded)ensure(id).catch(e=>fail(e.message))},[id])
 if(!card||err||!card.loaded)return <div className="live-empty">{err||(!card?'没有该作品的访问权限。':'正在读取作品…')} <a href="#make?page=library">返回作品库</a></div>
 return <Record card={card} snapshot={snapshot} reload={reload}/>
}
function Record({card,snapshot,reload}){
 const {id,title,workbench:w}=card
 const canMoney=w.canViewFunds
 const writer=w.allowedActions.includes('remake.submit')
 const hasMake=writer||snapshot.viewer.rights.length>0
 const back=()=>location.hash=hasMake?'#make?page=library':'#video'
 const cut=master(card)||latest(card)
 const [length,duration]=useState((cut?.workbench.durationMs||0)/1000)
 const [frames,setFrames]=useState([])
 const h={original:{seconds:length||1}}
 const clips=['开头','前段','中段','后段'].map((name,i)=>({name,start:i*length/4,end:(i+1)*length/4}))
 const locate=t=>Math.max(0,clips.findLastIndex(s=>s.start<=t))
 const frame=i=>frames[i]??card.thumb
 const lesson=snapshot.lessons?.find(l=>l.videoId===id)
 const rows=snapshot.reports.snapshots.filter(r=>exact(r)&&r.videoId===id)
 const plans=groupPlans(rows.map(r=>({...r,...r.financial})))
 async function saveRun(data){
   await checkIdentity({api,me:snapshot.me,current:()=>current()?.me===snapshot.me&&
     location.hash.split('/')[1]===id})
   await post('/videos/'+id+'/relaunches',data)
   await reload()
 }
 const metrics=combined(rows)
 const [fact,writeFact]=useState(lesson?.fact||''),[action,writeAction]=useState(lesson?.action||'')
 const [goal,purpose]=useState(lesson?.goal||(rows.length?'paid':'natural'))
 const video=useRef(null),stop=useRef(null),firstSeek=useRef(null),clock=useRef(null)
 const [tab,setTab]=useState(/\/(remake|archive)$/.test(location.hash)?4:canMoney&&location.hash.endsWith('/data')?2:0),[at,setAt]=useState(0),[playing,setPlaying]=useState(false),[failed,loadError]=useState(false)
 const [flash,msg]=useState(''),[busy,wait]=useState(false),[warning,warn]=useState('')
 
 
 const pointer=locate(at)
 function toast(s){msg(s);clearTimeout(clock.current);clock.current=setTimeout(()=>msg(''),3600)}
 useEffect(()=>{
   document.title='一视频一档 · '+title
   const el=video.current
   if(!cut?.playbackAllowed||!el){loadError(true);return}
   let live=true
   const ready=()=>{if(Number.isFinite(el.duration))duration(el.duration);if(firstSeek.current!==null){el.currentTime=firstSeek.current;firstSeek.current=null}}
   const player=createPlayer(el,api,{videoId:id,cutVersionId:cut.id},()=>loadError(true))
   el.addEventListener('loadedmetadata',ready)
   player.renew().catch(()=>{if(live)loadError(true)})
   if(cut.workbench.hasPreview)Promise.all([0,1,2,3].map(j=>getFrame(id,cut.id,j).catch(()=>null))).then(x=>{if(live)setFrames(x)})
   return ()=>{live=false;clearTimeout(clock.current);el.removeEventListener('loadedmetadata',ready);player.close()}
 },[cut?.id])
 function time(){const el=video.current;if(!el)return;const n=el.currentTime;setAt(n)
   if(stop.current!==null&&n>=stop.current-.03){const end=stop.current;stop.current=null;el.pause();el.currentTime=Math.max(0,end-.045);setAt(Math.max(0,end-.045))}}
 function pause(){const el=video.current;el?.pause();if(el?.readyState)setAt(el.currentTime);stop.current=null}
 function seek(n){stop.current=null;setAt(n);const el=video.current;if(!el?.readyState){firstSeek.current=n;return}el.currentTime=n}
 function play(n,end=null){
   seek(n);stop.current=end
   if(!failed)video.current.play().catch(e=>{if(e.name!=='AbortError')toast('请在播放器中点播放')})
   if(matchMedia('(max-width: 760px)').matches)video.current.closest('.vx-aside').scrollIntoView({block:'start'})
 }
 function show(i,focus=null){setTab(i);window.scrollTo({top:0,behavior:'instant'})}
 function highlight(n){show(1,n);play(n,clips[locate(n)].end)}
 async function record(){
   if(busy)return
   wait(true);warn('')
   try{
     await post('/videos/'+id+'/lessons',{version:card.rowVersion,revision:lesson?.revision??0,goal,fact:fact.trim(),action:action.trim()})
     await reload();toast('已保存到单片档案和知识库')
   }catch(e){warn(e.message)}finally{wait(false)}
 }
 const download=()=>saveFile(['# '+title,id,card.body,...card.receipts.map(r=>r.platform+' '+r.name+' '+r.at),lesson?.fact,lesson?.action].filter(Boolean).join('\n\n'),id+'.md')
 return <div className="vx">
  <header className="vx-global"><div>
   <div className="vx-trail">
    <button className="vx-brand" onClick={back||(()=>show(0))}><span><svg width="23" height="23" viewBox="0 0 36 36"><path fill="#b6d6ff" d="M5 7h8l17 22h-8z"/><path fill="white" d="M22 7h8L13 29H5z"/><path fill="#b6d6ff" d="M27 14l6 4-6 4z"/></svg></span>鑫世界</button>
    {back&&<><i/><button onClick={back}>{hasMake?'作品库':'视频数据'}</button><IconChevronRight size={14}/></>}<strong>一视频一档</strong>
   </div>
   <div className="vx-actions">
    <button className="vx-outline" aria-label="导出档案" onClick={download}><IconDownload size={16}/><span>导出档案</span></button>
    {writer&&<button className="vx-primary" onClick={()=>{location.hash='#dossier/'+id+'/remake';show(4)}}><IconPencil size={17}/>用这条写新稿</button>}
   </div>
  </div></header>
  <main className="vx-main">
   <div className="vx-heading">
    <div><small><span>{id}</span><i/>{card.receipts.map(r=>r.platform).join(' · ')||'待发布'} {card.receipts[0]?.at?.slice(0,10)}</small>
    <h1>{title}</h1>
    <div className="vx-meta"><b>{card.ip}</b><span>{card.clips.length} 个版本</span><i/><span>{card.receipts.length} 条发布记录</span></div></div>
   </div>
   <div className="vx-layout">
    <Player {...{video,h,clips,frame,seek,index:pointer,at,play,pause,onTick:time,playing,setPlaying,loadError,failed,setMark:()=>{show(3);writeFact(f=>f+' '+stamp(at)+' ')}}}/>
    <div className="vx-body">
     <nav aria-label="档案内容" className="vx-tabs">{tabs.map(([s,I],i)=>(canMoney||i!==2)&&<button key={i} aria-pressed={tab===i} onClick={()=>show(i)}><I size={17}/>{s}</button>)}</nav>
     {tab===0&&<Overview {...{card,metrics,clips,frame,canMoney,lesson,play,show}}/>}
     {tab===1&&<><div className="vx-subhead"><h2>版本与审片意见</h2></div>
       {card.clips.map(c=><section className="vx-box" key={c.id}><h3>{c.kind} V{c.rev}　{c.decision}</h3>
       {c.notes.map(n=><p key={n.id}>{c.id===cut.id?<Goto play={play} at={n.at}/>:stamp(n.at)} {n.who} · {n.text}</p>)}
       {c.reason&&<p>{c.reason}</p>}{!c.notes.length&&<p>没有批注</p>}</section>)}
       <section className="vx-box"><h3>拍摄稿</h3><p style={{whiteSpace:'pre-wrap'}}>{card.body||'尚未提交'}</p></section></>}
     {tab===2&&canMoney&&<>
       <RelaunchPanel key={id} plans={plans} history={w.relaunches} refresh={reload}
         save={w.allowedActions.includes('funds.write')?saveRun:null}
         details={plan=>plan.list.map(r=><div key={r.snapshotId}><b>{r.businessDate}</b><Pair items={[[ '现金',cash(r.cashSpendFen)],['微信豆',cash(r.wechatBeansFen)],['平台添加',num(r.platformAddUsers)],['点击次数',num(r.clickTimes)]]}/></div>)}/>
       <div className="vx-subhead"><h2>投流与添加</h2><span>已确认 · {rows.length} 条{rows.length>1?' · 人数未跨记录去重':''}</span></div>
       <div className="vx-funnel">{[[num(metrics.paid),'付费播放次数'],[num(metrics.visitors),'点击组件人数'],[num(metrics.adds),'成功添加人数'],[cash(metrics.cost),'单个添加成本']].map(([v,k],i)=><div key={k}><small>{k}</small><b>{v}</b>{i<3&&<IconChevronRight size={18}/>}</div>)}</div>
       <LinkedSources snapshot={snapshot} card={card}/>
       </>}
     {tab===2&&canMoney&&<PerformanceTools {...{card,snapshot,reload,toast}}/>}
     {tab===4&&<ArchiveTools {...{card,snapshot,reload,toast,show,play}}/>}
     {tab===3&&<section className="vx-box"><h3>拍剪复盘</h3>
       {w.allowedActions.includes('lesson.write')&&snapshot.lessonsEnabled?<div className="live-form">
       <select aria-label="复盘口径" value={goal} onChange={e=>purpose(e.target.value)}><option value="natural">自然流</option><option value="paid">投流</option></select>
       <label>这条视频有什么发现<textarea maxLength={300} value={fact} onChange={e=>writeFact(e.target.value)}/></label>
       <label>下一条怎么拍<textarea maxLength={300} value={action} onChange={e=>writeAction(e.target.value)}/></label>
       <button className="vx-primary" disabled={busy||!fact.trim()||!action.trim()} onClick={record}>保存到知识库</button>{warning&&<p role="alert">{warning}</p>}</div>:<p>{lesson?.fact||'暂无可见复盘'} {lesson?.action}</p>}</section>}
     {tab===4&&<><Remake {...{card,snapshot,reload,toast}}/><section className="vx-box"><h3>发布记录</h3>{card.receipts.map(r=><p key={r.id}>{r.platform} · {r.name}　{r.at}　{r.platformPostId}</p>)}{!card.receipts.length&&<p>暂未发布</p>}</section>
       <section className="vx-box"><h3>制作记录</h3>{card.history.map((e,i)=><p key={i}>{e.when} · {e.who}　{e.what}</p>)}</section>
       <section className="vx-box"><h3>原稿与修订</h3>{card.scriptVersions.map(s=><details key={s.revision}><summary>{s.title} · 第 {s.revision} 版</summary><p style={{whiteSpace:'pre-wrap'}}>{s.body}</p></details>)}</section>
       </>}
    </div></div></main>{flash&&<div role="status" className="vx-toast">{flash}</div>}</div>
}
