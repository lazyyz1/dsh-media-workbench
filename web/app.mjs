import { createClient,singleFlight } from './api-client.mjs'
import { el,muted } from './ui.mjs'
import { schedule } from './pages/schedule.mjs'
import { studio } from './pages/studio.mjs'
import { ads } from './pages/ads.mjs'
import { rules } from './pages/rules.mjs'

const pages = [
  ['/media','排期看板','排期与领号',schedule,['videos']],
  ['/media/studio','Studio','审片与发布',studio,['editing','review','publishing']],
  ['/media/ads','投流复盘','投流复盘与写稿反哺',ads,['funds']],
  ['/media/rules','规则中心','知识库与规则中心',rules,['rules']]
]
const request = createClient()
const main = document.querySelector('main')
const notice = document.querySelector('#notice')
const refresh = document.querySelector('#refresh')
const nav = document.querySelector('nav')
const page = pages.find(([path])=>path===location.pathname.replace(/\/$/,'')) ?? pages[0]
let state = {},subject,controller
function tell(message='',error=false) {
  notice.className = error ? 'error' : ''
  notice.textContent = message
}
function announce(message,error) {
  tell(message,error)
  const results = main.querySelector('.batch-results:not(:empty)')
  if (results && message) notice.append(el('button',{type:'button',onclick:()=>{
    results.closest('details').open=true
    results.scrollIntoView()
  }},'查看逐片结果'))
}
const uiResult = Symbol('uiResult')
function clear() {
  controller?.abort()
  main.replaceChildren()
  nav.replaceChildren()
  refresh.disabled = false
  main.removeAttribute('aria-busy')
  tell()
}
async function load(message='',error=false) {
  clear()
  controller = new AbortController()
  const {signal} = controller
  const current = ()=>!signal.aborted
  const report = e=>{ if (current()) tell(e.message,true) }
  const exclusive = singleFlight()
  async function api(path,opts={}) {
    const scoped = opts.signal ? AbortSignal.any([signal,opts.signal]) : signal
    const result = await request(path,{...opts,signal:scoped})
    scoped.throwIfAborted()
    return result
  }
  tell('正在读取工作台…')
  try {
    const me = await api('/me')
    if (!current()) return
    const identity = JSON.stringify([me.tenantId,me.personId,me.employmentEpoch,me.authzVersion,me.grantVersion])
    if (subject!==identity) {
      subject=identity
      state={}
      message=''
    }
    const visible = pages.filter(p=>p[4].some(item=>me.navigation.includes(item)) && (p[3]!==ads || me.canViewFunds))
    nav.replaceChildren(...visible.map(p=>el('a',{href:p[0],'aria-current':p===page ? 'page' : null},p[1])))
    const heading = el('div',{class:'heading'},el('h1',{},page[2]),muted('北京时间 · UTC+8'))
    main.append(heading)
    if (!visible.includes(page)) {
      tell(page[3]===ads ? '当前无资金查看权限，未加载投流数据。' : '当前岗位无此页面的访问权限。',true)
      return
    }
    const ctx = {me,api,state,signal,current,report,
      tell:(...args)=>{ if (current()) tell(...args) },
      reload:(...args)=>{ if (current()) return load(...args) },
      cleanup:fn=>signal.addEventListener('abort',fn,{once:true}),
      result:(message,error=false,stay=false)=>({[uiResult]:true,message,error,stay}),
      select:id=>{ if (current()) { state.id=id; state.cutId=null; state.batch=null; load() } },
      write:(path,body,method='POST',key)=>api(path,{method,body,key}),
      run:fn=>exclusive(async()=>{
        if (!current()) return
        tell('正在提交…')
        refresh.disabled = true
        main.setAttribute('aria-busy','true')
        const inputs = main.querySelectorAll('input:enabled,select:enabled,button:enabled:not(.cancel),textarea:enabled')
        for (const input of inputs) input.disabled = true
        try {
          const result = await fn()
          if (!current()) return
          if (result?.[uiResult]) {
            if (result.stay) announce(result.message,result.error)
            else await load(result.message,result.error)
          } else await load(typeof result==='string' ? result : '操作成功，已更新数据。')
        } catch (error) {
          if (!current()) return
          if ([0,401,403,409,503].includes(error.status)) await load(error.message,true)
          else report(error)
        } finally {
          if (current()) {
            refresh.disabled = false
            main.removeAttribute('aria-busy')
            for (const input of inputs) input.disabled = false
          }
        }
      })}
    if (page[3]!==rules) {
      const {destination,id:selected} = state
      const list = await api('/videos'+(destination ? '?destinationId='+destination : ''))
      if (!current()) return
      ctx.videos = list.videos
      ctx.scopes = list.scopes
      ctx.allowedActions = list.allowedActions
      const id = ctx.videos.find(v=>v.videoId===selected)?.videoId ?? ctx.videos[0]?.videoId
      if (id) {
        ctx.video = await api('/videos/'+id+'/detail')
        if (!current()) return
        if (ctx.video.videoId!==id) throw Error('作品不匹配，请刷新。')
      }
    }
    if (!current()) return
    const content = await page[3](ctx)
    if (!current()) return
    main.append(content)
    announce(message,error)
  } catch (error) { report(error) }
}
refresh.onclick = ()=>load()
window.addEventListener('pagehide',clear)
window.addEventListener('pageshow',event=>{ if (event.persisted) load() })
load()
