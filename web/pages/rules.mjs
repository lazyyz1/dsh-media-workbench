import {el,row,muted,section,badge,can,command,chinaTime} from '../ui.mjs'

export async function rules(ctx) {
  const data=await ctx.api('/rules/center')
  if (!ctx.current()) return
  const healthy=data.rules.filter(r=>r.status==='ACTIVE').length
  const folders=section('05_一视频一档',muted('每部作品只绑定一份正式档案。'),
    data.directories.map(d=>el('article',{class:'directory'},el('strong',{},d.label),muted('按片号归档'))))
  const cards=data.rules.map(r=>{
    const pacing=r.ruleKind==='pacing_rules'
    const action=pacing ? 'rules.08.refresh' : 'rules.09.refresh'
    const ok=r.status==='ACTIVE'
    const refresh=command(ctx,'只读刷新','/rules/'+r.ruleKind+'/refresh')
    refresh.dataset.action=pacing ? 'refresh-08' : 'refresh-09'
    refresh.setAttribute('aria-label',(pacing ? '08' : '09')+' 只读刷新')
    return section(pacing ? '08 · 投流止损与加投规则' : '09 · 平台违禁词库',
      row(badge(ok?'可用':r.status==='STALE'?'需要更新':'未就绪',ok ? 'good' : r.status==='STALE' ? 'warn' : 'bad'),r.itemCount+' 条'),
      el('table',{},el('tbody',{},[['上次读取',chinaTime(r.fetchedAt)],['有效期至',chinaTime(r.expiresAt)],
        ['同步方式','只读同步，不直接修改飞书源表。']].map(([k,value])=>el('tr',{},el('th',{scope:'row'},k),el('td',{},value))))),
      !ok && el('p',{class:'error'},'还没有可用的规则。请先确认飞书源表和读取权限。'),
      can(data,action) && can(r,action) && refresh)
  })
  return el('div',{class:'rules'},el('div',{class:'mast'},el('h1',{},'知识库与规则中心'),
    muted('业务目录 '+data.directories.length+' 个'),badge('有效规则表 '+healthy+' / '+data.rules.length,healthy===2?'good':'warn')),
    el('div',{class:'rule-grid'},folders,cards))
}
