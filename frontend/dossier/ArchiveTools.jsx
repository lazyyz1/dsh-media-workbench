import React,{useEffect,useRef,useState} from 'react'
import {api,dayCN} from '../session'
import {money,metrics} from '../lib/core/metrics.mjs'
import {shift} from '../lib/core/calendar.mjs'

const can=(v,key)=>v?.allowedActions?.includes(key)
const platform=t=>(({douyin:'抖音',wechat_channels:'视频号'})[t.platform]||t.platform)+' · '+t.accountId
const identity=m=>JSON.stringify([m.tenantId,m.personId,m.employmentEpoch,m.grantVersion,m.authzVersion])
const statuses={idle:'未同步',pending:'排队中',running:'写入中',retry:'等待重试',succeeded:'已同步',synced:'已同步',VERIFIED:'已同步',
  approval_required:'等待审批',partial:'部分成功',MANUAL_REVIEW:'待人工核对',CREATE_UNKNOWN:'建档结果待核对',
  cancelled:'已取消',FAILED:'同步失败',failed:'同步失败',dead_letter:'同步失败，请核对'}
const status=s=>statuses[s]??'同步中'
const hint=(msg)=><p role="status">{msg}</p>
const submit=fn=>e=>{e.preventDefault();fn(new FormData(e.currentTarget))}
const fail=message=>{throw Error(message)}
const cents=text=>{
  if(!/^\d{1,10}(?:\.\d{1,2})?$/.test(text))fail('请用元填写费用，最多保留两位小数。')
  const [a,b='']=text.split('.')
  return Number(a+b.padEnd(2,'0'))
}
const button=(text,click,disabled=false,primary=false)=><button type="button" className={primary?'vx-primary':'vx-outline'}
  onClick={click} disabled={disabled}>{text}</button>
const value=(n)=>n??'—'
const source=<label>备注来源（选填，留空自动生成）<input name="sourceRef" maxLength={80} placeholder="留空自动生成，勿填客户信息"/></label>
const dateField=()=><label>数据日期<input name="businessDate" type="date" required max={dayCN()} defaultValue={dayCN()}/></label>

function missingReports(c){
  return c && (c.included<c.reports || c.includedSales<c.sales || c.includedOrganic<c.organic)
}
function archiveStatus(sync={}){
  // Keep errors, required approvals and running jobs visible, even if an older document exists.
  if(['succeeded','synced','VERIFIED'].includes(sync.status)&&missingReports(sync.coverage))return '有数据待补充'
  return status(sync.status||'idle')
}
function Coverage({sync={}}){
  const c=sync.coverage
  const incomplete=missingReports(c)
  return <>
    <div className="vx-meta"><b>{archiveStatus(sync)}</b>
      {sync.binding&&<span>已同步至飞书（第 {sync.binding.revision} 次更新）</span>}</div>
    {c&&<p>已纳入投流日报 {c.included} / {c.reports} 份，销售反馈 {c.includedSales} / {c.sales} 条，自然流 {c.includedOrganic??0} / {c.organic??0} 份。</p>}
    {incomplete&&<p>有新增数据未写入飞书，点击下方按钮即可一键更新。</p>}
    {sync.conflicts?.map((x,i)=><p key={i}>冲突位置 {x.anchorId} · {x.reason}</p>)}
    {!!sync.jobs?.length&&<details><summary>查看同步记录</summary>{sync.jobs.map(j=><p key={j.jobId}>
      第 {j.videoVersion} 版 · {status(j.status)} · {new Date(j.createdAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'})}</p>)}</details>}
  </>
}

function ArchiveForm({v,data,run,refresh,busy}){
  const {budget,approved,active,reusable,stale,needsReview,month,selection}=data
  const path='/videos/'+v.videoId
  const groups=[
    ['snapshotIds','投流日报',v.performance.filter(r=>data.reports.includes(r.snapshotId)&&(!r.direction||r.direction==='debit'))
      .map(r=>[r.snapshotId,r.businessDate+' · '+platform(r)+' · '+r.planId+' · 现金 '+money(r.cashSpendFen)])],
    ['organicReportIds','自然流日报',data.natural.map(r=>[r.reportId,r.businessDate+' · '+platform(r)+' · 自然播放 '+r.organicPlays])],
    ['salesSummaryIds','销售反馈',data.sales.map(r=>[r.summaryId,r.businessDate+' · '+r.trackingCode+' · 净客资 '+value(r.netNewLeads)])]
  ]
  const [selected,select]=useState(selection)
  const jobs=[['video_story_analysis','成片分析'],['policy_risk_review','文案风险检查']]
  if(!v.latestCut.transcript)jobs.push(['doubao_asr','音频转写'])
  const available=budget?budget.budgetFen-budget.reservedFen-budget.settledFen:null
  const hold=['MANUAL_REVIEW','CREATE_UNKNOWN'].includes(v.sync.status)
  const working=['pending','running','retry'].includes(v.sync.status)
  const taskTitle=reusable?'批准补充数据':'确认本次审批'
  const approve=submit(values=>run(async post=>{
    const tasks=reusable?[]:jobs.map(([task])=>({task,estimatedFen:cents(values.get(task+'Estimate')),approvedLimitFen:cents(values.get(task+'Limit'))}))
    const scope=Object.fromEntries(groups.map(([key,,rows])=>[key,rows.map(([id])=>id).filter(id=>selected[key].includes(id))]))
    if(Object.values(scope).some(ids=>ids.length>100))fail('每一类最多勾选 100 条记录。')
    if(tasks.some(t=>t.approvedLimitFen<t.estimatedFen))fail('费用上限不能低于预计费用。')
    const cap=tasks.reduce((sum,t)=>sum+t.approvedLimitFen,0)
    if(!reusable && cap>available)fail('可用预算不足，请先核对月预算。')
    const summary=groups.map(([k,label,rows])=>label+' '+scope[k].length+' / '+rows.length).join('，')
    if(!confirm('确认批准《'+v.topicTitle+'》精剪 v'+v.latestCut.cutNo+'？\n'+summary+'\n'+
      (reusable?'复用已结算分析，无新增模型费。':'发起同步后，模型费用上限合计 '+money(cap)+'。')))return
    await post(path+'/cuts/'+v.latestCut.cutVersionId+'/archive-approvals',
      {videoVersion:v.version,cutVersion:v.latestCut.version,budgetMonth:month,tasks,...scope})
    return '本次范围已批准。请核对后发起同步。'
  }))
  const cancel=()=>run(async post=>{
    if(!confirm('撤回尚未执行的审批？已经结算的分析和历史档案仍会保留。'))return
    await post(path+'/archive-cancel',{version:v.version,workerJobId:data.cancelId})
    return '审批已撤回。'
  })
  const sync=()=>run(async post=>{
    const reply=await post(path+'/dossier/sync',{version:v.version})
    return reply.status==='approval_required'?'请先批准本版复盘。':'已受理，正在核对写入结果。'
  })
  const oneClick=()=>run(async post=>{
    const reply=await post(path+'/review-runs',{version:v.version})
    return reply.runsCampaignReview
      ?'已启动 AI 四维联合复盘并同步飞书，页面会自动更新进度。'
      :'已启动同步飞书，页面会自动更新进度。'
  })
  useEffect(()=>{
    if(!working || busy)return
    const timer=setTimeout(()=>refresh(),2500)
    return ()=>clearTimeout(timer)
  },[working,busy])
  return <>
    <Coverage sync={v.sync}/>
    <div className="vx-tools">
      {!hold&&!working&&active&&!stale&&!needsReview&&(budget||reusable)&&
        button('一键 AI 复盘并更新飞书档案',oneClick,busy,true)}
      {button('刷新状态',refresh,busy)}
      {!hold&&!working&&(approved||reusable)&&button('仅发起同步',sync,busy||stale||needsReview||!active)}
      {data.cancelId&&button('撤回未执行的任务',cancel,busy)}</div>
    {hold?hint('上次建档结果未知或有人工修改，请先核对飞书原档。'):
      working?hint('AI 分析与飞书同步进行中，将自动刷新结果…'):
      needsReview?hint('有未核清的费用，请先对账。'):
      stale?hint('规则已经变化，请撤回原任务后重新发起。'):
      !active?hint('平台违禁词库尚未生效，请先到规则中心刷新。'):<>
        {!budget&&!reusable&&<>{data.canBudget?<details open><summary>首次使用请先设本月 AI 额度</summary>
          <form className="vx-tools" onSubmit={submit(values=>run(async post=>{
            const budgetFen=cents(values.get('budget'))
            if(!confirm('确认将项目 '+month+' 的 AI 额度设为 '+money(budgetFen)+'？'))return
            await post('/projects/'+v.projectId+'/ai-budget',{businessLine:v.businessLine,accountId:v.accountId,budgetMonth:month,budgetFen,version:budget?.version??0})
            return '本月 AI 额度已保存，现在可以点击一键复盘了。'
          }))}><label>本月总额（元）<input required name="budget" type="number" min="0" step="0.01" defaultValue="100"/></label>
          <button className="vx-outline" disabled={busy}>保存月额度</button></form></details>:hint('本月 AI 额度尚未配置，请联系项目负责人设置。')}</>}
        <details><summary>高级选项（自定义勾选范围与月额度）</summary>
        {!approved&&!reusable&&<>{budget&&<small>{month} 项目可用 {money(available)} · 已用 {money(budget.settledFen)} · 已预留 {money(budget.reservedFen)}</small>}
          {data.canBudget&&<details><summary>调整本月 AI 额度</summary>
            <form className="vx-tools" onSubmit={submit(values=>run(async post=>{
              const budgetFen=cents(values.get('budget'))
              if(!confirm('确认将项目 '+month+' 的额度设为 '+money(budgetFen)+'？已用与预留金额保持不变。'))return
              await post('/projects/'+v.projectId+'/ai-budget',{businessLine:v.businessLine,accountId:v.accountId,budgetMonth:month,budgetFen,version:budget?.version??0})
              return '项目额度已保存。'
            }))}><label>本月总额（元）<input required name="budget" type="number" min="0" step="0.01"/></label>
            <button className="vx-outline" disabled={busy}>保存月额度</button></form></details>}</>}
        <form onSubmit={approve}>
          <small>{approved?'以下为已批准范围。':'正常情况直接点上方「一键 AI 复盘」即可；仅需排除某条数据时才在此手工勾选。'}</small>
          {groups.map(([key,title,rows])=><div key={key} data-scope={key}>
            <div className="vx-tools"><b>{title} {selected[key].length} / {rows.length}</b>
              {!approved&&!!rows.length&&<>{button('全选',()=>select({...selected,[key]:rows.map(r=>r[0])}),busy||rows.length>100)}
              {button('清空',()=>select({...selected,[key]:[]}),busy)}</>}</div>
            {rows.map(([id,text])=><label className="vx-check" key={id}><input type="checkbox" checked={selected[key].includes(id)}
              disabled={busy||approved} onChange={e=>select({...selected,[key]:e.target.checked?[...selected[key],id]:selected[key].filter(x=>x!==id)})}/>{text}</label>)}
          </div>)}
          {!approved&&(reusable?<p>本次将复用已有成片分析，仅针对新增经营数据更新档案。</p>:
            jobs.map(([job,title])=><div className="vx-tools" key={job}><b>{title}</b>
              <label>预计费用（元）<input required type="number" step="0.01" min="0.01" defaultValue="0.05" name={job+'Estimate'}/></label>
              <label>上限（元）<input required type="number" step="0.01" min="0.01" defaultValue="0.10" name={job+'Limit'}/></label></div>))}
          {!approved&&<button className="vx-outline" disabled={busy||!reusable&&!budget}>{taskTitle}</button>}
        </form></details>
      </>}
  </>
}
const sales={platformAdds:'平台添加',netNewLeads:'净客资',validConsults:'有效咨询',closedDeals:'成交'}
const natural={organicPlays:'自然播放次数',play3sCount:'播放满 3 秒',playCompleteCount:'播完次数'}
function numbers(def) {
  return Object.entries(def).map(([key,label])=><label key={key}>{label}<input type="number" required={key==='organicPlays'} min="0" step="1" name={key}/></label>)
}
function report(values,def){
  const rawRef=(values.get('sourceRef')||'').trim()
  const businessDate=values.get('businessDate')
  const sourceRef=rawRef || ('web-'+businessDate.replace(/-/g,'')+'-'+Math.random().toString(36).slice(2,8))
  if(!/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{2,79}$/.test(sourceRef)||/1[3-9]\d{9}/.test(sourceRef))fail('备注来源请只用字母、数字或横线，勿填手机号或个人信息。')
  const result={businessDate,sourceRef}
  for(const k of Object.keys(def)){
    const raw=values.get(k)
    if(raw!==''&&(!/^\d+$/.test(raw)||!Number.isSafeInteger(Number(raw))||/^1[3-9]\d{9}$/.test(raw)))fail('请输入非负整数。')
    result[k]=raw===''?null:Number(raw)
  }
  if(Object.keys(def).every(k=>result[k]==null))fail('请至少填写一个数字。')
  return result
}
function ReportingForm({v,data,snapshot,run,refresh,busy}){
  const path='/videos/'+v.videoId
  const [period,setPeriod]=useState('all')
  const visible=x=>period==='all'||x.businessDate>=shift(dayCN(),period==='week'?-6:0)&&x.businessDate<=dayCN()
  const feedback=data.feedback.filter(visible),organic=data.organic.filter(o=>o.stagingStatus!=='rejected'&&visible(o))
  const tasks=v.publishTasks.filter(t=>t.status==='published' && t.publishedAt && snapshot.scopes.some(a=>a.platform===t.platform &&
    a.accountId===t.accountId && a.projectId===v.projectId && a.businessLine===v.businessLine && can(a,'funds.write')))
  const links=data.links.filter(x=>tasks.some(t=>t.accountId===x.accountId&&t.platform===x.platform))
  const account=<label>发布账号<select name="task" required>{tasks.map(t=><option key={t.taskId} value={t.taskId}>{platform(t)}</option>)}</select></label>
  const target=(values,day)=>{
    const t=tasks.find(task=>task.taskId===values.get('task'))
    if(!t || day && t.publishedAt>=Date.parse(day+'T00:00:00+08:00')+86400000)fail('请选择已发布账号，日期不能早于发布日。')
    return {platform:t.platform,accountId:t.accountId}
  }
  function capture(label,buttonLabel,children,save){
    return <details><summary>{label}</summary>
      <form onSubmit={submit(values=>run(async post=>save(values,post)))}>
        <div className="vx-tools">{children}</div>
        <button className="vx-primary" disabled={busy}>{buttonLabel}</button>
      </form>
    </details>
  }
  return <>
    <div className="vx-tools">
      <div className="vx-switch">{[['today','今日'],['week','近 7 日'],['all','全部日期']].map(([k,label])=>
        <button key={k} data-action={'film-'+k} aria-pressed={period===k} onClick={()=>setPeriod(k)}>{label}</button>)}</div>
      {button('刷新反馈',refresh,busy)}
    </div>
    <small>按北京时间查看反馈。匿名数字缺失留空，真实零填 0。</small>
    {!tasks.length&&hint('请先登记发布回执，并核对账号权限。')}
    {!!tasks.length&&can(v,'tracking.write')&&capture('新建追踪码','保存追踪码',<>
      {account}<label>追踪码<input name="trackingCode" placeholder="例如 LIVE-1222-A" maxLength={80} required/></label></>,async(values,post)=>{
      const trackingCode=values.get('trackingCode').trim()
      if(!/^[a-zA-Z0-9_-]{1,80}$/.test(trackingCode)||/1[3-9]\d{9}/.test(trackingCode))fail('请使用字母、数字、横线或下划线，不填写手机号。')
      await post(path+'/short-links',{...target(values),trackingCode})
      return '追踪码已保存。'
    })}
    {links.map(l=><p key={l.shortLinkId}>{platform(l)} · {l.trackingCode}</p>)}
    {!!links.length&&can(v,'tracking.write')&&capture('录入匿名销售反馈','保存匿名反馈',<>
      <label>追踪码<select name="trackingCode">{links.map(l=><option key={l.shortLinkId} value={l.trackingCode}>{l.trackingCode} · {platform(l)}</option>)}</select></label>
      {dateField()}{source}{numbers(sales)}</>,async(values,post)=>{
      const trackingCode=values.get('trackingCode')
      await post(path+'/sales-reports',{rows:[{trackingCode,...report(values,sales)}]})
      return '匿名销售反馈已保存。归档前请核对本次选择。'
    })}
    {!feedback.length&&<p>所选日期内暂无销售反馈。</p>}
    {feedback.map(x=><article className="vx-calc" data-sale={x.summaryId} key={x.summaryId}>
      <small>{x.businessDate} · {x.trackingCode} · 平台添加 {value(x.platformAdds)}</small>
      <Pairs rows={[['净客资',x.netNewLeads],['有效咨询',x.validConsults],['成交',x.closedDeals]]}/>
    </article>)}
    {!!tasks.length&&capture('补录自然流日报','提交自然流核对',<>{account}{dateField()}{source}{numbers(natural)}</>,async(values,post)=>{
      const info=report(values,natural)
      if(info.play3sCount>info.organicPlays||info.playCompleteCount>info.organicPlays)fail('播放满 3 秒和播完次数均不能超过自然播放。')
      await post(path+'/organic-reports',{...target(values,info.businessDate),...info})
      return '已提交自然流日报，请核对来源和次数后确认。'
    })}
    {organic.map(o=><div className="vx-calc" key={o.reportId}>
      <b>{o.businessDate} · {platform(o)} · {o.stagingStatus==='confirmed'?'已确认':'待核对'}</b>
      <p>自然播放 {o.organicPlays} · 满 3 秒 {value(o.play3sCount)} · 播完 {value(o.playCompleteCount)}</p>
      <small>来源指纹 {o.sourceRefHash?.slice(0,12)}</small>
      {o.stagingStatus==='candidate'&&can(v,'funds.confirm')&&<div className="vx-tools">{['confirm','reject'].map(decision=>{
        const title=decision==='confirm'?'确认自然流':'拒绝自然流'
        return <button key={decision} className={decision==='confirm'?'vx-primary':'vx-outline'} disabled={busy} onClick={()=>run(async post=>{
          await post(path+'/organic-reports/'+o.reportId+'/'+decision,{})
          return title+'已完成。'
        })}>{title}</button>
      })}</div>}
    </div>)}
  </>
}

function Panel({card,snapshot,toast,reload,archive}){
  const base=card.workbench,id=base.videoId,path='/videos/'+id
  const [open,toggle]=useState(false),[message,say]=useState(''),[busy,lock]=useState(false),[state,show]=useState(null)
  const serial=useRef(0),pending=useRef(null)
  const me=snapshot.me
  const v=state?.v??base
  const reason=!me.canViewFunds||!v.canViewFunds||!can(v,'funds.write')?'当前岗位没有这条作品的经营数据权限。':
    archive&&(!me.dossierSyncEnabled||!can(v,'dossier.sync'))?'当前账号未开通飞书归档或没有写档权限。':
    archive&&(v.latestCut?.status!=='approved'||v.latestCut?.rawBindingStatus!=='current')?'精剪通过终审且原片版本一致后才能归档。':''
  const cancel=()=>{
    pending.current?.abort()
    pending.current=null
  }
  useEffect(()=>cancel,[])
  async function run(fn){
    if(pending.current||reason)return
    const controller=new AbortController(),{signal}=controller
    pending.current=controller
    lock(true)
    say('')
    let written=false
    try{
      const subject=await api('/me',{signal})
      if(identity(subject)!==identity(me)||!subject.canViewFunds)fail('身份或权限已改变，请刷新后重新确认。')
      const post=async(url,body)=>{
        const result=await api(url,{signal,method:'POST',body})
        written=true
        return result
      }
      const success=fn?await fn(post):''
      if(fn&&!written)return
      const [fresh,data]=await Promise.all([api('/workbench/videos/'+id+'/detail',{signal}),
        api(path+(archive?'/archive-options':'/insights'),{signal})])
      if(fresh.videoId!==id||data.videoId!==id||!fresh.canViewFunds||archive&&fresh.version!==data.version)
        fail('作品已变化，请重新读取。')
      if(signal.aborted)return
      show({v:fresh,data,key:++serial.current})
      if(success){say(success);toast?.(success)}
      if(written&&reload)await reload()
    }catch(e){
      if(signal.aborted)return
      if(written||e.status===0||[401,403,409,503].includes(e.status))show(null)
      const error=written?'操作已提交，请刷新核对结果。':e.message
      say(error)
      toast?.(error)
    }finally{
      if(!signal.aborted){pending.current=null;lock(false)}
    }
  }
  const refresh=()=>run()
  const props={v,data:state?.data,run,refresh,busy,snapshot}
  return <section className="vx-box" aria-busy={busy}>
    <div className="vx-subhead"><h3>{archive?'飞书同步':'渠道与反馈'}</h3>
      {archive&&<b>{reason?status(v.sync?.status||'idle'):archiveStatus(v.sync)}</b>}</div>
    {reason?<p>{reason}</p>:<>
      {archive&&!open&&missingReports(v.sync?.coverage)&&<p>有新增数据未归档。展开后可一键 AI 复盘并更新飞书档案。</p>}
      <button type="button" className="vx-link" aria-expanded={open} disabled={busy&&open} onClick={()=>{
        if(open){cancel();show(null);say('');lock(false)}
        else refresh()
        toggle(!open)
      }}>{open?'收起':archive?'AI 复盘与飞书同步':'查看追踪码与反馈'}</button>
      {open&&<>
        {(message||busy)&&hint(busy?'正在核对…':message)}
        {!state&&!busy&&button('重新读取',refresh)}
        {state&&(archive?<ArchiveForm key={state.key} {...props}/>:<ReportingForm key={state.key} {...props}/>)}
      </>}
    </>}
  </section>
}
function tool(props,archive){
  if(!props.card?.workbench || !props.snapshot?.me)return null
  const v=props.card.workbench
  return <Panel key={[identity(props.snapshot.me),v.videoId,v.version].join('/')} {...props} archive={archive}/>
}
function Pairs({rows}){
  return <dl className="vx-pairs">{rows.map(([label,n])=><div key={label}><dt>{label}</dt><dd>{value(n)}</dd></div>)}</dl>
}
function Connections({card,snapshot,show}){
  const v=card.workbench
  const links=snapshot.db.cards.filter(c=>c.id===v.parentVideoId||c.parentId===v.videoId)
  const reports=v.canViewFunds && snapshot.me.canViewFunds && v.performance
  if(!reports && !links.length)return null
  const totals=reports && metrics(reports.map(r=>({...r,financial:r})),[],'0000','9999').values
  return <section className="vx-box">
    {reports&&<><div className="vx-subhead"><h3>本片已确认的日报</h3>
      {show&&<button className="vx-link" onClick={()=>show(2)}>打开单片复盘 →</button>}</div>
      <Pairs rows={[['总播放',totals.totalPlays.value],['现金消耗',money(totals.cashSpendFen.value)],['平台添加',totals.platformAddUsers.value]]}/>
      <small>按已核对的单片日报累计，跨日与跨计划未去重。</small></>}
    {!!links.length&&<><h3>关联作品</h3>{links.map(c=><p key={c.id}>{c.id===v.parentVideoId?'原作':'二创'} · <a
      className="vx-link" href={'#dossier/'+c.id}>{c.title}</a></p>)}</>}
  </section>
}
const stamp=ms=>String(Math.floor(ms/60000)).padStart(2,'0')+':'+((ms%60000)/1000).toFixed(1).padStart(4,'0')
function Evidence({card,play}){
  const v=card.workbench,cut=v.latestCut
  const [data,set]=useState(null),[notice,message]=useState('')
  const current=useRef()
  const clear=()=>{current.current?.abort();current.current=null}
  useEffect(()=>clear,[])
  if(!cut || cut.status!=='approved' || cut.rawBindingStatus!=='current')return null
  if(!can(cut,'playback.issue'))return <section className="vx-box"><h3>成片与文字稿</h3><p>当前岗位没有本版回放权限。</p></section>
  async function load(){
    if(current.current){clear();set(null);message('');return}
    const controller=new AbortController()
    current.current=controller
    message('正在读取精剪 v'+cut.cutNo+'…')
    try{
      const item=await api('/videos/'+v.videoId+'/cuts/'+cut.cutVersionId+'/creative',{signal:controller.signal})
      if(controller.signal.aborted)return
      if(item.videoId!==v.videoId||item.cutVersionId!==cut.cutVersionId||item.cutVersion!==cut.version)fail('版本已变化，请刷新。')
      set(item);message('')
    }catch(e){if(!controller.signal.aborted){clear();message(e.message)}}
  }
  const jump=ms=>ms==null?null:play?<button className="vx-link" onClick={()=>play(ms/1000)}>{stamp(ms)}</button>:stamp(ms)
  const c=data?.craft
  return <section className="vx-box">
    <div className="vx-subhead"><h3>成片与文字稿</h3>{button(current.current?'收起文字稿':'查看成片与文字稿',load)}</div>
    {notice&&hint(notice)}
    {data&&<>
      <Pairs rows={[['时长',stamp(data.durationMs)],['平均帧率',c?.fps??'尚未检测'],['音量响度',c?.lufs!=null?c.lufs+' LUFS':'尚未检测'],['音频峰值',c?.peakDb!=null?c.peakDb+' dBTP':'尚未检测'],
        ['画面切换次数',c?.cuts??'尚未检测'],['静音时长',c?.silenceSec!=null?c.silenceSec+' 秒':'尚未检测']]}/>
      <div className="vx-meta">{data.frames.map((n,i)=><span key={i}>镜头 {i+1}　{jump(n*1000)}</span>)}</div>
      {data.analysis&&<div className="vx-calc"><b>复盘建议 · 待人工核对</b>
        <p>{data.analysis.verdict}</p>
        {data.analysis.hypotheses.map((o,i)=><p key={i}>{jump(o.timeMs)} {o.text}</p>)}
        {data.analysis.suggestions.map((o,i)=><p key={i}>{jump(o.timeMs)} {o.action}</p>)}
      </div>}
      <h3>{cut.transcript?.source==='editor_upload'?'剪辑上传稿':'转录稿'} · {data.cueCount} 段</h3>
      {!data.cueCount&&<p>暂无同版文字稿。</p>}
      {data.cues.map((o,i)=><p key={i}>{jump(o.startMs)} {o.text}</p>)}
      {data.cueCount>data.cues.length&&<small>显示前 {data.cues.length} 段。</small>}
    </>}
  </section>
}

const structure={question:'问题开场',contrast:'前后对比',demonstration:'具体步骤',example:'匿名例子',summary:'归纳要点',next_step:'下一步'}
function Brief({card,snapshot,reload,toast}){
  const v=card.workbench
  const [error,warn]=useState(''),[busy,lock]=useState(false)
  const active=useRef()
  useEffect(()=>()=>active.current?.abort(),[])
  async function perform(url,body,exporting=false){
    if(active.current)return
    const controller=new AbortController()
    active.current=controller
    const {signal}=controller
    lock(true);warn('')
    try{
      const now=await api('/me',{signal})
      if(identity(now)!==identity(snapshot.me))fail('身份已改变，请重新核对。')
      const result=await api(url,{method:'POST',body,signal})
      if(exporting){
        if(!result.payload)fail('未取得已批准的参考，请重新核对。')
        const anchor=document.createElement('a')
        const blob=URL.createObjectURL(new Blob([JSON.stringify(result.payload,null,2)],{type:'application/json'}))
        anchor.href=blob
        anchor.download=v.videoId+'-brief.json'
        anchor.click()
        setTimeout(()=>URL.revokeObjectURL(blob),1000)
      }
      await reload()
      toast?.(exporting?'已导出批准的结构。':'已更新写稿参考。')
    }catch(e){if(!signal.aborted)warn(e.message)}
    finally{if(!signal.aborted){active.current=null;lock(false)}}
  }
  const preview=submit(data=>{
    const skeleton=data.getAll('skeleton')
    if(!skeleton.length)return warn('请至少选择一项参考结构。')
    return perform('/videos/'+v.videoId+'/external-briefs/preview',{version:v.version,skeleton})
  })
  return <section className="vx-box"><h3>外部写稿参考</h3>
    <small>仅导出审核通过的结构，不带口播原文和金额。</small>
    <form onSubmit={preview}><div className="vx-meta">
      {Object.entries(structure).map(([id,text])=><label className="vx-check" key={id}><input type="checkbox" name="skeleton" value={id}/>{text}</label>)}
    </div><button className="vx-outline" disabled={busy}>生成脱敏预览</button></form>
    {error&&<p role="alert">{error}</p>}
    {(v.briefs??[]).map(item=>{
      const root='/external-briefs/'+item.exportId
      const digest={contentSha256:item.contentSha256}
      return <div className="vx-calc" key={item.exportId}>
        <b>稿件 v{item.sourceManuscriptRev} · {item.contentSha256.slice(0,8)}</b>
        {item.preview&&<p>{item.preview.skeleton.map(key=>structure[key]).join(' → ')}</p>}
        {item.stale?<p>来源已变更，请重新生成预览并批准。</p>:<>
          {item.status==='previewed'&&item.preview&&can(v,'brief.approve')&&button('批准该预览',()=>perform(root+'/approve',digest),busy)}
          {item.status==='approved'&&can(v,'brief.export')&&button('导出获批参考',()=>perform(root+'/export',digest,true),busy)}
          {item.status==='exported'&&<p>已经导出</p>}
        </>}
      </div>
    })}
  </section>
}

export function ArchiveTools(props){
  const v=props.card?.workbench
  if(!v||!props.snapshot?.me)return null
  return <>{tool(props,true)}<Connections {...props}/>
    <Evidence key={v.videoId+'-'+v.latestCut?.cutVersionId+'-'+v.latestCut?.version} {...props}/>
    {can(v,'brief.preview')&&<Brief key={v.videoId+'-'+v.version} {...props}/>}
  </>
}
export function PerformanceTools(props){return tool(props,false)}

