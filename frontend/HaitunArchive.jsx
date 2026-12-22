import React,{useEffect,useState} from 'react'
import {IconArrowLeft,IconArrowRight,IconChevronRight,IconMovie,IconSearch} from '@tabler/icons-react'
import {api} from './session'
import {checkIdentity} from './lib/studio/submission.mjs'
import {routeFor,sourceRoute,historyPath,linkedCard,accountKey,statusNames,statusOf,sourceRows} from './haitun.mjs'

const num=value=>value==null?'—':Number(value).toLocaleString('zh-CN')
const money=fen=>fen==null?'—':'¥'+(fen/100).toFixed(2)
const stamp=value=>value?new Date(value).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false}):'—'
const title=r=>r.title||r.ownerLabel||r.accountLabel||'未命名视频'
const price=r=>r.platformAddUsers>0 ? money(r.costFen??(r.spendFen==null?null:Math.round(r.spendFen/r.platformAddUsers))) : '—'
const explain={
  mixed:'这条素材来自混投计划，仅保留平台展示的结果，不能把费用分给某一部作品。',
  missing_id:'海豚没有提供可核对的作品标识，本次只保留这条来源记录。',
  ambiguous:'这条记录对应多个可能的作品，暂不归入任何一部作品。',
  unmatched:'尚未找到与这条视频对应的发布回执，数据保留在这里。'
}
function State({row}){
  return <span className={'ht-status '+statusOf(row)}>{statusNames[statusOf(row)]}</span>
}

export function ReportRows({snapshot,items,from='video'}){
  return <div className="ht-source-list">{items.map(({source,observation,row})=>{
    const key=routeFor(source.key,row.originKey,observation.day,from)
    const card=linkedCard(snapshot,row)
    return <a key={key} href={key} className="ht-source-row" data-haitun-row="">
      {card?.thumb?<img src={card.thumb} alt=""/>:<i><IconMovie size={20}/></i>}
      <div><strong>{title(row)}</strong><small>{observation.day} · {row.ownerLabel||row.accountLabel||source.key.accountId}</small></div>
      <State row={row}/>
      <div><small>消耗</small><b>{money(row.spendFen)}</b></div>
      <div><small>平台添加</small><b>{num(row.platformAddUsers)} 人</b></div>
      <IconChevronRight size={17}/>
    </a>
  })}</div>
}

export function VideoSources({snapshot,day,pickDay}){
  const [query,set]=useState(''),[status,filter]=useState('all')
  const all=sourceRows(snapshot)
  if(!all.length)return null
  const dates=[...new Set([day,...all.map(e=>e.observation.day)])].sort().reverse()
  const visible=all.filter(e=>e.observation.day===day)
  const result=visible.filter(({row:r})=>(status==='all'||(status==='linked')===(statusOf(r)==='linked'))&&
    [r.title,r.ownerLabel,r.accountLabel,r.platformPostId,r.haitunVideoId,...(r.planIds||[])].filter(Boolean)
      .join(' ').toLowerCase().includes(query.trim().toLowerCase()))
  return <section className="ht-sources">
    <div className="heading shelf"><h2>海豚视频 · {visible.length} 条</h2>
      <div className="filters">
        <label className="search"><IconSearch size={15}/><input aria-label="搜索海豚视频" placeholder="视频、作者或计划 ID" value={query} type="search" onChange={e=>set(e.target.value)}/></label>
        <select aria-label="海豚视频日期" value={day} onChange={e=>pickDay(e.target.value)}>{dates.map(d=><option key={d}>{d}</option>)}</select>
        <select aria-label="海豚匹配状态" value={status} onChange={e=>filter(e.target.value)}>
          <option value="all">全部来源</option><option value="linked">已匹配</option><option value="other">未归入作品</option>
        </select>
      </div>
    </div>
    {result.length?<ReportRows items={result} snapshot={snapshot}/>:<p className="fetch-note">当前条件没有海豚视频，可调整日期或筛选。</p>}
  </section>
}

export function LinkedSources({snapshot,card}){
  if(!card.workbench?.canViewFunds)return null
  const items=sourceRows(snapshot).filter(({row})=>linkedCard(snapshot,row)?.id===card.id)
  if(!items.length)return null
  return <section className="vx-box ht-linked">
    <h3>海豚同步记录</h3>
    <p>按报表日期展示，未与已确认的单片账重复相加。</p>
    <ReportRows snapshot={snapshot} items={items}/>
  </section>
}

function Data({values}){
  return <dl className="ht-figures">{values.map(([name,value])=><div key={name}><dt>{name}</dt><dd>{value??'—'}</dd></div>)}</dl>
}

export function HaitunArchive({snapshot,hash,openCheck}){
  const address=sourceRoute(hash,snapshot)
  const [data,read]=useState(null),[error,warn]=useState('')
  const {source,originKey,day,from}=address||{}
  const key=source?.key
  useEffect(()=>{
    if(!key)return
    const controller=new AbortController(),{signal}=controller
    const ctx={api,me:snapshot.me,current:()=>!signal.aborted}
    ;(async()=>{
      await checkIdentity(ctx,signal)
      const response=await api(historyPath(key)+'/'+originKey,{signal})
      if(response.originKey!==originKey || !response.video || response.day!==day)throw Error('来源已变化，请返回日报重新选择。')
      if(!signal.aborted)read(response)
    })().catch(e=>{if(!signal.aborted)warn(e.message)})
    return ()=>controller.abort()
  },[hash,snapshot.me,originKey,day])
  const back=key?'#'+from+'/'+day+'/'+accountKey(key):'#ads'
  if(!data||!address)return <section className="live-empty">
    <p>{!address?'当前账号没有这个来源的访问权限。':error||'正在读取海豚视频…'}</p>
    <a className="link" href={back}>返回{from==='video'?'视频数据':'投流日报'}</a></section>
  const r={...data.video,linkedVideoId:data.linkedVideoId,linkStatus:data.linkStatus}
  const status=statusOf(r),card=linkedCard(snapshot,r)
  const plans=data.planIds?.length?data.planIds:r.planId?[r.planId]:[]
  const observation=source.observations.find(o=>o.observationId===data.observationId)
  const index=observation?.rows.findIndex(item=>item.originKey===originKey)??-1
  const history=data.history||[]
  return <article className="ht-archive">
    <a className="link" href={back}><IconArrowLeft size={16}/> 返回{from==='video'?'视频数据':'投流日报'}</a>
    <div className="ht-title">
      {card?.thumb?<img src={card.thumb} alt=""/>:<i><IconMovie size={26}/></i>}
      <div><small>海豚智投 · 视频来源档案</small><h1>{title(r)}</h1><p>{r.ownerLabel||r.accountLabel||key.accountId}{r.publishedAt?' · '+r.publishedAt.replace('T',' ').slice(0,16)+' 发布':''}</p></div>
      <State row={r}/>
    </div>
    <section className="ht-block">
      <h2>{data.day} · 投放结果</h2><p>{data.basis} · {data.scope} · 读取于 {stamp(data.capturedAt)}</p>
      <Data values={[[ '当日消耗',money(r.spendFen)],['浏览次数',num(r.views)],['点击人数',num(r.clickUsers)],['平台添加人数',num(r.platformAddUsers)],['平均添加成本',price(r)]]}/>
      <div className="ht-actions">
        <span>{card?'已匹配《'+card.title+'》。平台记录单独展示，不会自动确认入账。':explain[status]||'当前没有可访问的作品。'}</span>
        {card&&<a className="link" href={'#dossier/'+card.id+'/data'}>查看作品档案与重投记录 <IconArrowRight size={16}/></a>}
        {index>=0&&!source.sourceOnly&&plans.length<=1&&status!=='mixed'&&status!=='ambiguous'&&<button className="link" onClick={()=>openCheck({row:r,title:title(r),owner:r.ownerLabel||r.accountLabel,published:r.publishedAt,
          index,observation,sourceKey:key,daily:{spend:r.spendFen,views:r.views,visitors:r.clickUsers,clicks:r.clickTimes,adds:r.platformAddUsers}})}>核对投放来源</button>}
      </div>
    </section>
    <section className="ht-block">
     <h2>消耗与互动</h2>
     <Data values={[[ '现金',money(r.cashSpendFen)],['微信豆金额',money(r.wechatBeansFen)],['微信豆数量',num(r.wechatBeansQty)],
      ['点击次数',num(r.clickTimes)],['添加次数',num(r.platformAddTimes)],['点赞',num(r.likes)],['评论',num(r.comments)],['转发',num(r.shares)],['关注',num(r.follows)]]}/>
    </section>
    <section className="ht-block"><h2>来源与计划</h2>
      {(r.payerAccountId||r.accountLabel||r.accountId||r.haitunVideoId||r.platformPostId||r.creativeId)&&<Data values={[[ '投放账号',r.payerAccountId],['被投账号',r.accountLabel||r.accountId],['海豚视频 ID',r.haitunVideoId],['平台作品 ID',r.platformPostId],['素材 ID',r.creativeId]]}/>}
      <p>关联计划{plans.length?'（'+plans.length+'） · '+plans.join('、'):' · 未提供'}</p>
      {plans.length>1&&<p>这里是多个计划的合计。要看每次重投花了多少，请到海豚「素材数据」查看每条计划。并行投放和重投需要分开核对。</p>}
    </section>
    <section className="ht-block"><h2>同一视频的历史记录</h2>
      {history.length>1?<ReportRows snapshot={snapshot} items={history.map(h=>({source,observation:h,row:{...h.video,originKey:h.originKey}}))} from={from}/>:
        <p>{status==='missing_id'?'缺少可靠标识，仅显示本次报表。':'目前仅有本次记录。'}</p>}
    </section>
  </article>
}
