import React,{useState,useEffect,useRef} from 'react'
import {api,current as currentSession,post,dayCN} from './session'
import {simpleImport} from './lib/ads/insights.mjs'
import {checkIdentity} from './lib/studio/submission.mjs'
import {published} from './bridge'
import {total,money} from './lib/core/metrics.mjs'
import {readSheet} from './lib/ads/sheet.mjs'
import {preparedRows} from './lib/ads/imports.mjs'
import {parseHaitunText} from '../shared/parsers/haitun-visible.mjs'
import {IconRefresh,IconExternalLink,IconPlugOff,IconFilePlus} from '@tabler/icons-react'
import {assertReport,linkedCard,accountKey as accountId} from './haitun.mjs'

const cost=(sum,n)=>sum!=null&&n?Math.round(sum/n):null
const stats=r=>({spend:r.spendFen,adds:r.platformAddUsers,visitors:r.clickUsers,clicks:r.clickTimes,views:r.views,cost:cost(r.spendFen,r.platformAddUsers)})
const sum=(rows,fn)=>total(rows.map(fn)).value
export function combined(rows){
  const cash=sum(rows,r=>r.financial?.cashSpendFen)
  const beans=sum(rows,r=>r.financial?.wechatBeansFen)
  const spend=cash!=null&&beans!=null?total([cash,beans]).value:null
  const adds=sum(rows,r=>r.platformAddUsers)
  return {spend,adds,cost:cost(spend,adds),visitors:sum(rows,r=>r.clickUsers),clicks:sum(rows,r=>r.clickTimes),
    views:sum(rows,r=>r.totalPlays),paid:sum(rows,r=>r.paidPlays),organic:sum(rows,r=>r.organicPlays)}
}
export const exact=r=>r.stagingStatus==='confirmed'&&r.windowKind==='daily'&&r.attributionLevel==='exact_video'&&r.financial?.direction==='debit'
export function daily(snapshot,day,choice){
  const {snapshots,sources}=snapshot.reports
  const sameDay=snapshots.filter(r=>r.businessDate===day)
  const pending=sameDay.filter(r=>['candidate','conflict_halted'].includes(r.stagingStatus))
  const accounts=[...sources.filter(s=>s.observations.some(o=>o.day===day)).map(s=>({id:accountId(s.key),label:sources.length===1?'海豚智投':'海豚智投 · '+s.key.accountId})),{id:'ledger',label:'已确认日报'}]
  const accountKey=accounts.some(a=>a.id===choice)?choice:accounts[0].id
  const source=sources.find(s=>accountId(s.key)===accountKey)
  const observation=source?.observations.find(o=>o.day===day&&o.report.report==='视频计划')??source?.observations.find(o=>o.day===day)
  const rows=sameDay.filter(exact)
  const cards=snapshot.db.cards
  const groups=Map.groupBy(rows,r=>[r.videoId,r.platform,r.accountId].join('/'))
  const paid=observation?observation.rows.map((r,index)=>({
    title:r.title||r.planId||'素材 '+(index+1),id:r.originKey||'obs-'+index,owner:r.ownerLabel||r.accountLabel||'海豚智投',published:r.publishedAt?.slice(0,16).replace('T',' ')??'',
    src:linkedCard(snapshot,r)?.thumb,sourceKey:source.key,observation,
    channel:'视频号',daily:stats(r),observed:true,index,row:r
  })):[...groups].map(([group,records])=>{
    const id=records[0].videoId
    const c=cards.find(c=>c.id===id)
    return {id:group,cardId:id,title:c?.title??records[0].topicTitle??id,src:c?.thumb,channel:records[0].platform==='douyin'?'抖音':'视频号',
      owner:records[0].accountId,published:c?.receipts[0]?.at||day,daily:combined(records)}
  })
  const today=observation?stats(observation.summary):combined(rows)
  today.actions=paid.filter(v=>v.daily.adds>0).length
  const focus=paid.slice().sort((a,b)=>(b.daily.cost??-1)-(a.daily.cost??-1)||b.daily.spend-a.daily.spend)[0]
  const label=observation?'海豚智投 · '+observation.report.scope+' · '+new Date(observation.capturedAt).toLocaleTimeString('zh-CN',{timeZone:'Asia/Shanghai',hour:'2-digit',minute:'2-digit'}):'已确认日报'
  return {paid,today,focus,pending,label,source,observation,accounts,accountKey}
}
export function applyReports(s){
  const {today,label}=daily(s,dayCN())
  s.db.today=today.spend==null?null:{...today,label}
  s.db.days={}
  for(const source of s.reports.sources)for(const obs of source.observations)if(!s.db.days[obs.day])s.db.days[obs.day]={summary:stats(obs.summary),saved:obs.capturedAt}
  s.metrics=[];s.releaseStats={}
  for(const v of published()){
    const rows=s.reports.snapshots.filter(r=>exact(r)&&r.videoId===v.cardId&&r.accountId===v.account)
    if(!rows.length)continue
    const vals=combined(rows)
    s.releaseStats[v.id]={purpose:'paid',totals:{...v.totals,...vals}}
    s.metrics.push({id:v.id,type:'ad',vals,at:rows.map(r=>r.businessDate).sort().at(-1)})
  }
}
function localPage(){
  return location.protocol==='http:' && location.hostname==='127.0.0.1' && location.pathname==='/media/ads'
}
function browserMessage(event,nonce){
  return event.isTrusted && event.origin===location.origin && event.source===window &&
    event.data?.nonce===nonce && localPage()
}
function readBrowser(signal){
  return new Promise((resolve,reject)=>{
    if(!localPage())return reject(Error('请在桌面工作台打开投流日报。'))
    const nonce=crypto.randomUUID()
    let timer,reading=false
    const stop=()=>{
      window.removeEventListener('message',receive)
      window.removeEventListener('pagehide',cancel)
      signal.removeEventListener('abort',cancel)
      clearTimeout(timer)
    }
    const cancel=()=>{stop();reject(Error('已停止接收海豚数据。'))}
    function receive(e){
      if(!browserMessage(e,nonce)||signal.aborted)return
      if(e.data.type==='XSJ_HAITUN_READY'&&!reading){
        reading=true
        clearTimeout(timer)
        timer=setTimeout(()=>{stop();reject(Error('读取超时，请核对海豚网页，重新发起。'))},125000)
        window.postMessage({type:'XSJ_HAITUN_READ',nonce},location.origin)
      }else if(reading && e.data.type==='XSJ_HAITUN_RESULT'){
        stop()
        const {report}=e.data
        if(report?.source!=='ieh5:short-video:contacts:v1'||report.basis!=='同步时间'||report.scope!=='全部投放号'||
          report.report!=='视频计划'||!Array.isArray(report.rows)||!report.rows.length||report.rows.length!==report.totalRows)
          return reject(Error('助手返回的报表不完整，请核对后重试。'))
        resolve(report)
      }else if(reading && e.data.type==='XSJ_HAITUN_ERROR'){
        stop()
        reject(Error(typeof e.data.message==='string'?e.data.message.slice(0,120):'读取失败，请检查海豚的计划列表。'))
      }
    }
    if(signal.aborted)return cancel()
    signal.addEventListener('abort',cancel,{once:true})
    window.addEventListener('pagehide',cancel,{once:true})
    window.addEventListener('message',receive)
    timer=setTimeout(()=>{stop();reject(Error('当前浏览器没有连接海豚，请在桌面工作台同步。'))},1800)
    window.postMessage({type:'XSJ_HAITUN_PROBE',nonce},location.origin)
  })
}
const base='/imports/haitun/'
function harness(){
  const bridge=window.harnessHaitun
  return bridge && ['open','sync','disconnect'].every(k=>typeof bridge[k]==='function') ? bridge : null
}
function plainMessage(message,fallback){
  if(typeof message!=='string'||!message.trim()||/(?:https?:|cookie|token|session|password|\b[A-Za-z0-9_-]{24,}\b)/i.test(message))return fallback
  return message.slice(0,160)
}
async function saveObservation(snapshot,source,report,day,signal){
  if(!source?.enabled||!snapshot.me.canViewFunds)throw Error('当前账号没有海豚同步权限。')
  if(report.day!==day)throw Error('海豚日期与日报日期不同，本次未保存。')
  await checkIdentity({api,me:snapshot.me,current:()=>!signal?.aborted},signal)
  const body=Object.fromEntries(['source','basis','scope','day','capturedAt','accountId','report','summary','headers','rows','totalRows','plansTSV','planCount']
    .filter(key=>Object.hasOwn(report,key)).map(key=>[key,report[key]]))
  if(/(?:cookie|authorization|bearer\s|session[_-]?id|access[_-]?token|token[=:]|password|提取码|密码|口令|手机号|微信号|(?:https?|ftp|file|data|javascript):|\/\/|www\.)/i.test(JSON.stringify(body).normalize('NFKC')))
    throw Error('报表中含有链接或登录信息，已停止同步。')
  const saved=await api(base+'observations',{method:'POST',body:{...source.key,report:body},signal})
  if(saved.day!==day||!saved.observationId)throw Error('未收到对应日期的保存回执，请刷新核对。')
  return saved
}

export function HaitunSync({snapshot,day,select,pickDay,account,upload,reload,toast,changed}){
  const bridge=useRef(harness()).current
  const [connected,ready]=useState(false)
  const [picked,choose]=useState('')
  const [confirmDisconnect,askDisconnect]=useState(false)
  const [busy,setBusy]=useState(''),[error,warn]=useState('')
  const job=useRef(null),latest=useRef()
  const sources=snapshot.reports.sources.filter(s=>s.enabled)
  const target=sources.length===1?sources[0]:sources.find(s=>accountId(s.key)===picked)
  latest.current={day,account,scope:target&&accountId(target.key)}
  useEffect(()=>{
    const stop=()=>job.current?.abort()
    window.addEventListener('pagehide',stop)
    let timer,listen
    if(!bridge&&localPage()){
      const nonce=crypto.randomUUID()
      listen=e=>{if(browserMessage(e,nonce)&&e.data.type==='XSJ_HAITUN_READY')ready(true)}
      window.addEventListener('message',listen)
      const probe=()=>window.postMessage({type:'XSJ_HAITUN_PROBE',nonce},location.origin)
      probe();timer=setTimeout(probe,850)
    }
    return ()=>{stop();clearTimeout(timer);if(listen)window.removeEventListener('message',listen);window.removeEventListener('pagehide',stop)}
  },[bridge])
  async function run(action){
    if(job.current)return
    askDisconnect(false)
    const operation=new AbortController(),{signal}=operation
    const initial=latest.current
    job.current=operation;setBusy(action);warn('')
    let saved
    try{
      if(action==='sync'&&!target)throw Error(sources.length?'请先选择本次同步的授权账号。':'没有可用的视频号授权，请联系负责人。')
      await checkIdentity({api,me:snapshot.me,current:()=>!signal.aborted},signal)
      const result=bridge ? await (action==='sync'?bridge.sync({day}):bridge[action]()) : {ok:true,report:await readBrowser(signal)}
      if(signal.aborted)return
      if(!result?.ok)throw Error(plainMessage(result?.message,result?.code==='LOGIN_REQUIRED'?
        '请先在海豚登录，完成后再点同步海豚。':'暂时无法连接海豚，请打开海豚检查登录状态。'))
      if(action!=='sync'){toast(action==='disconnect'?'已断开海豚连接。':'已打开海豚。');return}
      if(Object.keys(initial).some(k=>initial[k]!==latest.current[k]))throw Error('日期或账号已经切换，本次未保存。')
      const report=assertReport(result.report,day)
      saved=await saveObservation(snapshot,target,report,day,signal)
      if(signal.aborted)return
      await reload()
      if(signal.aborted)return
      const fresh=currentSession()
      const source=fresh?.reports?.sources?.find(s=>accountId(s.key)===initial.scope)
      if(!source?.observations?.some(o=>o.observationId===saved.observationId&&o.day===day))
        throw Error('未能回读本次保存记录。')
      pickDay(day);select(initial.scope);changed?.()
      toast(saved.duplicate?'这份报表已经同步。':'已同步 '+report.totalRows+' 条视频 · '+day)
    }catch(e){
      if(!signal.aborted)warn(saved?'报表已保存，页面未刷新，请刷新后核对。':plainMessage(e.message,'同步未完成，请检查海豚报表后重试。'))
    }finally{if(job.current===operation){job.current=null;if(!signal.aborted)setBusy('')}}
  }
  return <div className="ht-sync">
    <div className="ops-actions">
      {sources.length>1&&<select aria-label="本次同步账号" value={picked} disabled={!!busy} onChange={e=>choose(e.target.value)}>
        <option value="">选择同步账号</option>{sources.map(s=><option key={accountId(s.key)} value={accountId(s.key)}>{s.key.accountId} · {s.key.businessLine}</option>)}
      </select>}
      {bridge&&<><button className="btn" onClick={()=>run('open')} disabled={!!busy}><IconExternalLink size={16}/>打开海豚</button>
        <button className="btn disconnect" disabled={!!busy} onClick={()=>askDisconnect(true)} title="断开海豚" aria-label="断开海豚"><IconPlugOff size={16}/>断开</button></>}
      {bridge||connected?<><button className="btn primary" disabled={!!busy} onClick={()=>run('sync')}>
        <IconRefresh size={17}/>{busy==='sync'?'正在同步…':'同步海豚'}</button>
        {!sources.some(s=>s.sourceOnly)&&<button className="link" disabled={!!busy} onClick={()=>upload()}>手动录入</button>}</>:
        <button className="btn" onClick={()=>upload()}><IconFilePlus size={16}/>从海豚取数</button>}
    </div>
    {confirmDisconnect&&<div className="ht-confirm" role="group" aria-label="确认断开海豚">
       <span>下次需要重新登录，已同步的档案会保留。</span>
       <button className="link" onClick={()=>askDisconnect(false)}>取消</button>
       <button className="btn" onClick={()=>run('disconnect')}>确认断开</button>
    </div>}
    {error&&<p role="alert" className="fetch-error">{error}</p>}
  </div>
}
function ManualDaily({snapshot,run,pickDay,select,warn,busy,day}){
  const mount=useRef(null),handlers=useRef(null)
  handlers.current={run,pickDay,select,warn}
  const videos=snapshot.db.cards.map(c=>c.workbench)
  const identity=JSON.stringify([snapshot.me,snapshot.scopes,videos.map(v=>
    [v.videoId,v.version,v.allowedActions,v.publishTasks?.map(t=>[t.taskId,t.status,t.version])])])
  useEffect(()=>{
    const controller=new AbortController(),{signal}=controller,node=mount.current
    const ctx={videos,scopes:snapshot.scopes,me:snapshot.me,signal,current:()=>!signal.aborted,
      cleanup:fn=>signal.addEventListener('abort',fn,{once:true}),
      report:e=>{if(!signal.aborted)handlers.current.warn(e.message)},
      api:(path,options={})=>api(path,{...options,signal}),
      write:(path,body)=>api(path,{method:'POST',body,signal}),
      run:task=>handlers.current.run(async()=>{
        await checkIdentity(ctx)
        const date=node.querySelector('[name=businessDate]').value
        const message=await task()
        if(!signal.aborted){
          handlers.current.pickDay(date)
          handlers.current.select('ledger')
          return message
        }
      })}
    const form=simpleImport(ctx)
    if(form){
      form.querySelector('[name=businessDate]').value=day
      form.querySelector('form').classList.add('live-form')
      node.replaceChildren(form)
    }
    return ()=>{controller.abort();node.replaceChildren()}
  },[identity,day])
  return <div ref={mount} inert={busy} className="manual-daily"/>
}
function SourceFacts({item:r}) {
  const f=r.financial
  const amount=(value,key)=> <span data-field={key}>{money(value)}</span>
  return <details><summary>查看来源明细</summary>
    <p>现金消耗 {amount(f?.cashSpendFen,'cashSpendFen')}　微信豆金额 {amount(f?.wechatBeansFen,'wechatBeansFen')}　豆数量 {f?.wechatBeansQty??'—'}</p>
    <p>总播放 {r.totalPlays??'—'}　组件点击 {r.clickUsers??'—'} 人 / {r.clickTimes??'—'} 次　平台添加 {r.platformAddUsers??'—'} 人 / {r.platformAddTimes??'—'} 次</p>
    <p>{r.intake?.mode==='historical'?'历史补录':r.intake?.publishTaskId?'已核对发布回执':'请核实来源和发布回执'}　{r.windowKind==='daily'?'日报':'累计'}</p>
  </details>
}
export function FetchPanel({Modal,close,day,snapshot,account,select,pickDay,mode,item,reload,toast}){
  const {sources}=snapshot.reports
  const current=daily(snapshot,day,account)
  const {pending}=current
  const observation=item?.observation??current.observation
  const source=item?.sourceKey?sources.find(s=>accountId(s.key)===accountId(item.sourceKey)):current.source
  const [selected,pick]=useState(source||(sources.length===1?sources[0]:null)),[raw,set]=useState(''),[error,warn]=useState(''),[busy,wait]=useState(false)
  const [proof,evidence]=useState(''),[plan,planId]=useState(''),[preview,show]=useState(null),[choice,choose]=useState('')
  const [connected,ready]=useState(false)
  const activeRead=useRef(null)
  useEffect(()=>{
    if(harness()||!localPage())return
    const nonce=crypto.randomUUID()
    const receive=e=>{if(browserMessage(e,nonce)&&e.data.type==='XSJ_HAITUN_READY')ready(true)}
    window.addEventListener('message',receive)
    const probe=()=>window.postMessage({type:'XSJ_HAITUN_PROBE',nonce},location.origin)
    probe()
    const timer=setTimeout(probe,850)
    return ()=>{clearTimeout(timer);window.removeEventListener('message',receive);activeRead.current?.abort()}
  },[])
  async function requestBrowser(){
    const controller=new AbortController()
    activeRead.current=controller
    try {
      const report=await readBrowser(controller.signal)
      if(controller.signal.aborted)return
      ready(true)
      return await save(report)
    } finally {activeRead.current=null}
  }
  const run=async job=>{
    if(busy)return
    wait(true);warn('')
    try{
      const result=await job()
      if(!result)return
      await reload()
      close()
      if(result.ledgerDay) {
        // A source archive lives on a different route. Keep the selected day
        // when returning to the ledger so the pending action is visible.
        location.hash='#ads/'+result.ledgerDay+'/ledger'
      } else toast(result)
    }catch(e){warn(e.code?.startsWith('HAITUN_')?'请核对日期、权限、各项合计和单片来源。'+e.code:e.message)}
    finally{wait(false)}
  }
  async function save(report){
    if(!selected?.enabled)throw Error('请联系负责人开通视频号取数权限。')
    if(report.day!==day)throw Error('海豚日期和日报日期不同，请核对所选日期。')
    const saved=await saveObservation(snapshot,selected,report,day,activeRead.current?.signal)
    pickDay(saved.day);select(accountId(selected.key))
    return saved.duplicate?'这份报表已同步，无需重复导入。':report.totalRows==null?'已更新海豚汇总。':'已更新海豚报表 · '+report.totalRows+' 条视频'
  }
  const inspect=mode==='inspect'
  const makePreview=async()=>{
    const {report}=await post(base+'associate',{...source.key,observationId:observation.observationId,index:item.index,planId:plan.trim(),sourceRef:proof.trim(),singleCreative:true})
    const data=await post(base+'preview',{...source.key,report})
    const row=data.rows[item.index]
    if(!['manual','matched'].includes(row.status))throw Error(row.status==='duplicate'?'这条数据已处理，无需重复添加。':row.status==='conflict'?'同一计划已有不同记录，请先核对原始来源。':'还缺少单一素材的完整来源或对应回执，本次只保存平台汇总。')
    show({...data,report,row})
    choose(row.videoId||'')
  }
  async function confirm(direct=false){
    const {previewId,fingerprint,report,row}=preview
    const autoConfirm = direct && row?.status==='matched'
    const res = await post(base+'confirm',{...source.key,report,previewId,fingerprint,selections:[{index:item.index,videoId:choice}],...(autoConfirm&&{autoConfirm:true})})
    if (res.autoConfirmed>0) return '已核对并直接入账'
    return {ledgerDay:observation.day}
  }
  return <Modal title={mode==='check'?'核对当天投放':inspect?'视频投放明细':'补充投流数据'} close={close}>
    <div className="live-form" aria-busy={busy}>
    {mode==='check'?pending.map(r=><article key={r.snapshotId} data-video-id={r.videoId}>
      <h3>{snapshot.db.cards.find(x=>x.id===r.videoId)?.title||r.topicTitle||'待核实作品'}</h3>
      <p>{(snapshot.db.accounts.find(a=>a.id===r.accountId)?.name||r.accountId)} · 计划 {r.planId} · {r.businessDate}</p>
      <p>现金 <span data-field="cashSpendFen-yuan">{money(r.financial?.cashSpendFen)}</span>　微信豆 {money(r.financial?.wechatBeansFen)}　添加 {r.platformAddUsers??'—'} 人</p>
      <SourceFacts item={r}/>
      {r.stagingStatus==='conflict_halted'?<p>重复或不一致，请核对来源。</p>:<div className="ops-actions">
       {['confirm','reject'].map(a=>r.allowedActions?.includes('funds.'+a)&&<button className="btn" key={a} disabled={busy} onClick={()=>run(async()=>{
          await post('/imports/ad-candidates/'+r.snapshotId+'/'+a,{})
          return a==='confirm'?'已确认入账':'已拒绝'
        })}>{a==='confirm'?'确认入账':'拒绝'}</button>)}
      </div>}
    </article>):inspect&&(!source||source.sourceOnly||item.row.linkStatus==='mixed'||item.row.linkStatus==='ambiguous'||item.row.planIds?.length>1)?
      <p className="fetch-note">这条数据仅供查看，不能直接归入单片账。</p>:inspect?<><h3>{item.title}</h3><p>{item.owner} · {item.published}</p>
      <p>消耗 {money(item.daily.spend)}　浏览 {item.daily.views}　点击 {item.daily.visitors} 人 / {item.daily.clicks} 次　添加 {item.daily.adds} 人</p>
      <p className="fetch-note">这里只统计海豚展示的结果。确认计划只投放了这条视频，才能关联到单片档案。混投请保留汇总。</p>
      {!preview&&item.row.planId&&item.row.accountId?<button className="btn" disabled={busy} onClick={()=>run(async()=>{
        const report=observation.report
        const data=await post(base+'preview',{...source.key,report})
        const row=data.rows[item.index]
        if(!['manual','matched'].includes(row.status))throw Error(row.status==='duplicate'?'已核对过这条数据。':'没有可直接关联的单片记录，请保留汇总。')
        show({...data,report,row});choose(row.videoId||'')
      })}>核对发布记录</button>:!preview?<details><summary>核对计划与作品</summary><div className="live-form">
        <label>海豚计划 ID<input value={plan} onChange={e=>planId(e.target.value)}/></label>
        <label>单片投放凭证编号<input value={proof} onChange={e=>evidence(e.target.value)}/></label>
        <button className="btn" disabled={!plan||!proof||busy} onClick={()=>run(makePreview)}>确认单片投放，查找发布记录</button>
      </div></details>:<>
        <select aria-label="选择发布记录" disabled={preview.row.status!=='manual'} value={choice} onChange={e=>choose(e.target.value)}>
          <option value="">请选择对应的已发布作品</option>
          {preview.options.map(v=><option key={v.videoId} value={v.videoId}>{v.topicTitle} · {v.platformPostId}</option>)}
        </select>
        {!preview.options.length&&<p>此账号还没有符合日期的发布回执。</p>}
        <div className="ops-actions">
          {preview.row.status==='matched'&&<button className="btn primary" disabled={!choice||busy} onClick={()=>run(()=>confirm(true))}>确认并直接入账</button>}
          <button className={preview.row.status==='matched'?'btn':'btn primary'} disabled={!choice||busy} onClick={()=>run(()=>confirm(false))}>提交核对</button>
        </div></>}
    </>:<>
      <p>{day} · 按海豚「同步时间」口径 · 全部投放号</p>
      {sources.length>1&&<select disabled={busy} aria-label="授权账户" value={selected?accountId(selected.key):""} onChange={e=>pick(sources.find(v=>accountId(v.key)===e.target.value))}><option value="">请选择授权账号</option>{sources.map(v=><option key={accountId(v.key)} value={accountId(v.key)}>{v.key.accountId}</option>)}</select>}
      {harness()?<p className="fetch-note">可关闭此窗口，直接点「同步海豚」读取当日报表。</p>:
        <div className="ops-actions"><a href="https://www.ieh5.com/home/short-video/launch-data/launch-data" target="_blank" rel="noopener noreferrer" className="btn">打开海豚智投 ↗</a>
        {connected&&<button className="btn primary" disabled={busy||!selected?.enabled} onClick={()=>run(requestBrowser)}>{busy?'正在核对…':'读取已登录的海豚页面'}</button>}</div>}
      {!harness()&&!connected&&<p className="fetch-note">使用桌面工作台可直接同步海豚。网页端可在下方手动录入。</p>}
      <details><summary>粘贴海豚报表</summary><div className="live-form">
        <p>请先核对海豚的日期、同步时间和投放号范围。只看总数时，粘贴计划列表的加企微汇总即可。带明细时，在总表后保留「共 N 条」，再逐条粘贴视频名称、发布时间、作者和展开后的加企微指标。</p>
        <label>加企微汇总和视频计划<textarea placeholder="从累计消耗金额开始，保留现金、微信豆、浏览、点击、添加和成本。" value={raw} onChange={e=>set(e.target.value)}/></label>
        <button className="btn" disabled={busy||!raw.trim()} onClick={()=>run(()=>save(raw.trim().startsWith('{')?JSON.parse(raw):parseHaitunText(raw,{day,basis:'同步时间',scope:'全部投放号'})))}>核对并更新日报</button>
      </div></details>
      <ManualDaily {...{snapshot,run,pickDay,select,warn,busy,day}}/>
      <details><summary>导入表格</summary><div className="live-form">
        <p>仅限已发布作品，按平台、账号、片号、日期核对。导入后单独确认入账。</p>
        <input type="file" accept=".xlsx,.csv,.tsv" aria-label="导入表格" disabled={busy} onChange={e=>{const file=e.target.files[0];if(file)run(async()=>{
         const {text,kind,hash}=await readSheet(file)
         const rows=preparedRows(text,kind,snapshot.db.cards.map(c=>c.workbench),'published')
         await post('/imports/ad-candidates',{sourceKind:kind,rows,intake:{mode:'published',fileSha256:hash}})
         pickDay(rows[0].businessDate)
         return '已导入 '+rows.length+' 条，待确认'
        })}}/>
      </div></details>
    </>}
    {error&&<p role="alert" className="fetch-error">{error}</p>}
    </div></Modal>
}
