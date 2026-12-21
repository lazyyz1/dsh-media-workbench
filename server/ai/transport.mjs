// No redirects, provider error bodies, automatic retries or provider messages in errors.
export function boundedPost(transport,timeoutMs,limit=512*1024) {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs<1 || timeoutMs>60000) throw new Error('INVALID_TIMEOUT')
  let active = 0
  return async (url,headers,payload,parent) => {
    if (active>=4) throw new Error('PROVIDER_BUSY')
    active++
    const controller = new AbortController()
    const signal = parent ? AbortSignal.any([parent,controller.signal]) : controller.signal
    let timer
    async function send() {
      signal.throwIfAborted()
      const response = await transport(url,{ method:'POST',redirect:'error',signal,
        headers:{ 'content-type':'application/json',...headers },body:JSON.stringify(payload) })
      if (response.status!==200 || response.redirected || response.url && response.url!==url ||
        Number(response.headers.get('content-length'))>limit) throw new Error()
      const chunks = []
      let n = 0
      for await (const chunk of response.body ?? []) {
        n += chunk.length
        if (n>limit) throw new Error()
        chunks.push(chunk)
      }
      const raw = new TextDecoder('utf8',{ fatal:true }).decode(Buffer.concat(chunks))
      return { headers:response.headers,body:raw ? JSON.parse(raw) : null }
    }
    try {
      return await Promise.race([send(),new Promise((_,reject) => {
        timer = setTimeout(() => controller.abort(),timeoutMs)
        signal.addEventListener('abort',() => reject(new Error()),{ once:true })
      })])
    } catch {
      controller.abort()
      throw new Error('PROVIDER_RESPONSE_UNKNOWN')
    } finally {
      active--
      clearTimeout(timer)
    }
  }
}

export function credential(env,service) {
  const key = env['MEDIA_'+service+'_API_KEY']
  return env['MEDIA_'+service+'_ENABLED']==='true' && typeof key==='string' && /^[\x21-\x7e]{8,4096}$/.test(key) ? key : null
}
