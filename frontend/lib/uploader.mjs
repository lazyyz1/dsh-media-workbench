const base = '/uploads/sessions'
const delay = ms=>new Promise(resolve=>setTimeout(resolve,ms))
export function createUploader(api,{narrow=globalThis.matchMedia?.('(max-width: 760px)').matches,
  confirmFile=()=>confirm('字节数一致。请确认这是上次上传的同一份源文件，继续上传？'),
  progress=()=>{},wait=delay}={}) {
  let closed=false,session,controller,running=false,cancelled=false,abortPromise
  function abort() {
    if (!closed && session && ['initiated','uploading'].includes(session.status)) {
      abortPromise ??= api(base+'/'+session.sessionId+'/abort',{method:'POST',body:{sessionVersion:session.sessionVersion}})
      return abortPromise
    }
  }
  async function cancel() {
    cancelled = true
    if (session) controller.abort()
    return abort()
  }
  async function transfer(file,scope,resumeId,controller) {
    async function retry(run) {
      for (let attempt=0; ; attempt++) {
        controller.signal.throwIfAborted()
        try {
          const value = await run()
          controller.signal.throwIfAborted()
          return value
        } catch (error) {
          if (attempt===2 || ![0,429].includes(error.status)) throw error
          await wait(450*2**attempt)
        }
      }
    }
    const read = id=>retry(()=>api(base+'/'+id,{signal:controller.signal}))
    const post = (path,body,key)=>api(path,{method:'POST',body,key,signal:controller.signal})
    const createKey = crypto.randomUUID()
    session = resumeId ? await read(resumeId) : await retry(()=>post(base,{...scope,expectedSizeBytes:file.size},createKey))
    const {sessionId,sessionVersion,expectedPartCount:count,partSizeBytes:size} = session
    if (session.videoId!==scope.videoId || session.cutVersionId!==scope.cutVersionId) throw Error('会话与成片版本不符。')
    if (cancelled) { await abort(); throw Error('已取消上传') }
    const prefix = base+'/'+sessionId
    if (['initiated','uploading'].includes(session.status)) {
      if (resumeId) {
        if (file?.size!==session.expectedSizeBytes) throw Error('文件大小不一致，请重新选择原文件。')
        if (!await confirmFile()) throw Error('未确认原文件，已暂停。')
      }
      controller.signal.throwIfAborted()
      const done = new Set(session.uploadedParts)
      const pending = Array.from({length:count},(_,i)=>i+1).filter(n=>!done.has(n))
      const width = Math.min(narrow ? 2 : 3,Math.max(1,count-1))
      const notify = ()=>progress({sessionId,status:'uploading',total:file.size,
        loaded:done.size*size-(done.has(count) ? size*count-file.size : 0)})
      notify()
      async function sign(numbers) {
        const key = crypto.randomUUID()
        const result = await retry(()=>post(prefix+'/parts',{sessionVersion,partNumbers:numbers},key))
        return result.parts
      }
      async function send(part) {
        const n = part.partNumber
        const chunk = file.slice((n-1)*size,n*size)
        for (let attempt=0; ; attempt++) {
          controller.signal.throwIfAborted()
          if (!part.url.startsWith('/media/api/v1'+prefix+'/parts/'+n+'/') || chunk.size!==part.contentLength)
            throw Error('分片票据不匹配。')
          try {
            await api(part.url.slice('/media/api/v1'.length),{method:'PUT',body:chunk,signal:controller.signal})
            break
          } catch (error) {
            if (attempt>=2 || controller.signal.aborted ||
                !([0,429,503].includes(error.status) || error.code==='PART_REJECTED')) throw error
            await wait(450*2**attempt)
            const current = await read(sessionId)
            if (current.uploadedParts.includes(n)) break
            part = (await sign([n]))[0]
          }
        }
        controller.signal.throwIfAborted()
        done.add(n)
        notify()
      }
      for (let i=0;i<pending.length;i+=width) {
        const parts = await sign(pending.slice(i,i+width))
        await Promise.all(parts.map(send))
      }
      controller.signal.throwIfAborted()
      session.status = 'completing'
      progress({sessionId,status:'completing'})
      const key = crypto.randomUUID()
      try { await post(prefix+'/complete',{sessionVersion},key) }
      catch (error) {
        if (![0,503].includes(error.status) || controller.signal.aborted) throw error
        if ((await read(sessionId)).status!=='completed') throw error
      }
    }
    for (let i=0;i<600;i++) {
      controller.signal.throwIfAborted()
      const state = await read(sessionId)
      progress(state)
      if (state.jobStatus==='succeeded') return state
      if (state.status==='completing') throw Error('合并待核对，请稍后刷新。')
      if (['dead_letter','cancelled','failed'].includes(state.jobStatus)) throw Error('处理已停止，请核对权限与源片。')
      await wait(2500)
    }
    throw Error('处理仍在继续，请刷新查看会话。')
  }
  async function upload(file,scope,resumeId) {
    if (closed) throw new DOMException('上传页面已关闭','AbortError')
    if (running) throw Error('上传中，请勿重复操作。')
    running = true
    session = abortPromise = undefined
    cancelled = false
    controller = new AbortController()
    try { return await transfer(file,scope,resumeId,controller) }
    finally { controller.abort(); running = false }
  }
  return {upload,cancel,close(){ closed=true; controller?.abort() }}
}
