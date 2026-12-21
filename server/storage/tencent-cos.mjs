import { createRequire } from 'node:module'
import { assertCompletion, assertStorageAdapter, byteRange, checkKey, ensure, listAllParts, MiB,
  objectVersion, partTickets, validateCosEndpoint } from './storage-contract.mjs'

const failure = () => new Error('COS_REQUEST_FAILED')

// Use the official signer and XML codecs only. One bounded HTTP exchange per call,
// no SDK transfer manager, credential chain, automatic retry, redirect or host switch.
export function createTencentCosAdapter({ enabled, bucket, region, endpoint, secretId, secretKey,
  timeoutMs=30000, transport=globalThis.fetch }={}) {
  ensure(enabled===true && [secretId,secretKey].every(s => typeof s==='string' && /^[a-zA-Z0-9_-]{8,256}$/.test(s)))
  ensure(secretId!==secretKey && Number.isSafeInteger(timeoutMs) && timeoutMs>0 && timeoutMs<=120000)
  const origin = validateCosEndpoint({ bucket,region,endpoint })
  let COS
  try { COS = createRequire(import.meta.url)('cos-nodejs-sdk-v5') }
  catch { throw new Error('COS_SDK_UNAVAILABLE') }
  const tickets = partTickets()
  let active = 0

  function signed(ref,method,query,headers,expires=120) {
    const key = checkKey(ref.objectKey)
    const auth = COS.getAuthorization({ SecretId:secretId,SecretKey:secretKey,Bucket:bucket,Region:region,
      Method:method,Key:key,Query:query,Headers:headers,Expires:expires,ForceSignHost:true })
    return origin+'/'+key+'?'+auth+'&'+new URLSearchParams(query)
  }

  async function send(url,method,headers,body,signal,limit=2*MiB) {
    ensure(active<8)
    active++
    const deadline = AbortSignal.timeout(timeoutMs)
    const cancel = signal ? AbortSignal.any([signal,deadline]) : deadline
    try {
      const res = await transport(url,{ method,headers,body,signal:cancel,redirect:'error',duplex:'half' })
      const chunks = []
      let size = 0
      if (res.body) for await (const chunk of res.body) {
        ensure((size+=chunk.length)<=limit)
        chunks.push(chunk)
      }
      return { status:res.status,headers:res.headers,bytes:Buffer.concat(chunks) }
    } catch { throw failure() } finally { active-- }
  }

  function request(ref,method,query={},headers={},body,limit) {
    if (body) headers['content-length'] = String(Buffer.isBuffer(body) ? body.length : ref.sizeBytes)
    return send(signed(ref,method,query,headers),method,headers,body,ref.signal,limit)
  }

  function result(res,name) {
    const text = res.bytes.toString('utf8').trim()
    ensure(res.status===200 && !/<!|<(?:[\w.-]+:)?(?:error\w*|code|message)\b/i.test(text)
      && text.endsWith('</'+name+'>'))
    const parsed = COS.util.xml2json(text)
    ensure(Object.keys(parsed).length===1 && parsed[name] && !Array.isArray(parsed[name]))
    return parsed[name]
  }

  const version = res => objectVersion(res.headers.get('x-cos-version-id'))
  async function headObject(ref) {
    const query = ref.objectVersionId ? { versionId:objectVersion(ref.objectVersionId) } : {}
    const res = await request(ref,'HEAD',query)
    const sizeBytes = Number(res.headers.get('content-length'))
    ensure(res.status===200 && Number.isSafeInteger(sizeBytes) && sizeBytes>0)
    const objectVersionId = version(res)
    ensure(!ref.objectVersionId || objectVersionId===ref.objectVersionId)
    return { status:200,objectVersionId,sizeBytes }
  }

  async function page(ref) {
    const query = { uploadId:ref.uploadId,'part-number-marker':String(ref.marker),'max-parts':'1000' }
    const data = result(await request(ref,'GET',query),'ListPartsResult')
    ensure(['true','false'].includes(data.IsTruncated) && data.UploadId===ref.uploadId &&
      data.Key===ref.objectKey && data.Bucket===bucket)
    const parts = [data.Part ?? []].flat().map(p => ({
      partNumber:Number(p.PartNumber),sizeBytes:Number(p.Size),etag:p.ETag,
    }))
    return { parts,nextMarker:data.IsTruncated==='true' ? Number(data.NextPartNumberMarker) : null }
  }

  const methods = {
    async initiateMultipartUpload(ref) {
      const data = result(await request(ref,'POST',{ uploads:'' }),'InitiateMultipartUploadResult')
      ensure(data.Bucket===bucket && data.Key===ref.objectKey && typeof data.UploadId==='string' && data.UploadId)
      return { uploadId:data.UploadId }
    },
    async signUploadPart(ref) {
      const headers = { 'content-length':String(ref.contentLength) }
      const expires = Math.ceil((ref.expiresAt-Date.now())/1000)
      const url = signed(ref,'PUT',{ partNumber:String(ref.partNumber),uploadId:ref.uploadId },headers,expires)
      return tickets.issue(ref,async (body,signal) => {
        const res = await send(url,'PUT',headers,body,signal)
        ensure(res.status===200 && res.headers.get('etag'))
      })
    },
    uploadPart:tickets.redeem,
    async listParts(ref) {
      return { parts:await listAllParts({ listParts:page },ref),nextMarker:null }
    },
    async completeMultipartUpload(ref) {
      try {
        const Part = ref.parts.map(p => ({ PartNumber:p.partNumber,ETag:p.etag }))
        const body = Buffer.from(COS.util.json2xml({ CompleteMultipartUpload:{ Part } }))
        const res = await request(ref,'POST',{ uploadId:ref.uploadId },{ 'content-type':'application/xml' },body)
        const data = result(res,'CompleteMultipartUploadResult')
        ensure(data.Bucket===bucket && data.Key===ref.objectKey)
        return assertCompletion({ status:res.status,etag:data.ETag,objectVersionId:version(res) })
      } catch {
        // Read back unknown outcomes. A HEAD alone cannot establish a valid completion receipt.
        await headObject(ref).catch(() => {})
        throw failure()
      }
    },
    async abortMultipartUpload(ref) {
      const res = await request(ref,'DELETE',{ uploadId:ref.uploadId })
      ensure(res.status===204 || res.status===404 && /<Code>NoSuchUpload<\/Code>/.test(res.bytes.toString()))
    },
    headObject,
    async getObjectRange(ref) {
      const versionId = objectVersion(ref.objectVersionId)
      const head = await headObject(ref)
      const range = byteRange(ref.range,head.sizeBytes)
      if (range.status===416 || ref.method==='HEAD') return { ...head,...range,body:Buffer.alloc(0) }
      const headers = range.status===206 ? { range:ref.range } : {}
      const res = await request(ref,'GET',{ versionId },headers,undefined,range.length)
      ensure(res.status===range.status && version(res)===versionId && res.bytes.length===range.length &&
        (range.status===200 || res.headers.get('content-range')===range.contentRange))
      return { ...head,...range,body:res.bytes }
    },
    async putObject(ref) {
      const size = Buffer.isBuffer(ref.body) ? ref.body.length : ref.sizeBytes
      ensure(Number.isSafeInteger(size) && size>0)
      const res = await request(ref,'PUT',{},{ 'x-cos-forbid-overwrite':'true' },ref.body)
      ensure(res.status===200)
      return { status:200,objectVersionId:version(res),sizeBytes:size }
    },
    async deleteObject(ref) {
      const res = await request(ref,'DELETE',{ versionId:objectVersion(ref.objectVersionId) })
      ensure(res.status===204)
    },
  }
  const adapter = { bucket,region,endpoint:origin }
  for (const [name,run] of Object.entries(methods)) adapter[name] = async ref => {
    try { return await run(ref) } catch { throw failure() }
  }
  return assertStorageAdapter(adapter)
}
