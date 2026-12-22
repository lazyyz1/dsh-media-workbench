import {el,field,choice,muted,row,form,fold,button,badge} from '../ui.mjs'
import {readSheet,fingerprint,delimited,rowsFrom} from './sheet.mjs'
import {today} from '../core/calendar.mjs'

const columns='platform,accountId,planId,videoId,attributionLevel,businessDate,windowKind,windowStart,windowEnd,cashSpendFen,wechatBeansFen,wechatBeansQty'
const aliases={平台:'platform',账号ID:'accountId',投放号ID:'accountId',计划编号:'planId',计划ID:'planId',
  片号:'videoId',视频编号:'videoId',归因:'attributionLevel',日期:'businessDate',数据日期:'businessDate',
  窗口类型:'windowKind',开始时间:'windowStart',结束时间:'windowEnd',创意ID:'creativeId',自然播放:'organicPlays'}
const previewNumber=value=>value==null?'—':String(value)
function validDate(day){
  if(!/^20\d\d-\d\d-\d\d$/.test(day) || !Number.isFinite(Date.parse(day)) ||
    new Date(day).toISOString().slice(0,10)!==day || day>today())throw Error('请核对数据日期，使用年-月-日。')
}
export function preparedRows(text,kind,videos,mode) {
  const input=text.trimStart().startsWith('[')?JSON.parse(text):rowsFrom(delimited(text,kind==='haitun_csv'?',':'\t'))
  if(!Array.isArray(input)||!input.length||input.length>500)throw Error('每批需包含 1 到 500 行数据。')
  const index=new Map(videos.filter(v=>v.canViewFunds).map(v=>[v.videoId,v]))
  return input.map((raw,i)=>{
    try{
      const obj=Object.create(null)
      for (const [key,value] of Object.entries(raw)){
        const name=Object.hasOwn(aliases,key)?aliases[key]:key
        if(Object.hasOwn(obj,name))throw Error('有含义重复的列。')
        obj[name]=value
      }
      validDate(obj.businessDate)
      if(obj.platform==='抖音')obj.platform='douyin'
      if(obj.platform==='视频号')obj.platform='wechat_channels'
      if(!obj.platform || !obj.accountId || !obj.planId)throw Error('缺少平台、账号或计划编号。')
      if(!obj.windowKind)obj.windowKind='daily'
      if(obj.windowKind==='daily' && obj.windowStart==null && obj.windowEnd==null){
        obj.windowStart=Date.parse(obj.businessDate+'T00:00:00+08:00')
        obj.windowEnd=obj.windowStart+86400000
      }
      if(!obj.attributionLevel && obj.videoId)obj.attributionLevel='exact_video'
      if(obj.attributionLevel!=='mixed_unattributed'){
        const video=index.get(obj.videoId)
        if(!video)throw Error('请核对作品片号与数据权限。')
        const published=video.publishTasks.some(t=>t.accountId===obj.accountId && t.platform===obj.platform &&
          t.status==='published' && t.publishedAt && t.publishedAt<Date.parse(obj.businessDate+'T00:00:00+08:00')+86400000)
        if(mode!=='historical' && !published)
          throw Error('该作品、账号或日期没有对应的发布回执。请更正，或明确选择历史补录并填写来源。')
      }
      if(kind==='vlm_screenshot' && !obj.sourceAssetId)throw Error('缺少该作品已授权的截图证据编号。')
      return obj
    }catch(error){throw Error('第 '+(i+2)+' 行 · '+error.message)}
  })
}

export function imports(ctx,source){
  const preview=el('div',{class:'report-preview'})
  const current=field('sourceRef','历史来源报表编号','text',{placeholder:'例如 HT-1222-B',required:false})
  current.hidden=true
  let sequence=0,original=null
  const node=form(ctx,'导入并核对',[
    choice('sourceKind','来源',Object.entries(source)),
    choice('mode','作品匹配方式',[['published','按已发布账号与日期核对'],['historical','历史补录 · 无回执，需来源编号']]),
    current,field('file','选择原始报表','file',{accept:'.csv,.tsv,.xlsx',required:false}),
    field('text','粘贴表格（含第一行列名）','textarea',{placeholder:columns}),
    muted('支持 UTF-8 CSV、TSV 和无公式 XLSX 首张表，最多 500 行。原文件仅在本机核对，入账前还要确认。'),
    fold('查看批量导入格式',el('pre',{},'平台,账号ID,计划编号,片号,数据日期,总播放,自然播放,点击人数,添加人数,现金消耗'),
      muted('中文现金消耗列按元。片号必须与已发布回执对应。高级模板的 cashSpendFen 按分填，日期按北京时间，时间戳使用毫秒。'),
      el('pre',{},columns),muted('混投填 mixed_unattributed，片号留空并提供 projectId 和 businessLine。截图行必须有已授权的 sourceAssetId。')),
    preview
  ],async b=>{
    if(!b.text.trim())throw Error('请先读取或粘贴表格。')
    const rows=preparedRows(b.text,b.sourceKind,ctx.videos,b.mode)
    const intake={mode:b.mode}
    if(b.mode==='historical'){
      const ref=b.sourceRef.trim()
      if(!/^[A-Za-z0-9][A-Za-z0-9_.:-]{2,79}$/.test(ref) || /1[3-9]\d{9}/.test(ref))throw Error('历史补录需要可核对的来源报表编号。')
      intake.sourceRef=ref
    }
    if(original && original.text===b.text && original.kind===b.sourceKind)intake.fileSha256=original.hash
    await ctx.write('/imports/ad-candidates',{sourceKind:b.sourceKind,rows,intake}).catch(reportError)
    return '已导入 '+rows.length+' 条候选，确认后计入日报。'
  })
  const f=node.elements
  function inspect(){
    sequence++
    current.hidden=f.mode.value!=='historical'
    f.sourceRef.required=!current.hidden
    preview.replaceChildren()
    if(!f.text.value.trim())return
    try{
      const rows=preparedRows(f.text.value,f.sourceKind.value,ctx.videos,f.mode.value)
      const titles=new Map(ctx.videos.map(v=>[v.videoId,v.topicTitle]))
      const table=el('table',{},el('thead',{},el('tr',{},['作品','计划','日期','现金消耗'].map(k=>el('th',{},k)))),
        el('tbody',{},rows.map(r=>el('tr',{},el('td',{},titles.get(r.videoId)??'混投'),el('td',{},r.planId),
          el('td',{},r.businessDate),el('td',{},r.cashSpendFen!=null?String(r.cashSpendFen)+' 分':previewNumber(r['现金消耗']))))))
      preview.append(row(badge('待导入 '+rows.length+' 行','good'),original && muted('原文件指纹 '+original.hash.slice(0,12))),
        el('div',{class:'sheet-table'},table))
    }catch(error){preview.append(el('p',{class:'import-error'},error.message))}
  }
  f.text.oninput=()=>{original=null;inspect()}
  f.mode.onchange=inspect
  f.sourceKind.onchange=()=>{original=null;inspect()}
  f.file.onchange=async e=>{
    const index=++sequence,file=e.target.files[0]
    f.text.value=''
    preview.replaceChildren()
    original=null
    if(!file)return
    try{
      const result=await readSheet(file)
      if(!ctx.current()||index!==sequence)return
      original=result
      f.text.value=result.text
      f.sourceKind.value=result.kind
      inspect()
    }catch(error){ctx.report(error)}
  }
  return fold('批量导入海豚数据',node)
}

export function reportError(error) {
  const errors={DUPLICATE_SNAPSHOT:'这行数据已导入，请直接核对原记录。',PUBLISHED_RECEIPT_REQUIRED:'未找到当天或更早的发布回执，请核对账号和日期。',
    INVALID_EVIDENCE:'该证据不存在、未核验或不属于这条作品。',INVALID_COLUMN:'请核对表头，不要加入客户信息、备注或重复的指标列。',
    INVALID_REPORT_DAY:'请核对日期和时间。日报只接受完整的北京时间自然日。',SOURCE_REQUIRED:'请填写可核对的报表或计划编号。'}
  if(Object.hasOwn(errors,error.code))throw Error(errors[error.code])
  throw error
}

export function picture(ctx) {
  let hash=null,seq=0
  const canvas=el('canvas',{'aria-label':'仅本机查看的截图'})
  const hint=muted('仅选已脱敏的 PNG 或 JPEG，最大 5 MiB。图片不上传，不自动识别。')
  const pick=field('image','选择已脱敏截图','file',{accept:'image/png,image/jpeg',required:false})
  const input=pick.querySelector('input')
  const clear=()=>{
    seq++;hash=null;input.value='';canvas.width=canvas.height=0;canvas.hidden=true
    hint.textContent='图片不上传。请按图抄录，记录只保留文件指纹。'
  }
  const panel=fold('对照本地截图手工录入',pick,hint,canvas,button('清除截图',clear))
  canvas.hidden=true
  input.onchange=async e=>{
    const file=e.target.files[0]
    clear()
    if(!file)return
    if(!['image/png','image/jpeg'].includes(file.type)||file.size>5*1024**2){
      ctx.report(Error('请选择 5 MiB 以内的已脱敏 PNG 或 JPEG。'));return
    }
    const id=seq
    let bitmap
    try{
      const bytes=new Uint8Array(await file.arrayBuffer())
      if(!(bytes[0]===255&&bytes[1]===216 || bytes[0]===137&&bytes[1]===80&&bytes[2]===78&&bytes[3]===71))
        throw Error()
      const digest=await fingerprint(bytes)
      bitmap=await createImageBitmap(file,{resizeWidth:1000})
      if(!ctx.current() || id!==seq || document.hidden)return
      if(bitmap.height>6000)throw Error()
      canvas.width=bitmap.width;canvas.height=bitmap.height
      canvas.getContext('2d').drawImage(bitmap,0,0)
      canvas.hidden=false;hash=digest
      hint.textContent='本机核对 · 指纹 '+digest.slice(0,12)+' · 图片不上传'
    }catch{if(ctx.current())ctx.report(Error('无法读取图片，请先裁成正常尺寸的 PNG 或 JPEG。'))}
    finally{bitmap?.close()}
  }
  panel.addEventListener('toggle',()=>{if(!panel.open)clear()})
  document.addEventListener('visibilitychange',()=>{if(document.hidden)clear()},{signal:ctx.signal})
  ctx.cleanup(clear)
  return {panel,hash:()=>hash,clear}
}
