import React,{useState,useEffect,useRef} from 'react'
import {IconPlayerPlayFilled,IconArrowRight,IconArrowUpRight,IconChevronRight,IconChevronDown,IconArrowLeft,IconClock,IconMovie,IconChartBar,IconBookmark,IconFileText,IconCopy,IconCheck,IconDownload,IconPencil,IconX,IconPlus,IconPlayerPauseFilled,IconMaximize,IconVolume,IconVolumeOff,IconExternalLink,IconScissors,IconEye,IconUsers,IconBulb,IconTargetArrow,IconNotes,IconClipboardCheck,IconFocus2,IconCamera,IconDatabase,IconFileDownload,IconNotebook,IconLayoutDashboard,IconTimeline,IconAdjustments,IconBook2,IconEdit,IconLayoutList,IconFolderOpen,IconFileCode} from '@tabler/icons-react'
import {id,title,historic as h,campaign as a,result,archiveUrl,clips,findings,exercises,craft,checklists,creativeIndex,draft,stamp,asPacket,asMarkdown,formattedScript,briefText,asLesson} from './record.mjs'
const key='xsj.dossier.v1.'+id
const tabs=[['复盘总览',IconLayoutDashboard],['逐段拆解',IconTimeline],['投流数据',IconChartBar],['拍剪手册',IconScissors],['档案资料',IconFolderOpen]]
const frame=i=>DATA.dzImages[clips[i].frame]
const preview=()=>{
 const node=document.getElementById('local-1')
 if(!node)return ''
 const encoded=node.textContent, parts=[]
 for(let i=0;i<encoded.length;i+=65536)parts.push(Uint8Array.from(atob(encoded.slice(i,i+65536)),s=>s.charCodeAt(0)))
 return URL.createObjectURL(new Blob(parts,{type:'video/mp4'}))
}
const locate=t=>Math.max(0,clips.findLastIndex(s=>s.start<=t))
const num=n=>n==null?'待补':Number(n).toLocaleString('zh-CN')
const cash=n=>n==null?'待补':'¥'+(n/100).toFixed(2)
const linkProps={target:'_blank',rel:'noopener noreferrer'}
function getStored(s){
 try{return JSON.parse(localStorage.getItem(s)||'{}')||{}}catch{return {}}
}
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
function Player({video,seek,index,at,play,pause,onTick,playing,setPlaying,loadError,failed,setMark}){
 const [muted,mute]=useState(false),[speed,rate]=useState(1),[guide,safe]=useState(false)
 const el=video.current
 const toggle=()=>playing?pause():play(at>=h.original.seconds-.1?0:at)
 return <aside className="vx-aside">
   <div className="vx-player">
    <div className="vx-screen">
     <video playsInline ref={video} preload="metadata" poster={frame(0)} onClick={toggle} muted={muted} onPlay={()=>setPlaying(true)} onPause={()=>setPlaying(false)} onTimeUpdate={onTick} onEnded={()=>setPlaying(false)} onError={()=>loadError(true)}/>
     {failed&&<div className="vx-media-fail"><img src={frame(index)} alt="原片静帧"/><span>播放未就绪，仍可查看静帧和档案。</span></div>}
     {guide&&<div className="vx-guide"><span>内部安全区参考</span></div>}
     {!playing&&!failed&&<button className="vx-play-large" onClick={toggle} aria-label="播放成片"><IconPlayerPlayFilled size={26}/></button>}
     <div className="vx-controls">
      <div className="vx-line" style={{'--played':(at/h.original.seconds*100)+'%'}}>
       <i/>{[0,3,4,5,6,8,9].map(j=><span key={j} style={{left:clips[j].start/h.original.seconds*100+'%'}}/>)}
       <input aria-label="定位到时间" type="range" min={0} max={h.original.seconds} value={Math.min(at,h.original.seconds)} step=".01" onChange={e=>seek(+e.target.value)}/>
      </div>
      <div><button disabled={failed} aria-label={playing?'暂停':'播放'} onClick={toggle}>{playing?<IconPlayerPauseFilled size={17}/>:<IconPlayerPlayFilled size={17}/>}</button>
      <small>{stamp(at)} <span>/ 01:52</span></small>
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
function Overview({play,show,open,writer}){
 return <>
  <div className="vx-numbers">
   <div className="vx-kpi-cap"><b>投流结果</b><span>海豚智投 · 24 小时已结束</span><button className="vx-link" onClick={()=>show(2)}>全部数据 <IconArrowRight size={15}/></button></div>
   <div className="vx-statrow">
    {[['付费播放',num(a.paidPlays),'总播放 45,000'],['点击人数','41','共点击 49 次'],['成功添加','8','点击后添加 19.5%'],['单个添加成本','¥40','消耗 ¥320.00']].map(([k,v,d],i)=><button key={k} onClick={()=>show(2)}>
    <span>{k}</span><strong>{v}</strong><small>{d}</small></button>)}
   </div>
  </div>
  <section className="vx-briefing">
    <header><IconBulb size={20}/><h2>这条片，值得学什么？</h2></header>
    <p className="vx-lead">先让校长想到隔壁四家店，再让他算一笔美术课的账。</p>
    <p>林老师没有先解释 AI 是什么。她先问同行都用上了怎么办，再把话落到一节课上。建议下一条保留这个结构，单独验证结尾能否带来更准的咨询。</p>
    <div className="vx-quickrow"><Goto play={play} at={0}>00:00　同行压力</Goto><Goto play={play} at={29.8}>00:29　美术课算账</Goto><Goto play={play} at={107.5}>01:47　领取入口</Goto></div>
  </section>
  <div className="vx-subhead"><h2>回看关键片段</h2><button className="vx-link" onClick={()=>show(1)}>全部 10 段 <IconArrowRight size={15}/></button></div>
  <div className="vx-strip">{creativeIndex.map(({at},i)=><button key={at} onClick={()=>play(at)}>
   <div><img src={frame(locate(at))} alt={clips[locate(at)].name}/><i><IconPlayerPlayFilled size={11}/></i><time>{stamp(at)}</time></div><b>{['第一句留人','用课价提问','回扣开头','讲团队交付','补录结尾'][i]}</b></button>)}</div>
  <div className="vx-questions">{findings.map((f,i)=><section key={i}><h3><span>0{i+1}</span>{f.title}</h3><p>{f.body}</p><div>{f.moments.map(n=><Goto key={n} play={play} at={n}/>)}</div><small>{f.caveat}</small></section>)}</div>
  <section className="vx-next"><div><span>下条只改一处</span><h3>试着把“这套东西”说具体</h3><p>原片每 41 个点击者中有 8 人添加。若同样的资料改用明确名称，能否留下更多真正经营校区的人？</p></div>
   {writer&&<button className="vx-primary" onClick={()=>open('create')}>设计下一条 <IconArrowRight size={16}/></button>}</section>
 </>
}
function Transcript({index,play,pause,seek,playing,copy,focusAt,show}){
 const focused=focusAt!==null
 const [search,q]=useState('')
 const [detail,set]=useState('解读')
 const [current,select]=useState(focused?locate(focusAt):null)
 const shown=clips.map((s,i)=>({...s,i})).filter(s=>focused?s.i===locate(focusAt):[s.quote,s.name,s.tag,s.visual,creativeIndex.find(c=>locate(c.at)===s.i)?.tag].join('').toLowerCase().includes(search.trim().toLowerCase()))
 const active=current??index
 return <>
  <div className="vx-subhead"><h2>{focused?'关键片段 · '+stamp(focusAt):'按原声拆成 10 段'}</h2><button className="vx-link" onClick={()=>copy(clips.map(s=>stamp(s.start)+'　'+s.quote).join('\n'))}><IconCopy size={15}/>复制口播</button></div>
  <p className="vx-muted">此处展示示例台词和时间轴，画面为自动生成的无声测试图。</p>
  <div className="vx-tools">{focused?<button className="vx-link" onClick={()=>show(1)}><IconArrowLeft size={15}/>返回全部 10 段</button>:<input type="search" placeholder="搜索台词，如「四家店」" aria-label="搜台词" value={search} onChange={e=>{q(e.target.value);select(null)}}/>}
   <div className="vx-switch">{['解读','写稿','拍摄','剪辑'].map(k=><button key={k} aria-pressed={detail===k} onClick={()=>set(k)}>{k}</button>)}</div></div>
  {!shown.length&&<p>没有找到对应的台词。<button className="vx-link" onClick={()=>q('')}>清空搜索</button></p>}
  <div className="vx-rows">{shown.map(s=><article key={s.i} className={active===s.i?'expanded':''}>
   <button className="vx-row" onClick={()=>{const expanded=active===s.i;select(expanded?-1:s.i);if(!expanded){pause();seek(s.start)}}} aria-expanded={active===s.i}>
    <img src={frame(s.i)} alt=""/><span><small><time>{stamp(s.start)} – {s.i===9?'01:52':stamp(s.end)}</time> {s.tag}</small><b>{s.name}</b>{active!==s.i&&<em>{s.quote}</em>}</span>
    <IconChevronDown size={17}/></button>
   {active===s.i&&<div className="vx-row-detail">
    <div className="vx-clip-tools"><button className="vx-link" onClick={()=>{if(index===s.i&&playing)pause();else play(s.start,s.end)}}>{index===s.i&&playing?<IconPlayerPauseFilled size={15}/>:<IconPlayerPlayFilled size={14}/>}{index===s.i&&playing?'暂停':'只播这段'}</button>
    <button className="vx-link" onClick={()=>copy(s.quote)}><IconCopy size={14}/>复制这段话</button></div>
    <blockquote>{s.quote}</blockquote>
    <p><b>实片画面</b>{s.visual}</p>
    <p className="vx-emphasis"><b>{detail==='解读'?'复盘判断':detail+'参考'}</b>{s[{解读:'reading',写稿:'write',拍摄:'shoot',剪辑:'edit'}[detail]]}</p>
   </div>}
  </article>)}</div></>
}
function Metrics(){
 const [detailed,toggle]=useState(false)
 return <>
  <div className="vx-subhead"><h2>花了 320 元，多少人成功添加？</h2><span className="vx-mint">24 小时 · 已跑完</span></div>
  <div className="vx-funnel">{[['40,500','付费播放次数'],['41','点击组件人数'],['8','成功添加人数'],['待核实','销售确认有效']].map(([v,k],i)=><div key={k}><small>{k}</small><b>{v}</b>{i<3&&<IconChevronRight size={18}/>}</div>)}</div>
  <p className="vx-muted">总客资 11 人，成功添加通讯录 8 人。客户是否符合目标、多少人成交，等销售按来源核实。</p>
  <section className="vx-box">
    <h3>单片复盘 · 这笔投放带来了什么</h3>
    <Pair items={[[ '单个添加成本', '¥'+result.costPerAddedYuan],['点击后添加比例',result.clickedToAddedPercent+'%'],['每万次付费播放点击',result.visitorsPer10kPaid+' 人'],['每万次付费播放添加',result.addsPer10kPaid+' 人']]}/>
    <p>预算已用完。41 人共点击 49 次，8 人成功添加。每人 40 元是成功添加的成本。还需核实其中有多少位校长真正需要升级课程。</p>
    <p className="vx-muted">片尾提到领取资料，未说明具体内容。下次可以先把资料名和适用人群说清楚，再看实际咨询需求。缺少留存和分段转化，暂时无法判断哪句话带来了添加。</p>
    <a className="vx-link" href={archiveUrl} {...linkProps}>飞书链接示例 <IconArrowUpRight size={14}/></a>
  </section>
  <section className="vx-box"><h3>视频互动</h3>
   <Pair items={[['总播放','45,000 次'],['付费播放','40,500 次'],['关注','160'],['转发','135'],['点赞','19'],['评论','7'],['自然流播放',null],['3 秒留存 / 完播',null]]}/>
   <p className="vx-muted">总播放与付费播放来自历史汇总，不直接相减推算自然流。没有留存曲线，不能判断观众具体在哪一秒离开。</p></section>
  <section className="vx-box"><h3>海豚智投 · 定向加热</h3>
   <Pair items={[['消耗 / 预算','¥320 / ¥320'],['投放进度','100%'],['点击次数 / 人数','49 次 / 41 人'],['总客资 / 净客资','11 人 / 8 人'],['组件点击率','0.12%'],['点击成本','¥6.53'],['平台 CPM','¥7.90'],['平台空耗值','¥17.50'],['关注成本','¥2.00'],['每万次付费播放添加','1.98 人'],['出价','600 微信豆'],['放宽定向','已开启']]}/>
   <p>推广 AI 线下课程，定向 30～49 岁教培经营者，覆盖京津冀等多城。真实受众画像仍需平台报告。</p>
   <button className="vx-link" aria-expanded={detailed} onClick={()=>toggle(!detailed)}><IconDatabase size={15}/> {detailed?'收起计算说明':'为什么有 19.5% 和 16.3% 两个数字？'}</button>
   {detailed&&<div className="vx-calc"><p>按人数计算，8 ÷ 41 ≈ 19.5%。按次数计算，8 ÷ 49 ≈ 16.3%。本文按人数计算。每万次付费播放带来 {result.addsPer10kPaid} 人添加。</p><p>飞书旧档写的是每万次 2.00 人。按 8 ÷ 40,500 × 10,000 计算，保留两位小数为 1.98 人，两个值均保留。</p><p>每千次付费播放费用按消耗与付费播放复算。平台 CPM 表示千次展示成本，分母可能不同。</p></div>}
  </section>
 </>
}


function Guide({play,model,patch,open,writer,option}){
 const prompts=checklists[option.id]
 const checks=model.checkedByPlan?.[option.id]||[]
 const [role,choose]=useState('拍摄')
 const anchors={'写稿':[0,29,50],'拍摄':[1.5,32.5,107.5],'粗剪':[45.8,29,107.5],'精剪':[.8,32.5,108.8],'运营':[107.5,0,46.8]}
 return <>
  <div className="vx-subhead"><h2>下一条怎么做</h2><span className="vx-muted">按岗位看方法</span></div>
  <div className="vx-switch roles">{Object.keys(craft).map(k=><button key={k} aria-pressed={k===role} onClick={()=>choose(k)}>{k}</button>)}</div>
  <div className="vx-recipes">{craft[role].map(([name,text],i)=><article key={name}>
   <button onClick={()=>play(anchors[role][i])}><img src={anchors[role][i]===.8?DATA.dzImages['0.80']:frame(locate(anchors[role][i]))} alt=""/><time>{stamp(anchors[role][i])}</time></button>
   <div><b>{name}</b><p>{text}</p><Goto play={play} at={anchors[role][i]}>回看</Goto></div></article>)}</div>
  <section className="vx-box"><h3>拍剪参数和注意点</h3>
    <Pair items={[['画幅','9:16 竖屏'],['原件帧率','60 fps'],['检测到的场景变化','5 处'],['超过 0.4 秒的静音','0 处'],['原报告平均音量','−17.7 dB'],['峰值','0.0 dB']]}/>
    <p className="vx-muted">报告按场景阈值 0.18 检出 0.05、3.38、28.65、33.47、107.50 秒五处变化，不能等同于工程切点。静音检测阈值 −32 dB，背景音乐也会参与检测。</p>
    <p>内部构图参考为上 12%、下 25%、左 6%、右 16% 留白，可打开播放器下方的安全区查看。具体遮挡以发布端为准。</p></section>
  <section className="vx-box"><div className="vx-subhead"><h3>{option.title} · 待办</h3><small>{checks.filter(Boolean).length} / {prompts.length}　仅本机</small></div>
    {prompts.map((v,i)=><label className="vx-check" key={i}><input type="checkbox" checked={!!checks[i]} onChange={()=>patch({checkedByPlan:{...model.checkedByPlan,[option.id]:prompts.map((_,k)=>k===i?!checks[k]:!!checks[k])}})}/>{v}</label>)}
    {writer&&<button className="vx-primary" onClick={()=>open('create')}>查看改稿方案 <IconArrowRight size={16}/></button>}
  </section>
 </>
}
function Materials({model,patch,play,open,highlight}){
 return <>
  <div className="vx-subhead"><h2>这份档案留了什么</h2><span className="vx-muted">历史补录 · 2026.12.12 核对</span></div>
  <section className="vx-box"><h3>写稿参考索引</h3>
   {creativeIndex.map(c=><div className="vx-key" key={c.key}>
     <Goto play={highlight} at={c.at}/><div><b>{c.label} · {c.tag}</b><p>{c.idea}</p></div></div>)}
   <small>点击时间测试片段定位，标签随档案导出。</small>
  </section>
  <section className="vx-box"><h3>发布和制作</h3>
  <Pair items={[['作品编号',id],['出镜人','林老师'],['平台','视频号'],['账号','示例校区'],['发布时间','2026-12-11 14:30:11'],['推广产品','AI 线下课程'],['原始稿件','未找到'],['成片听写','已整理 10 段'],['拍摄 / 剪辑','待补姓名'],['终审版本 / 批注','旧档未记录'],['云盘文件夹','待补链接'],['二创授权','需另行确认']]}/>
  <p className="vx-muted">演示数据仅用于测试流程。链接为占位地址。</p>
  <div className="vx-quickrow"><a href={archiveUrl} {...linkProps} className="vx-link">飞书链接示例 <IconArrowUpRight size={14}/></a><a href={h.feishu} {...linkProps} className="vx-link">来源占位 <IconArrowUpRight size={14}/></a><a href={h.publicUrl} {...linkProps} className="vx-link">视频占位 <IconArrowUpRight size={14}/></a></div></section>
  <section className="vx-box"><h3>成片原件与数据来源</h3>
  <p>{h.original.file}</p><p className="vx-muted">1080 × 1920 · 60 fps · HEVC + AAC · 148.00 MiB · 111.874 秒。页面使用 216 × 384 的 H.264 无声测试图。原档时长按秒截为 01:51，播放器四舍五入为 01:52。</p>
  <details><summary>原文件校验值与来源</summary><code>SHA-256　{h.original.sha256}</code>
   <p>1　此处为档案字段示例，画面与台词独立模拟。</p>
   <p>2　模拟的单片数据，未连接投流后台。</p>
   <p>3　历史档案中的拍剪建议与本次复盘。没有原始剪映工程，实际滤镜、灯光参数和剪辑设置无法确认。</p>
  </details></section>
  <section className="vx-box"><div className="vx-subhead"><h3>我的复盘笔记</h3><button className="vx-link" onClick={()=>open('mark')}><IconPlus size={15}/>添加时间点</button></div>
  {model.notes.length===0?<p className="vx-muted">对具体镜头有看法时，暂停视频记下一句。笔记与历史审片意见分开保留。</p>:model.notes.map((n,i)=><p key={i}><Goto at={n.at} play={play}/>　{n.text}</p>)}
  <textarea maxLength={520} aria-label="复盘补充" placeholder="补充结论或匿名反馈，勿放入客户身份信息。" value={model.memo} onChange={e=>patch({memo:e.target.value})}/>
  <small>笔记只保存在当前浏览器。可随档案导出。</small></section>
 </>
}

function Modal({title,close,children}){
 const ref=useRef(null)
 useEffect(()=>{const dlg=ref.current;dlg.showModal();return ()=>dlg.close()},[])
 return <dialog className="vx-dialog" ref={ref} onCancel={e=>{e.preventDefault();close()}}><header><b>{title}</b><button aria-label="关闭" onClick={close}><IconX size={19}/></button></header><div className="vx-dialog-body">{children}</div></dialog>
}
export function Dossier({src,back,writeNext,createLesson,saved,canMoney=true,writer=true,person='本机',getChildren,offline=false}){
 const video=useRef(null),stop=useRef(null),firstSeek=useRef(null),clock=useRef(null)
 const [tab,setTab]=useState(0),[at,setAt]=useState(0),[playing,setPlaying]=useState(false),[failed,loadError]=useState(false)
 const [windowName,open]=useState(''),[text,edit]=useState(''),[flash,msg]=useState(''),[busy,wait]=useState(false),[warning,warn]=useState('')
 const [showDraft,mode]=useState(false),[extra,setExtra]=useState(''),[editing,adjust]=useState(null)
 const [focusAt,setFocusAt]=useState(null)
 const storageKey=key+'.'+person
 const [model,save]=useState(()=>({notes:[],memo:'',checkedByPlan:{},option:'close',...getStored(storageKey)}))
 const option=exercises.find(x=>x.id===model.option)||exercises[0]
 const children=getChildren?.()||[]
 const archive=()=>({...model,relatedDrafts:children.map(c=>({id:c.id,title:c.title}))})
 const [stored,storedNow]=useState(true)
 const pointer=locate(at)
 function toast(s){msg(s);clearTimeout(clock.current);clock.current=setTimeout(()=>msg(''),2600)}
 function patch(change){
  const next={...model,...change};save(next)
  try{localStorage.setItem(storageKey,JSON.stringify(next));storedNow(true)}catch{storedNow(false)}
 }
 useEffect(()=>{
  document.title='一视频一档 · '+title
  const media=src?src():preview()
  if(media){video.current.src=media}else loadError(true)
  const el=video.current
  const ready=()=>{if(firstSeek.current!==null){el.currentTime=firstSeek.current;firstSeek.current=null}}
  el.addEventListener('loadedmetadata',ready)
  return ()=>{clearTimeout(clock.current);el.removeEventListener('loadedmetadata',ready);el.pause();if(!src&&media)URL.revokeObjectURL(media)}
 },[])
 function time(){const el=video.current;if(!el)return;const n=el.currentTime;setAt(n)
   if(stop.current!==null&&n>=stop.current-.03){const end=stop.current;stop.current=null;el.pause();el.currentTime=Math.max(0,end-.045);setAt(Math.max(0,end-.045))}}
 function pause(){const el=video.current;el?.pause();if(el?.readyState)setAt(el.currentTime);stop.current=null}
 function seek(n){stop.current=null;setAt(n);const el=video.current;if(!el?.readyState){firstSeek.current=n;return}el.currentTime=n}
 function play(n,end=null){
   seek(n);stop.current=end
   if(!failed)video.current.play().catch(e=>{if(e.name!=='AbortError')toast('请在播放器中点播放')})
   if(matchMedia('(max-width: 760px)').matches)video.current.closest('.vx-aside').scrollIntoView({block:'start'})
 }
 function show(i,focus=null){setTab(i);setFocusAt(focus);window.scrollTo({top:0,behavior:'instant'})}
 function highlight(n){show(1,n);play(n,clips[locate(n)].end)}
 function popup(s){pause();warn('');edit('');adjust(null);mode(s==='create'&&option.id==='new');open(s)}
 function close(){open('');warn('')}
 async function copy(s){
   try{await navigator.clipboard.writeText(s);toast('已复制')}catch{edit(s);open('copy')}
 }
 async function confirmLesson(){
  if(!createLesson||busy)return
  wait(true);warn('')
  try{
   await createLesson(asLesson(option,model.memo,model.notes,saved?.revision||0))
   close();toast('经验已存入本机知识库 · 待验证')
  }catch(e){warn(e.message||'请刷新后重试')}finally{wait(false)}
 }
 const actions={play,pause,seek,playing,index:pointer,copy,open:popup,writer,model,patch,show,highlight,focusAt,option}
 const draftText=formattedScript()
 const brief=briefText(option,extra.trim())
 return <div className="vx">
  <header className="vx-global"><div>
   <div className="vx-trail">
    <button className="vx-brand" onClick={back||(()=>show(0))}><span><svg width="23" height="23" viewBox="0 0 36 36"><path fill="#b6d6ff" d="M5 7h8l17 22h-8z"/><path fill="white" d="M22 7h8L13 29H5z"/><path fill="#b6d6ff" d="M27 14l6 4-6 4z"/></svg></span>鑫世界</button>
    {back&&<><i/><button onClick={back}>作品库</button><IconChevronRight size={14}/></>}<strong>一视频一档</strong>
   </div>
   <div className="vx-actions">
    <button className="vx-outline" aria-label="导出档案" onClick={()=>popup('export')}><IconDownload size={16}/><span>导出档案</span></button>
    {writer&&<button className="vx-primary" onClick={()=>popup('create')}><IconPencil size={17}/>用这条写新稿</button>}
   </div>
  </div></header>
  <main className="vx-main">
   <div className="vx-heading">
    <div><small><span>{id}</span><i/>视频号 <i/> 2026 年 12 月 11 日发布</small>
    <h1>{title}</h1>
    <div className="vx-meta"><b>林老师</b><span>示例校区</span><i/><span>AI 线下课程</span><i/><span>实景授课切片</span></div></div>
    <a className="vx-origin" href={archiveUrl} {...linkProps}><IconFileText size={16}/>飞书链接示例<IconArrowUpRight size={14}/></a>
   </div>
   <div className="vx-layout">
    <Player {...{video,seek,index:pointer,at,play,pause,onTick:time,playing,setPlaying,loadError,failed,setMark:()=>popup('mark')}}/>
    <div className="vx-body">
     <nav aria-label="档案内容" className="vx-tabs">{tabs.map(([s,I],i)=>(canMoney||[1,3].includes(i))&&<button key={i} aria-pressed={tab===i} onClick={()=>show(i)}><I size={17}/>{s}</button>)}</nav>
     {!stored&&<div className="vx-alert">本机无法保存笔记，请及时导出。</div>}
     {(tab===1||(!canMoney&&![1,3].includes(tab)))&&<Transcript key={focusAt??"all"} {...actions}/>}
     {tab===0&&canMoney&&<Overview {...actions} play={highlight}/>}
     {tab===2&&canMoney&&<Metrics/>}
     {tab===3&&<Guide {...actions}/>}
     {tab===4&&canMoney&&<Materials {...actions}/>}
     {canMoney&&<section className="vx-trace">
      <header><IconBook2 size={17}/><b>经验沉淀</b><span>{saved?'已收录 · 待验证':'本次复盘 · 待验证'}</span></header>
      <p>{saved?.action||option.change}</p>
      {children.length>0&&<p>已关联 {children.length} 篇稿件　{children.slice(0,3).map(c=>c.title).join('、')}</p>}
      <div className="vx-quickrow">{createLesson&&<button className="vx-link" onClick={()=>popup('save')}><IconBookmark size={15}/>{saved?'更新知识库经验':'存入知识库'}</button>}
       <button className="vx-link" onClick={()=>popup('mark')}><IconNotes size={15}/>我的笔记 {model.notes.length||''}</button>
       <button className="vx-link" onClick={()=>popup('export')}><IconFileDownload size={15}/>查看沉淀数据</button>
      </div>
     </section>}
     <footer>鑫世界新媒体　·　内部模拟案例　·　{offline?'离线单片版':'工作台档案'}<br/>以下为模拟记录，非实际业务数据。分析为复盘判断，效果仍需后续作品验证。</footer>
    </div>
   </div>
  </main>
  {windowName==='mark'&&<Modal title={'时间点笔记 · '+stamp(at)} close={close}><div className="vx-mark"><img src={frame(pointer)} alt="本段代表画面"/><div><small>{clips[pointer].tag} · 本段代表画面</small><b>{clips[pointer].name}</b><p>当前播放位置 {at.toFixed(1)} 秒</p></div></div>
   <textarea aria-label="时间点笔记" value={text} onChange={e=>edit(e.target.value)} placeholder="这句为什么要留？下次要换什么画面？" maxLength={210}/>
   <div className="vx-end"><small>{flash||'存在当前浏览器，未对外发送。'}</small><button className="vx-primary" disabled={!text.trim()} onClick={()=>{const updated={at:+at.toFixed(2),text:text.trim()};patch({notes:editing===null?[...model.notes,updated]:model.notes.map((n,i)=>i===editing?updated:n)});edit('');adjust(null);toast('笔记已记录')}}>保存笔记</button></div>
   {model.notes.map((r,i)=><div className="vx-booknote" key={i}><button className="vx-link" onClick={()=>{close();play(r.at)}}>{stamp(r.at)}</button><span>{r.text}</span><button onClick={()=>{edit(r.text);seek(r.at);adjust(i)}}>编辑</button></div>)}
  </Modal>}
  {windowName==='save'&&<Modal title="写入知识库" close={close}>
   <p>这条经验会带上原声整理、关键时间点和已核对的投流结果，供下一次选题引用。</p>
   <label>下次想试什么<select value={option.id} onChange={e=>patch({option:e.target.value})}>{exercises.map(x=><option key={x.id} value={x.id}>{x.title}</option>)}</select></label>
   <p>{option.change}</p><label>补充判断（选填）<textarea aria-label="补充判断" maxLength={520} placeholder="仅记录匿名结论，不要填入客户身份或联系方式。" value={model.memo} onChange={e=>patch({memo:e.target.value})}/></label>
   <small>同时附上最近 10 条个人时间点笔记。原始飞书档案保持不变。</small>
   {warning&&<p role="alert">{warning}</p>}<div className="vx-end"><button className="vx-outline" onClick={close}>取消</button><button className="vx-primary" disabled={busy} onClick={confirmLesson}>确认存入</button></div>
  </Modal>}
  {windowName==='export'&&<Modal title="导出一视频一档" close={close}>
   <p>按作品编号保留原始记录、复算口径、10 段台词与画面、复盘判断及下一条建议。档案仅供内部使用。</p>
   <button className="vx-export" onClick={()=>saveFile(asMarkdown(archive()),id+'-完整复盘.md')}><IconFileText/><span><b>完整复盘文档 · Markdown</b><small>含投放金额、关联稿件和个人笔记，供内部复盘。</small></span><IconDownload size={17}/></button>
   <button className="vx-export" onClick={()=>saveFile(JSON.stringify(asPacket(archive()),null,2),id+'-结构化档案.json','application/json')}><IconFileCode/><span><b>结构化数据 · JSON</b><small>按字段留档，未知值为空，原始数字与推断分开。</small></span><IconDownload size={17}/></button>
   <button className="vx-export" onClick={()=>saveFile(clips.map(s=>stamp(s.start)+'　'+s.quote).join('\n\n'),id+'-原声听写.txt','text/plain')}><IconNotes/><span><b>原声听写 · TXT</b><small>带视频定位时间，不含投放和客户信息。</small></span><IconDownload size={17}/></button>
  </Modal>}
  {windowName==='create'&&<Modal title="从这条作品继续写" close={close}>
   <p>保留参考编号 {id}，下一条发布后可以回到同一条创作关系里复盘。</p>
   <div className="vx-selects">{exercises.map(x=><button key={x.id} aria-pressed={x.id===option.id} onClick={()=>{patch({option:x.id});mode(x.id==='new')}}>{x.title}</button>)}</div>
   <div className="vx-hyp"><b>{option.hypothesis}</b><p>{option.change}</p><p>{option.keep}</p><small>要看　{option.metric} · {option.base}</small><small>{option.guard}</small></div>
   {showDraft?<><h3>{draft.title}</h3><p className="vx-copytext">{draft.body}</p><p>{draft.shot}</p><small>{draft.note}</small>
     <div className="vx-end"><button className="vx-outline" onClick={()=>saveFile(draftText,id+'-编程课新稿.md')}>下载可导入的稿件</button>{writeNext&&<button className="vx-primary" onClick={()=>writeNext(draft)}>带到拍剪工作台 <IconArrowRight size={16}/></button>}</div></>:null}
   <details open={!showDraft}><summary>给外部 Agent 的写稿参考</summary>
    <label>补充本次要求<input aria-label="补充本次要求" value={extra} maxLength={220} onChange={e=>setExtra(e.target.value)} placeholder="如：时长 60 秒，面向一线校长"/></label>
    <textarea className="vx-brieftext" aria-label="写稿参考文本" readOnly value={brief}/>
    <div className="vx-end"><button className="vx-outline" onClick={()=>saveFile(brief,id+'-写稿参考.md')}>下载参考</button><button className="vx-primary" onClick={()=>copy(brief)}><IconCopy size={16}/>{flash||'复制写稿参考'}</button></div>
    <small>参考已去掉投放金额和客户信息，未连接外部模型或发送任何资料。</small>
   </details>
   {!showDraft&&<button className="vx-link" onClick={()=>{patch({option:'new'});mode(true)}}>看一篇完整的编程课示范稿 <IconArrowRight size={15}/></button>}
  </Modal>}
  {windowName==='copy'&&<Modal title="请复制下面的内容" close={close}><textarea readOnly value={text} autoFocus onFocus={e=>e.target.select()}/></Modal>}
  {flash&&<div className="vx-toast" role="status">{flash}</div>}
 </div>
}
