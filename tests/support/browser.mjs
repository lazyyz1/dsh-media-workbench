import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { readFile,mkdtemp,rm } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as wait } from 'node:timers/promises'

// A fresh offline browser profile and a loopback-only debugging port. No extensions or external dependencies.
export async function browser(t) {
  const executable = process.env.MEDIA_TEST_BROWSER || [
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    '/usr/bin/chromium','/usr/bin/google-chrome'
  ].find(existsSync)
  if (!executable) throw Error('Set MEDIA_TEST_BROWSER to a Chromium executable')
  const profile = await mkdtemp(join(tmpdir(),'test-media-browser-'))
  const child = spawn(executable,['--headless','--no-first-run','--no-default-browser-check','--disable-extensions',
    '--disable-background-networking','--disable-component-update','--disable-sync','--disable-default-apps',
    '--proxy-server=http://127.0.0.1:1','--proxy-bypass-list=127.0.0.1','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    '--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{windowsHide:true,stdio:'ignore'})
  let socket
  t.after(async()=>{
    if (socket?.readyState===WebSocket.OPEN) socket.send(JSON.stringify({id:999999,method:'Browser.close'}))
    if (child.exitCode===null) await Promise.race([once(child,'exit'),wait(2000)])
    if (child.exitCode===null) child.kill()
    socket?.close()
    await rm(profile,{recursive:true,force:true,maxRetries:6,retryDelay:200})
  })
  const file = join(profile,'DevToolsActivePort')
  for (let i=0;i<200 && !existsSync(file);i++) await wait(50)
  const port = parseInt(await readFile(file,'utf8'),10)
  const pages = await (await fetch('http://127.0.0.1:'+port+'/json/list')).json()
  socket = new WebSocket(pages.find(p=>p.type==='page').webSocketDebuggerUrl)
  await once(socket,'open')
  let id = 0
  const pending = new Map(),errors=[]
  socket.onmessage = event=>{
    const msg = JSON.parse(event.data)
    if (msg.method==='Log.entryAdded' && msg.params.entry.source==='security') errors.push(msg.params.entry.text)
    if (msg.method==='Runtime.exceptionThrown') errors.push(msg.params.exceptionDetails.text)
    pending.get(msg.id)?.(msg)
    pending.delete(msg.id)
  }
  const call = (method,params={})=>new Promise((resolve,reject)=>{
    const timer = setTimeout(()=>reject(Error(method+' timed out')),10000)
    pending.set(++id,msg=>{
      clearTimeout(timer)
      if (msg.error) reject(Error(msg.error.message))
      else resolve(msg.result)
    })
    socket.send(JSON.stringify({method,params,id}))
  })
  await call('Runtime.enable')
  await call('Log.enable')
  const evaluate = async expression=>{
    const result = await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true})
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text)
    return result.result.value
  }
  async function until(expression) {
    for (let n=0;n<120;n++) {
      if (await evaluate(expression)) return
      await wait(50)
    }
    throw Error('Missing UI state: '+expression+' '+await evaluate('document.querySelector("#notice")?.textContent'))
  }
  return {call,evaluate,until,errors}
}

// Only interact with one rendered, enabled control in the active surface.
export function clickVisible({evaluate,until}) {
  return async (selector,text)=>{
    const matches=`[...document.querySelectorAll(${JSON.stringify(selector)})].filter(b=>
      !b.disabled && b.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}) &&
      (!document.querySelector('dialog[open]') || b.closest('dialog[open]')) &&
      ${text===undefined ? 'true' : 'b.textContent==='+JSON.stringify(text)})`
    await until(matches+'.length===1 && !document.querySelector("main[aria-busy]")')
    await evaluate(`(()=>{const b=${matches}[0]; b.scrollIntoView({block:'center'}); b.focus(); b.click()})()`)
  }
}
