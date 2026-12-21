import { randomBytes } from 'node:crypto'
import { sha256 } from '../../shared/contracts/office-identity-v1.mjs'
import { byteRange,MiB } from './storage-contract.mjs'
import { createCostLedger,actorOf } from '../ai/cost-ledger.mjs'
import { activeTranscript,asset,paidScope } from '../ai/evidence.mjs'
import { checkAuthority } from '../auth/authorization.mjs'

function requireSource(ok) {
  if (!ok) throw new Error('SOURCE_DENIED')
}

// Mount only this handler behind an explicitly registered HTTPS origin with URL logging disabled.
export function createAsrSource({ db,storage,authorityClient,origin,ttlMs=900000,clock=Date.now }) {
  const url = URL.parse(origin)
  requireSource(url?.protocol==='https:' && url.origin===origin && Number.isSafeInteger(ttlMs) && ttlMs>0 && ttlMs<=900000)
  const grants = new Map()
  function live(g) {
    const j = createCostLedger(db,g.tenantId).get(g.id)
    requireSource(g.expires>clock() && j.job_kind==='asr' && j.provider_job_id===g.requestId &&
      ['SUBMIT_INTENT_RECORDED','SUBMITTED','SUBMIT_UNKNOWN','QUERYING'].includes(j.status))
    const input = paidScope(db,j,'doubao_asr',null,{ pulling:true })
    requireSource(!activeTranscript(db,input))
    const a = asset(db,input,input.audioId,'audio_64k')
    requireSource(a.derivation_recipe_version==='aac-mono-64k-v1' && a.size_bytes<=32*MiB &&
      a.bucket===storage.bucket && a.region===storage.region && a.duration_ms>0)
    return { a,j }
  }
  function issue(tenantId,id,requestId) {
    for (const [key,g] of grants) if (g.expires<=clock()) grants.delete(key)
    const g = { tenantId,id,requestId,expires:clock()+ttlMs,active:0,requests:0 }
    const { a,j } = live(g)
    requireSource(j.status==='SUBMIT_INTENT_RECORDED' && j.updated_at+ttlMs>clock() &&
      grants.size<1024 && ![...grants.values()].some(x => x.requestId===requestId))
    g.expires = Math.min(g.expires,j.updated_at+ttlMs)
    g.remaining = 3*a.size_bytes
    const token = randomBytes(32).toString('base64url')
    grants.set(sha256(token),g)
    return origin+'/asr-source/'+token
  }
  async function handle(req,res) {
    const stop = code => { res.writeHead(code,{ 'cache-control':'no-store' }); res.end() }
    const token = /^\/asr-source\/([\w-]{43})$/.exec(req.url)?.[1]
    const digest = token && sha256(token)
    const grant = digest && grants.get(digest)
    if (grant && grant.expires<=clock()) {
      grants.delete(digest)
      return stop(403)
    }
    if (!grant || !['GET','HEAD'].includes(req.method) || req.headers.authorization || req.headers.cookie ||
      req.headers.origin || req.headers['x-office-assertion']) return stop(403)
    if (grant.active>=2 || grant.requests>=128) return stop(429)
    grant.active++
    grant.requests++
    try {
      const { a,j } = live(grant)
      const { range } = req.headers
      const part = byteRange(range,a.size_bytes)
      if (range!==undefined && part.status!==206) return stop(416)
      const head = req.method==='HEAD'
      if (!head && grant.remaining<part.length) return stop(429)
      if (!head) grant.remaining -= part.length
      const authorize = async () => {
        requireSource(await checkAuthority(authorityClient,actorOf(j),'ai.asr.source'))
        requireSource(live(grant).a.asset_id===a.asset_id)
      }
      await authorize()
      const headers = { 'content-type':'audio/mp4','content-length':part.length,'accept-ranges':'bytes',
        'cache-control':'private, no-store','referrer-policy':'no-referrer','x-content-type-options':'nosniff' }
      if (part.status===206) headers['content-range'] = part.contentRange
      if (head) { res.writeHead(part.status,headers); return res.end() }
      const signal = AbortSignal.timeout(30000)
      for (let start=part.start;start<=part.end;start+=2*MiB) {
        const end = Math.min(part.end,start+2*MiB-1)
        const r = await storage.getObjectRange({ objectKey:a.object_key,objectVersionId:a.object_version_id,
          range:'bytes='+start+'-'+end,signal })
        requireSource(r.status===206 && r.objectVersionId===a.object_version_id && r.body.length===end-start+1 &&
          r.contentRange==='bytes '+start+'-'+end+'/'+a.size_bytes)
        await authorize()
        signal.throwIfAborted()
        if (!res.headersSent) res.writeHead(part.status,headers)
        await new Promise((resolve,reject) => res.write(r.body,error => error ? reject(error) : resolve()))
      }
      res.end()
    } catch {
      if (res.headersSent) res.destroy()
      else stop(403)
    } finally { grant.active-- }
  }
  return Object.freeze({ issue,handle })
}
