import { pointer,matchVideo,videoLink,unavailable } from './core/route.mjs'
import { formatPerson,roleNames } from './core/people.mjs'
import { createClient,singleFlight } from './api-client.mjs'
import { el,muted } from './ui.mjs'
import { schedule } from './pages/schedule.mjs'
import { firstInStudio } from './core/tasks.mjs'
import { icon } from './components/icon.mjs'
import { studio } from './pages/studio.mjs'
import { ads } from './pages/ads.mjs'
import { rules } from './pages/rules.mjs'

const pages = [
  ['/media','拍剪工作台','拍剪工作台',schedule,['videos'],'edit'],
  ['/media/ads','运营投手','投流复盘与写稿',ads,['funds'],'chart'],
  ['/media/studio','审片台','审片与交付',studio,['editing','review','publishing'],'review'],
  ['/media/rules','规则中心','知识库与规则中心',rules,['rules'],'book']
]
export function boot() {
  const request = createClient()
  const main = document.querySelector('main')
  const notice = document.querySelector('#notice')
  const refresh = document.querySelector('#refresh')
  const nav = document.querySelector('nav')
  const narrow=matchMedia('(max-width:920px)')
  function placeNavigation() {
    if (narrow.matches) document.querySelector('header').after(nav)
    else document.querySelector('.account').before(nav)
  }
  placeNavigation()
  narrow.addEventListener('change',placeNavigation)
  const page = pages.find(([path])=>path===location.pathname.replace(/\/$/,'')) ?? pages[0]
  let state = {},subject,controller
  function tell(message='',error=false) {
    notice.className = error ? 'error' : ''
    notice.textContent = message
    const live=main.querySelector('.drawer-notice')
    if (live) {
      live.textContent=message
      live.className='drawer-notice'+(error ? ' error' : '')
    }
  }
  function announce(message,error) {
    tell(message,error)
    const results = main.querySelector('.batch-results:not(:empty)')
    const host=main.querySelector('.drawer-notice') ?? notice
    if (results && message) host.append(el('button',{type:'button',onclick:()=>{
      results.closest('details')?.setAttribute('open','')
      results.scrollIntoView()
    }},'查看逐片结果'))
  }
  const uiResult = Symbol('uiResult')
  function clear() {
    controller?.abort()
    main.replaceChildren()
    nav.replaceChildren()
    document.querySelector('#subject').replaceChildren()
    refresh.disabled = false
    main.removeAttribute('aria-busy')
    tell()
  }
  async function load(message='',error=false) {
    const target=pointer(location.hash || (location.href.endsWith('#') ? '#' : ''))
    clear()
    controller = new AbortController()
    const {signal} = controller
    const current = ()=>!signal.aborted
    const report = e=>{ if (current()) tell(e.message,true) }
    const exclusive = singleFlight()
    async function api(path,opts={}) {
      const scoped = opts.signal ? AbortSignal.any([signal,opts.signal]) : signal
      const result = await request(path,{...opts,signal:scoped}).catch(error=>{
        if (!scoped.aborted && [401,403].includes(error.status)) {
          signal.dispatchEvent(new Event('denied'))
          tell(error.message,true)
        }
        throw error
      })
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
      nav.replaceChildren(...visible.map(p=>el('a',{href:p[0],'aria-current':p===page ? 'page' : null},icon(p[5]),p[1])))
      const name=me.displayName ?? formatPerson(me.personId)
      document.querySelector('#subject').replaceChildren(el('strong',{title:me.personId},name),
        muted(me.domainRoles.map(r=>roleNames[r]).join(' / ')))
      document.body.classList.toggle('cinema',page[3]===studio)
      main.setAttribute('aria-label',page[2])
      if (!visible.includes(page)) {
        tell(page[3]===studio && target!==undefined ? unavailable : page[3]===ads ? '当前无资金查看权限，未加载投流数据。' : '当前岗位无此页面的访问权限。',true)
        return
      }
      const ctx = {me,api,state,signal,pageSignal:signal,current,report,
        tell:(...args)=>{ if (current()) tell(...args) },
        reload:(...args)=>{ if (current()) return load(...args) },
        cleanup:fn=>signal.addEventListener('abort',fn,{once:true}),
        result:(message,error=false,stay=false)=>({[uiResult]:true,message,error,stay}),
        select:(id,detailTab=null)=>{
          if (!current() || !matchVideo(ctx.videos,id)) return
          if (page[3]===studio) history.pushState(null,'',videoLink(id))
          else if (location.hash) history.replaceState(null,'',videoLink(id,page[0]))
          Object.assign(state,{id,cutId:null,batch:null,studioTab:null,detailTab})
          load()
        },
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
        const list = await api('/workbench/videos')
        if (!current()) return
        ctx.videos = list.videos
        ctx.scopes = list.scopes
        ctx.allowedActions = list.allowedActions
        const selected=target===undefined ? state.id ?? (page[3]===studio ? firstInStudio(ctx.videos,me) : undefined) : target
        const id=matchVideo(ctx.videos,selected)
        if (id===null) throw Error(unavailable)
        if (id && (page[3]!==schedule || selected)) {
          try {
            ctx.video=await api('/workbench/videos/'+id+'/detail')
          } catch (err) {
            if ([403,404].includes(err.status)) throw Error(unavailable)
            throw err
          }
          if (!current()) return
          if (ctx.video.videoId!==id) throw Error(unavailable)
          state.id=id
        }
      }
      if (!current()) return
      const content = await page[3](ctx)
      if (!current()) return
      main.append(content)
      ctx.mounted?.()
      announce(message,error)
    } catch (error) { report(error) }
  }
  refresh.onclick = ()=>load()
  window.addEventListener('pagehide',clear)
  window.addEventListener('hashchange',()=>{ state={}; load() })
  window.addEventListener('pageshow',event=>{ if (event.persisted) load() })
  load()
}
if (typeof document!=='undefined') boot()
