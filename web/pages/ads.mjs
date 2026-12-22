import {el,section,row,line,muted,badge,form,field,choice,command,can,fold,chooser,crew,manuscript,
  status,button,chinaTime} from '../ui.mjs'

export function syncLabel(value) {
  const map = {idle:'未同步',pending:'排队中',queued:'排队中',running:'处理中',processing:'处理中',
    synced:'已同步',VERIFIED:'已同步',succeeded:'已同步',partial:'部分成功',CREATE_UNKNOWN:'结果未知 · 待核对',
    MANUAL_REVIEW:'人工处理',failed:'同步失败',FAILED:'同步失败',cancelled:'已取消'}
  return map[value] ?? (/^(INTENT_CREATED|TITLE_RESERVED|CREATE_DISPATCHED|REMOTE_CONFIRMED|BOUND|LAYOUT_INITIALIZING|CONTENT_SYNCING)$/.test(value) ?
    '处理中' : value)
}
function sync(ctx,v) {
  const s = v.sync
  const blocked = ['CREATE_UNKNOWN','MANUAL_REVIEW'].includes(s.status)
  const pending = ['排队中','处理中'].includes(syncLabel(s.status))
  return section('飞书同步',row(badge(syncLabel(s.status),blocked ? 'bad' : syncLabel(s.status)==='已同步' ? 'good' : 'warn'),
    muted(s.status),can(v,'dossier.sync') && !blocked && !pending && command(ctx,'发起同步','/videos/'+v.videoId+'/dossier/sync',{version:v.version})),
    s.binding && line('正式档 · '+s.binding.status+' · 修订 '+s.binding.revision+' · 上次完整版本 '+(s.binding.completeVersion ?? '—')),
    s.operation && line('远端操作 · '+s.operation.status+' · '+chinaTime(s.operation.updatedAt)),
    s.conflicts.map(c=>line('冲突 · '+c.anchorId+' · '+c.reason)),
    s.jobs.map(job=>row('作品 v'+job.videoVersion,syncLabel(job.status),muted(chinaTime(job.createdAt)))))
}

const money = n=>n==null ? '—' : String(n)+' 分'
const source = {haitun_csv:'海豚 CSV',haitun_excel:'海豚表格',vlm_screenshot:'授权截图',manual_verified:'人工核验'}
function snapshot(ctx,s) {
  const m = s.financial
  const path = '/imports/ad-candidates/'+s.snapshotId
  return line(row(el('strong',{},s.videoId ?? '混投 · mixed_unattributed'),status(s.stagingStatus),source[s.sourceKind]),
    row(s.platform+' / '+s.accountId,'计划 '+s.planId,muted(s.businessDate+' · '+s.windowKind)),
    row(muted(chinaTime(s.windowStart)+' — '+chinaTime(s.windowEnd)),s.sourceAssetId && muted('证据 '+s.sourceAssetId)),
    el('dl',{},[['现金',money(m?.cashSpendFen)],['微信豆金额',money(m?.wechatBeansFen)],['微信豆数量',m?.wechatBeansQty],
      ['方向',m?.direction],['预算',money(m?.budgetFen)],['空耗',money(m?.emptySpendFen)],['收入',money(m?.revenueFen)],
      ['平台添加人数',s.platformAddUsers],['添加次数',s.platformAddTimes],['总播放',s.totalPlays],
      ['付费播放',s.paidPlays],['自然播放',s.organicPlays],['点击人数',s.clickUsers],['点击次数',s.clickTimes]]
      .map(([name,value])=>el('div',{},el('dt',{},name),el('dd',{},value ?? '—')))),
    s.stagingStatus==='conflict_halted' && badge('SNAPSHOT_CONFLICT · 已停账，请核对基线和窗口','bad'),
    row(can(s,'funds.confirm') && command(ctx,'确认入账',path+'/confirm'),
      can(s,'funds.reject') && command(ctx,'拒绝',path+'/reject')))
}

const columns = 'platform,accountId,planId,videoId,attributionLevel,businessDate,windowKind,windowStart,windowEnd,cashSpendFen,wechatBeansFen,wechatBeansQty'
function imports(ctx) {
  const node = form(ctx,'导入候选区',[
    choice('sourceKind','来源',Object.entries(source)),
    field('file','读取 CSV 或制表符分隔文件','file',{accept:'.csv,.tsv',required:false}),
    field('text','含表头的数据，或表格行 JSON 数组','textarea',{placeholder:columns}),
    muted('单批导入上限 2 MiB（含格式开销，超限请分批）。时间窗口用毫秒时间戳，单片归因填 exact_video。混投填 mixed_unattributed，留空片号并提供 projectId、businessLine。截图仅登记已授权证据 ID（sourceAssetId）和人工核对行。')
  ],({sourceKind,text})=>{
    if (sourceKind==='haitun_csv') return ctx.write('/imports/ad-candidates',{sourceKind,csv:text})
    let rows
    try {
      if (text.trim().startsWith('[')) rows=JSON.parse(text)
      else {
        const [head,...lines] = text.trimEnd().split(/\r?\n/)
        const keys = head.split('\t')
        if (new Set(keys).size!==keys.length) throw Error()
        rows = lines.map(line=>{
          const values = line.split('\t')
          if (values.length!==keys.length) throw Error()
          return Object.fromEntries(keys.map((key,i)=>[key,values[i] || null]))
        })
      }
      if (!Array.isArray(rows) || !rows.length || sourceKind==='vlm_screenshot' && rows.some(r=>!r.sourceAssetId)) throw Error()
    } catch { throw Error('请核对表头、行内容和授权证据编号。') }
    return ctx.write('/imports/ad-candidates',{sourceKind,rows})
  })
  let sequence=0
  node.elements.text.oninput = node.elements.sourceKind.onchange = ()=>sequence++
  node.elements.file.onchange = async e=>{
    const index=++sequence
    const file = e.target.files[0]
    if (!file) return
    if (file.size>1572864) { ctx.report(Error('文件超过 1.5 MiB，请分批导入。')); return }
    let text
    try { text = await file.text() } catch {
      if (ctx.current() && index===sequence) ctx.report(Error('读取失败，请重新选择文件。'))
      return
    }
    if (!ctx.current() || index!==sequence) return
    node.elements.text.value = text
    node.elements.sourceKind.value = /\.csv$/i.test(file.name) ? 'haitun_csv' : 'haitun_excel'
  }
  return fold('导入海豚数据或授权截图候选',node)
}

function remake(ctx,v) {
  const {version} = v
  return section('单变量二创',can(v,'remake.submit') && fold('发起二创单',form(ctx,'提交二创',[
    field('changedVariable','唯一变量'),field('hypothesis','验证假设','textarea')
  ],b=>ctx.write('/videos/'+v.videoId+'/remakes',{version,...b}))),
  v.remakes.map(r=>line(row(r.changedVariable,r.status==='submitted' ? '待审批' : r.status==='approved' ? '已批准' : '已派生',
    r.childVideoId),r.hypothesis,
    r.status==='submitted' && can(v,'remake.approve') && command(ctx,'批准二创','/remakes/'+r.remakeId+'/approve',{version}),
    r.status==='approved' && can(v,'remake.spawn') && fold('派生新片',form(ctx,'建卡并派生',[...crew(ctx,[v]),manuscript()],b=>{
      if (!b.assignedReviewerId) delete b.assignedReviewerId
      return ctx.write('/remakes/'+r.remakeId+'/spawn',{version,...b})
    })))))
}

function brief(ctx,v) {
  const options = {question:'问题开场',contrast:'前后对比',demonstration:'具体步骤',example:'匿名例子',summary:'归纳要点',next_step:'下一步'}
  return section('外部写稿参考',muted('母片 '+v.videoId+' · 仅导出获批的结构，不含口播。'),
    can(v,'brief.preview') && form(ctx,'生成脱敏预览',
      Object.entries(options).map(([key,text])=>el('label',{class:'check'},el('input',{type:'checkbox',name:key}),text)),
      b=>ctx.write('/videos/'+v.videoId+'/external-briefs/preview',{version:v.version,skeleton:Object.keys(b)})),
    v.briefs.map(b=>line(row('稿件 v'+b.sourceManuscriptRev,b.status==='approved' ? '老板已批准' : status(b.status)),
      muted('摘要 '+b.contentSha256),b.preview && line(b.preview.skeleton.join(' → '),row(b.preview.reminders)),
      b.stale && badge('BRIEF_STALE · 源已变更，旧批准失效','bad'),
      !b.stale && b.preview && b.status==='previewed' && can(v,'brief.approve') &&
        command(ctx,'批准该预览','/external-briefs/'+b.exportId+'/approve',{contentSha256:b.contentSha256}),
      !b.stale && b.status==='approved' && can(v,'brief.export') && button('导出获批参考',()=>ctx.run(async()=>{
        const {payload} = await ctx.write('/external-briefs/'+b.exportId+'/export',{contentSha256:b.contentSha256})
        if (!ctx.current()) return
        if (!payload) throw Error('未取得导出内容，请刷新核对。')
        const url = URL.createObjectURL(new Blob([JSON.stringify(payload,null,2)],{type:'application/json'}))
        el('a',{href:url,download:v.videoId+'-brief.json'}).click()
        setTimeout(()=>URL.revokeObjectURL(url),1000)
      })))))
}

export async function ads(ctx) {
  if (!ctx.me.canViewFunds || !ctx.me.navigation.includes('funds')) return line('当前无资金查看权限。')
  const {snapshots} = await ctx.api('/imports/ad-candidates')
  if (!ctx.current()) return
  const v = ctx.video
  return el('div',{class:'columns'},section('授权账号候选区 · '+snapshots.length,
    (can(ctx,'funds.write') || ctx.videos.some(item=>can(item,'funds.write'))) && imports(ctx),
    snapshots.length ? snapshots.map(s=>snapshot(ctx,s)) : muted('暂无候选快照')),
    v && el('div',{},chooser(ctx),v.canViewFunds ? [
      section('已确认效果',muted('平台添加与销售去重口径分别核实，不向单个计划摊派。'),
        v.performance.map(p=>line(p.businessDate+' · '+p.accountId+' · '+p.planId+' · 平台添加人数 '+(p.platformAddUsers ?? '—'))),
        v.sales.map(s=>line(s.businessDate+' · '+s.accountId+' · 销售净客资 '+(s.netNewLeads ?? '—')+
          ' · 有效咨询 '+(s.validConsults ?? '—')+' · 成交 '+(s.closedDeals ?? '—')))),
      sync(ctx,v),remake(ctx,v),brief(ctx,v)] : line('该作品无资金查看权限。')))
}
