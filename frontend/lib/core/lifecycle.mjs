// Each replaceable surface owns its pending work and synchronously runs its cleanup.
export function scope(parent) {
  const controller=new AbortController()
  const {signal}=controller
  const dispose=()=>controller.abort()
  parent.signal.addEventListener('abort',dispose,{once:true,signal})
  return {...parent,signal,dispose,current:()=>parent.current() && !signal.aborted,
    cleanup:fn=>signal.addEventListener('abort',fn,{once:true}),
    api:(path,opts={})=>parent.api(path,{...opts,signal:opts.signal ? AbortSignal.any([signal,opts.signal]) : signal})}
}
