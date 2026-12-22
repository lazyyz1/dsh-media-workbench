import {el,row,line,muted,section,badge,can,command,chinaTime} from '../ui.mjs'

export async function rules(ctx) {
  const data = await ctx.api('/rules/center')
  if (!ctx.current()) return
  return el('div',{class:'columns'},section('05_一视频一档',muted('每部作品只绑定一份正式档案。'),
    data.directories.map(d=>line(el('strong',{},d.label),row('05_一视频一档 / '+d.label,muted(d.destinationId))))),
    el('div',{},data.rules.map(r=>{
      const pacing = r.ruleKind==='pacing_rules'
      const action = pacing ? 'rules.08.refresh' : 'rules.09.refresh'
      return section(pacing ? '08_盯盘与止损加投尺子' : '09_平台违禁词库',
        row(badge(r.status,r.status==='ACTIVE' ? 'good' : r.status==='STALE' ? 'warn' : 'bad'),r.itemCount+' 条'),
        line('上次读取　'+chinaTime(r.fetchedAt),row('有效期至　'+chinaTime(r.expiresAt))),
        r.status!=='ACTIVE' && row('快照不可用，请核对源表结构、内容与时效。'),
        muted('只读同步，不直接修改飞书源表。'),
        can(data,action) && can(r,action) && row(command(ctx,'只读刷新','/rules/'+r.ruleKind+'/refresh')))
    })))
}
