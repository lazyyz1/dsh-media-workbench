import {action,badge,chinaTime,el,fold,muted,person,row,section,stages} from '../ui.mjs'

export function elapsed(ms) {
  if(!Number.isSafeInteger(ms)||ms<0)return '—'
  if(ms<60000)return '不足 1 分钟'
  const minutes=Math.floor(ms/60000),hours=Math.floor(minutes/60)
  return [hours>=24&&Math.floor(hours/24)+' 天',hours%24&&hours%24+' 小时',minutes%60&&minutes%60+' 分钟'].filter(Boolean).join(' ')
}

export function overview(rows) {
  const times=rows.map(v=>v.production?.elapsedMs).filter(n=>Number.isSafeInteger(n)&&n>=0).sort((a,b)=>a-b)
  const count=times.length,mid=Math.floor(count/2)
  return {count,median:!count?null:count%2?times[mid]:Math.round((times[mid-1]+times[mid])/2),
    reviews:rows.reduce((n,v)=>n+(v.production?.reviewCount??0),0),
    returns:rows.reduce((n,v)=>n+(v.production?.returnCount??0),0)}
}
export function productionSummary(rows) {
  const {count,median,reviews,returns}=overview(rows)
  const item=(key,value)=>el('div',{},muted(key),el('strong',{},value))
  return el('div',{class:'production-summary'},
    item('制作耗时中位数',elapsed(median)),item('有完整耗时',count+' 部'),
    item('正式审片',reviews+' 次'),item('退回改剪',returns+' 次'),
    muted('当前筛选范围 · 从建卡到有效终审通过。缺时间或倒序不计。审片次数含历次通过与退改。'))
}

const choices={approved:'终审通过',rejected:'退回改剪',revoked:'撤销终审'}
const kinds={must_fix:'必改',suggestion:'建议',note:'备注'}
const resolved={open:'未处理',resolved:'已解决',waived:'已豁免'}
export function history(ctx,v) {
  const data=v.production
  if(!data)return muted('还没有可核对的制作记录。')
  const headline=section('制作耗时',row(el('strong',{},elapsed(data.elapsedMs)),muted('建卡至有效终审通过')),
    row(muted('建卡'),chinaTime(data.createdAt)),row(muted('当前原片交接'),chinaTime(v.handoff?.createdAt)),
    row(muted('剪辑接收'),chinaTime(v.handoff?.acceptedAt)),row(muted('有效终审'),chinaTime(data.finishedAt)),
    data.elapsedMs==null && muted('尚无完整且有效的建卡与终审时间，暂不计入中位数。'))
  const history=section('审片历史',muted(data.reviewCount+' 次正式审片 · '+data.returnCount+' 次退改'))
  for(const entry of data.timeline??[]){
    const cut=v.cuts.find(c=>c.cutVersionId===entry.cutVersionId)
    if(!cut) continue
    const notes=cut.notes??[]
    history.append(el('article',{class:'past-cut'},row(el('strong',{},stages[entry.stage]+' v'+entry.cutNo),
      cut.designatedReviewerId&&person(cut.designatedReviewerId,cut,'审片 · ')),
      muted('预留 '+chinaTime(entry.reservedAt)+'　'+(entry.submittedAt?'提交 '+chinaTime(entry.submittedAt):'尚无提交记录')),
      (entry.decisions??[]).map(d=>row(badge(choices[d.decision],d.decision==='approved'?'good':'warn'),chinaTime(d.createdAt))),
      cut.returnReason&&el('p',{class:'reason'},cut.returnReason),
      notes.length?fold('查看 '+notes.length+' 条批注',notes.map(n=>el('article',{class:'past-note'},
        row(kinds[n.severity],muted((n.timecodeMs/1000).toFixed(2)+' 秒 · '+resolved[n.status])),
        el('p',{},n.body),n.waiverReason&&muted('豁免原因 · '+n.waiverReason)))):muted('暂无批注')))
  }
  if(!data.timeline?.length)history.append(el('p',{},'剪辑提交后，可在这里核对每版审片结果。'))
  const relation=section('创作关系',muted('只显示按片号建立且当前有权查看的母片和派生作品。'))
  for(const item of data.relations??[]){
    const open=ctx.videos.some(c=>c.videoId===item.videoId)
    relation.append(el('article',{class:'past-cut'},row(badge(item.kind==='parent'?'母片':'派生片'),
      muted(item.videoId)),open?action('related-video',item.topicTitle,()=>ctx.select(item.videoId,'history'),'link-title'):item.topicTitle,
      muted('调整变量 · '+item.changedVariable)))
  }
  if(!data.relations?.length)relation.append(el('p',{},'暂无可查看的关联作品。'))
  return el('div',{class:'production-history'},headline,history,relation)
}
