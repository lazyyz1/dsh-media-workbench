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
const api = createClient()
const main = document.querySelector('main')
const notice = document.querySelector('#notice')
const refresh = document.querySelector('#refresh')
const nav = document.querySelector('nav')
const page = pages.find(([path])=>path===location.pathname.replace(/\/$/,'')) ?? pages[0]
const state = {}
let cleanup,generation=0
const exclusive = singleFlight()
function tell(message='',error=false) {
  notice.className = error ? 'error' : ''
  notice.textContent = message
}
const report = error=>tell(error.message,true)
async function load(message='') {
  const revision = ++generation
  cleanup?.()
  cleanup = null
  main.replaceChildren()
  tell('正在读取工作台…')
  try {
    const me = await api('/me')
    if (revision!==generation) return
    const visible = pages.filter(p=>p[4].some(item=>me.navigation.includes(item)) && (p[3]!==ads || me.canViewFunds))
    nav.replaceChildren(...visible.map(p=>el('a',{href:p[0],'aria-current':p===page ? 'page' : null},p[1])))
    const heading = el('div',{class:'heading'},el('h1',{},page[2]),muted('北京时间 · UTC+8'))
    main.append(heading)
    if (!visible.includes(page)) {
      tell(page[3]===ads ? '当前无资金查看权限，未加载投流数据。' : '当前岗位无此页面的访问权限。',true)
      return
    }
    const ctx = {me,api,state,report,tell,reload:load,cleanup:fn=>{ cleanup=fn },
      select:id=>{state.id=id; state.cutId=null; load()},
      write:(path,body,method='POST')=>api(path,{method,body}),
      run:(fn,target)=>exclusive(async()=>{
        if (revision!==generation) return
        tell('正在提交…')
        refresh.disabled = true
        main.setAttribute('aria-busy','true')
        const inputs = main.querySelectorAll('input,select,button:not(.cancel),textarea')
        for (const input of inputs) input.disabled = true
        try {
          const result = await fn()
          if (revision===generation) await load(typeof result==='string' ? result : '操作成功，已更新数据。')
        } catch (error) {
          if ([0,403,409].includes(error.status)) await load()
          report(error)
        } finally {
          refresh.disabled = false
          main.removeAttribute('aria-busy')
          for (const input of inputs) input.disabled = false
        }
      })}
    if (page[3]!==rules) {
      Object.assign(ctx,await api('/videos'+(state.destination ? '?destinationId='+state.destination : '')))
      const id = ctx.videos.find(v=>v.videoId===state.id)?.videoId ?? ctx.videos[0]?.videoId
      if (id) ctx.video = await api('/videos/'+id+'/detail')
    }
    if (revision!==generation) return
    const content = await page[3](ctx)
    if (revision!==generation) return
    main.append(content)
    tell(message)
  } catch (error) { if (revision===generation) report(error) }
}
refresh.onclick = ()=>load()
window.addEventListener('pagehide',()=>cleanup?.())
window.addEventListener('pageshow',event=>{ if (event.persisted) load() })
load()
