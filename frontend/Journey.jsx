import React,{useState,useEffect} from 'react'
import {IconArrowRight,IconArrowsMaximize,IconChevronRight,IconShare3,IconX,IconPhotoPlus,IconMovie} from '@tabler/icons-react'
import {ConversionPanel,Verdict} from './Purpose'
import {dateShort,money,count,TabSet,byId,lib} from './main'
import {goalFor,makeURL,nextTopic} from './bridge'
import {post,api} from './session'
import {exact,combined} from './connection'
function Poster({ v, cls = '' }) {
  if (!v.src)
    return (
      <span className="no-art">
        <IconMovie size={20} />
        {v.channel || '视频号'}
      </span>
    )
  return <img className={cls} src={v.src} alt={v.title + ' 封面'} />
}

function PlayArea({v,zoom}){
  return <div className="playArea">
    <div className="clip">
          <button aria-label="查看原始封面" className="clipcover" onClick={() => zoom(v)}>
            {v.src&&<Poster v={v} cls="frost" />}
            <Poster v={v} cls="centered" />
            <span className="captionlabel">作品封面</span>
            <span className="expand">
              <IconArrowsMaximize size={17} />
            </span>
          </button>

    </div>
    <div className="clip-actions"><button className="btn" onClick={()=>location.hash='#dossier/'+v.cardId}><IconMovie size={17}/>打开完整档案</button></div>
  </div>
}
function Lesson({prior,ins,update,busy}){
  const [fact,describe]=useState(prior?.fact||ins.reason)
  const [action,write]=useState(prior?.action||ins.action)
  const save=e=>{e.preventDefault();update(fact.trim(),action.trim())}
  return <form className="kb-form" onSubmit={save}>
    <label>复盘发现<textarea required maxLength={300} aria-label="复盘发现" value={fact} onChange={e=>describe(e.target.value)}/></label>
    <label>下一条怎么做<textarea required maxLength={300} aria-label="下一条怎么做" value={action} onChange={e=>write(e.target.value)}/></label>
    <button disabled={busy||!fact.trim()||!action.trim()} className="btn dark">{busy?'保存中…':prior?'确认更新':'确认保存'}</button>
  </form>
}
export function Review({snapshot,v,goal,go,zoom,upload,report,toast,reload}){
  const [panel,view]=useState(''),[busy,wait]=useState(false),[error,warn]=useState('')
  const card=snapshot.db.cards.find(c=>c.id===v.cardId)
  const prior=snapshot.lessons?.find(r=>r.videoId===v.cardId)
  const rows=snapshot.reports.snapshots.filter(r=>exact(r)&&r.videoId===v.cardId&&r.accountId===v.account)
  const a=combined(rows)
  const [related,updateRelated]=useState(null)
  useEffect(()=>{
    if(!card.workbench.canViewFunds)return
    const controller=new AbortController()
    api('/videos/'+card.id+'/insights',{signal:controller.signal}).then(data=>{
      if(data.videoId===card.id&&!controller.signal.aborted)updateRelated(data)
    }).catch(e=>{if(!controller.signal.aborted)warn('暂未读到这条作品的销售和自然流记录。')})
    return ()=>controller.abort()
  },[card.id])
  const reportDay=related?.organic.find(r=>r.accountId===v.account&&r.stagingStatus==='confirmed')
  const sale=related?.feedback.find(r=>r.accountId===v.account)
  if(reportDay)a.organic=reportDay.organicPlays
  const demo=false,organic=goal==='natural',canDraft=snapshot.viewer.rights.includes('交稿')
  const available=card.workbench.allowedActions.includes('lesson.write')&&snapshot.lessonsEnabled
  const ins=organic?{title:a.organic==null?'还没有自然流数据':'回看自然流量',reason:a.organic==null?'先记录作品后台的自然播放，再判断这条视频的表现。':'自然播放 '+count(a.organic)+' 次。',action:'先对照同一账号的自然播放和互动，再决定是否换开头。'}:
    a.spend==null?{title:'还缺这条作品的投放数据',reason:'发布回执已收到，暂时无法判断投流效果。',action:'先核对海豚素材和发布账号。'}:
    {title:a.adds>0?'这条作品带来 '+a.adds+' 人添加':a.visitors>0?'有人点击，还没看到添加':'先核对咨询入口',
      reason:'花费 '+money(a.spend)+'，点击 '+count(a.visitors)+' 人，添加 '+count(a.adds)+' 人。',action:a.adds>0?'结合销售确认的有效咨询，复查这条视频吸引到的人是否合适。':'检查咨询入口能否打开，结尾有没有说清楚点击后能得到什么。'}
  const share=()=>[v.title,ins.title,ins.reason,ins.action].join('\n')
  const close=()=>view('')
  const selectGoal=k=>go('review',v.id,false,'',k)
  async function update(fact,action){
    if(busy)return
    wait(true);warn('')
    try{
      const saved=await post('/videos/'+card.id+'/lessons',{version:card.rowVersion,revision:prior?.revision||0,goal,fact,action})
      await reload()
      if(panel==='next')nextTopic({id:card.id},goal,false,saved.key)
      else {close();toast('已存到知识库')}
    }catch(e){warn(e.message)}finally{wait(false)}
  }
  return (
    <div className={'journey goal-review ' + goal}>
      <div className="heading j-title">
        <div className="j-row">
          <h1>一视频一档</h1>
          <select
            aria-label="选择复盘视频"
            value={v.id}
            onChange={(e) => {
              const t = byId(e.target.value)
              go('review', t.id, demo, '', goalFor(t))
            }}
          >
            {lib.map((x) => (
              <option key={x.id} value={x.id}>
                {x.channel || '视频号'} · {dateShort(x.published)} · {x.title}
              </option>
            ))}
          </select>
        </div>
        <div className="j-row j-tools">
          <button className="btn" onClick={() => report('单片复盘', share())}>
            <IconShare3 size={15} />
            复盘摘要
          </button>
        </div>
      </div>

      {error&&<p role="alert" className="warning">{error}</p>}
      <div className="reviewgrid">
        <aside className="media-pane">
          <PlayArea v={v} zoom={zoom}/>
          <div className="j-clip-title revname">
            <h2>{v.title}</h2>
            <small>{v.owner} · {v.channel} · {v.published} 发布</small>
          </div>
          {canDraft&&<button className="bound-entry" onClick={()=>location.hash=makeURL(null,{card:v.cardId})}>查看选题卡<IconChevronRight size={16}/></button>}
        </aside>
        <div className="j-main sheet">
          <div className="focusmode">
            <TabSet items={[['natural','自然流视频'],['paid','投流视频']]} active={goal} pick={selectGoal}/>
            <button className="btn primary" onClick={()=>organic?location.hash='#dossier/'+v.cardId+'/data':upload()}>{organic?'补自然流量':'从海豚取数'}</button>
          </div>
          {panel?<section className="paper mn-save"><div className="p-heading"><h3>存到知识库</h3><button className="icon" aria-label="取消编辑" onClick={close}><IconX size={17}/></button></div>
            <Lesson {...{ins,prior,update,busy}}/></section>:
            <Verdict {...{ins,prior,goal,available,canDraft}} openSave={()=>view('save')} next={()=>view('next')}/>}
          {organic?<section className="paper organic-panel"><div className="p-heading"><h3>自然流表现</h3><button className="p-link" onClick={()=>location.hash='#dossier/'+v.cardId+'/data'}>查看回报与来源</button></div><p>{a.organic==null?'暂无可核对的自然播放记录。':(reportDay?reportDay.businessDate+' · ':'已确认日报 · ')+'自然播放 '+count(a.organic)+' 次。'}</p></section>:
           <ConversionPanel v={v} ev={{ad:a,content:{},sales:sale}} salesOpen={()=>location.hash='#dossier/'+v.cardId+'/data'}/>}
        </div>
      </div>
    </div>
  )
}
