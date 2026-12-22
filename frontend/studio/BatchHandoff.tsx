import {useEffect,useRef,useState} from 'react'
import {createPortal} from 'react-dom'
import {adapter,wb} from './commands'
import {batch,deliver} from '../lib/schedule/handoff.mjs'
import {checkIdentity} from '../lib/studio/submission.mjs'

export function BatchHandoff({p,cards}:any) {
  const [open,show]=useState(false)
  const rows=cards.map(wb).filter((v:any)=>v&&v.assignedShooterId===p.session.personId&&deliver(v))
  if(rows.length<2&&!open)return null
  return <>
    <button className="btn" data-action="batch" onClick={()=>show(true)}>批量交原片</button>
    {open&&createPortal(<BatchDialog p={p} rows={rows} close={()=>show(false)}/>,document.body)}
  </>
}
function BatchDialog({p,rows,close}:any) {
  const dialog=useRef<HTMLDialogElement>(null),contents=useRef<HTMLDivElement>(null)
  const state=useRef<any>({}),busy=useRef(false)
  const [message,say]=useState(''),[bad,warn]=useState(false)
  const version=JSON.stringify([p.session,rows.map((v:any)=>[v.videoId,v.handoff?.rawVersion,v.handoff?.status,v.version])])
  useEffect(()=>{
    const el=dialog.current!
    el.showModal()
    return ()=>el.close()
  },[])
  useEffect(()=>{
    const ctrl=new AbortController(),ctx=adapter(p,ctrl),root=contents.current!
    const clear=()=>{for(const input of root.querySelectorAll<HTMLInputElement>('input[type=password]'))input.value=''}
    window.addEventListener('pagehide',clear,{signal:ctrl.signal})
    const run=async(task:any)=>{
      if(!ctx.current() || busy.current)return
      busy.current=true
      root.inert=true
      say('正在逐片核对…')
      try {
        await checkIdentity(ctx)
        const response=await task()
        if(!ctx.current())return
        say(response.message)
        warn(response.error)
        if(!response.stay)await p.reload()
      } catch(error:any) {
        if(!ctx.current())return
        warn(true);say(error.message)
        if([0,401,403,409,503].includes(error.status))await p.reload().catch(()=>{})
      } finally {
        busy.current=false
        root.inert=false
      }
    }
    if(rows.length)root.replaceChildren(batch({...ctx,state:state.current,run,
      result:(message:string,error:boolean,stay:boolean)=>({message,error,stay})},rows))
    else root.replaceChildren('当前没有可以交片的任务。')
    return ()=>{clear();ctrl.abort();root.replaceChildren()}
  },[version])
  return <dialog ref={dialog} aria-label="批量交原片" className="batch-handoff" onCancel={e=>{e.preventDefault();close()}}>
    <div className="live-form">
      <div className="ops-actions"><strong>批量交原片</strong><button className="btn" onClick={close}>关闭</button></div>
      <div role="status" className={bad?'fetch-error':''}>{message}</div>
      <div ref={contents}/>
    </div>
  </dialog>
}
