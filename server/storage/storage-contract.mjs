import { randomUUID } from 'node:crypto'
import { lstatSync,readFileSync } from 'node:fs'
import { mkdir, mkdtemp, open, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { sha256 } from '../../shared/contracts/office-identity-v1.mjs'

export const storageMethods = Object.freeze(['initiateMultipartUpload','signUploadPart','listParts',
  'completeMultipartUpload','abortMultipartUpload','headObject','getObjectRange','putObject','deleteObject'])
export const MiB = 1024 ** 2
export const maxParts = 10000

export function ensure(ok) {
  if (!ok) throw new Error('STORAGE_CONTRACT_FAILED')
}

export function validateCosEndpoint({ bucket, region, endpoint }) {
  ensure(typeof bucket==='string' && bucket.length<=63 && /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?-[1-9]\d{4,15}$/.test(bucket))
  ensure(typeof region==='string' && /^(ap|na|eu|sa|af|me)-[a-z]{2,24}(?:-[a-z0-9]{1,16})?$/.test(region))
  const origin = `https://${bucket}.cos.${region}.myqcloud.com`
  ensure(endpoint===undefined || typeof endpoint==='string' && !endpoint.includes('cos-internal.') && endpoint===origin)
  return origin
}

export function assertStorageAdapter(storage) {
  ensure(storage && storageMethods.every(method => typeof storage[method]==='function'))
  validateCosEndpoint(storage)
  return storage
}

export function checkKey(key) {
  ensure(typeof key==='string' && key.length<=1024 &&
    key.split('/').every(segment => /^[a-zA-Z0-9_-][a-zA-Z0-9_.:-]*$/.test(segment)))
  return key
}

export function objectVersion(id) {
  ensure(typeof id==='string' && /^[\x21-\x7e]{1,1024}$/.test(id) && id!=='null')
  return id
}

export function assertCompletion(result) {
  ensure(result?.status===200 && validEtag(result.etag)
    && !Object.keys(result).some(field => /^(?:error.*|code|message)$/i.test(field))
    && result.body===undefined)
  return result
}

export function validEtag(value) {
  return typeof value==='string' && /^(?:"[a-zA-Z0-9_-]{1,128}"|[a-zA-Z0-9_-]{1,128})$/.test(value)
}

// Resolve a single bytes range, including open and suffix ranges, without lossy integer parsing.
export function byteRange(range, size) {
  ensure(Number.isSafeInteger(size) && size>=0)
  if (range===undefined || !/^bytes=/i.test(range) || range.includes(','))
    return { status:200, start:0, end:size-1, length:size }
  const invalid = { status:416, length:0, contentRange:'bytes */'+size }
  const match = /^bytes=(\d*)-(\d*)$/i.exec(range)
  if (!match || !size || !match[1] && !match[2]) return invalid
  const [,left,right] = match
  const start = left ? Number(left) : Math.max(0,size-Number(right))
  const end = left && right ? Math.min(size-1,Number(right)) : size-1
  if (start>end) return invalid
  return { status:206, start, end, length:end-start+1, contentRange:`bytes ${start}-${end}/${size}` }
}

// Keep provider URLs (including q-ak) wholly server-side. Expose only one-use PUT capabilities.
export function partTickets() {
  const grants = new Map()
  return {
    issue({ objectKey, uploadId, partNumber, contentLength, expiresAt }, put) {
      checkKey(objectKey)
      const now = Date.now()
      ensure(uploadId && Number.isInteger(partNumber) && partNumber>=1 && partNumber<=maxParts &&
        Number.isSafeInteger(contentLength) && contentLength>0 && contentLength<=16*MiB &&
        Number.isSafeInteger(expiresAt) && expiresAt>now && expiresAt<=now+120000)
      for (const [id,g] of grants) if (g.expiresAt<=now) grants.delete(id)
      ensure(grants.size<4096)
      const ticket = randomUUID()
      grants.set(ticket,{ objectKey,uploadId,partNumber,contentLength,expiresAt,put })
      return { partNumber,contentLength,expiresAt,url:'/media/api/v1/uploads/parts/'+ticket }
    },
    async redeem({ ticket,objectKey,uploadId,partNumber,body,signal }) {
      const grant = grants.get(ticket)
      ensure(grant && grant.expiresAt>Date.now() && grant.objectKey===objectKey && grant.uploadId===uploadId
        && grant.partNumber===partNumber && Buffer.isBuffer(body) && grant.contentLength===body.length)
      grants.delete(ticket)
      return grant.put(body,signal)
    },
  }
}

export async function listAllParts(storage, ref) {
  const parts = []
  let marker = 0
  for (;;) {
    const page = await storage.listParts({ ...ref,marker })
    ensure(Array.isArray(page.parts) && parts.length+page.parts.length<=maxParts)
    parts.push(...page.parts)
    if (page.nextMarker==null) return parts
    ensure(page.parts.length && Number.isInteger(page.nextMarker) && page.nextMarker>marker && page.nextMarker<=maxParts)
    marker = page.nextMarker
  }
}

// No bucket-name heuristics or structural matches. The preview path accepts
// only a capability created here and never calls a remote provider on a miss.
const localReaders=new WeakMap()
export const localPreviewReader=storage=>localReaders.get(storage)

// On-disk offline store. All paths use server-computed hashes or UUIDs. Publication is atomic.
export async function createLocalStorageAdapter({ root, pageSize=1000, faults={} }={}) {
  const dir = root ? resolve(root) : await mkdtemp(join(tmpdir(),'media-store-'))
  await mkdir(dir,{ recursive:true })
  ensure(Number.isInteger(pageSize) && pageSize>0 && pageSize<=1000)
  const tickets = partTickets()
  const objectPath = key => join(dir,sha256(checkKey(key)))
  const dataPath = key => join(objectPath(key),'data')
  const uploadPath = ref => join(dir,'upload-'+sha256(JSON.stringify([checkKey(ref.objectKey),ref.uploadId])))
  async function headObject(ref) {
    const path = dataPath(ref.objectKey)
    const objectVersionId = objectVersion(await readFile(path+'.version','utf8'))
    ensure(!ref.objectVersionId || objectVersionId===ref.objectVersionId)
    const sizeBytes = (await stat(path)).size
    return { status:200,sizeBytes,objectVersionId }
  }
  async function publish(key,chunks) {
    const path = dataPath(key)
    const objectVersionId = randomUUID()
    // This exclusive directory remains as a permanent tombstone after deletion.
    await mkdir(objectPath(key))
    const file = await open(path,'wx')
    try {
      try {
        for await (const chunk of chunks) await file.writeFile(chunk)
      } finally { await file.close() }
      await writeFile(path+'.version',objectVersionId,{ flag:'wx' })
      return headObject({ objectKey:key })
    } catch (error) {
      await rm(path,{ force:true })
      throw error
    }
  }
  const adapter = {
    root:dir, bucket:'offline-1000000000', region:'ap-guangzhou',
    async initiateMultipartUpload({ objectKey }) {
      const uploadId = randomUUID()
      await mkdir(uploadPath({ objectKey,uploadId }))
      return { uploadId }
    },
    async signUploadPart(ref) {
      const path = uploadPath(ref)
      ensure((await stat(path)).isDirectory())
      return tickets.issue(ref,async body => {
        const temp = join(path,randomUUID())
        await writeFile(temp,body,{ flag:'wx' })
        await rename(temp,join(path,String(ref.partNumber)))
        return { etag:sha256(body) }
      })
    },
    uploadPart:tickets.redeem,
    async listParts(ref) {
      const path = uploadPath(ref)
      const numbers = (await readdir(path)).map(Number).filter(n => n>(ref.marker ?? 0)).sort((a,b)=>a-b)
      const parts = []
      for (const partNumber of numbers.slice(0,pageSize)) {
        const bytes = await readFile(join(path,String(partNumber)))
        parts.push({ partNumber,sizeBytes:bytes.length,etag:sha256(bytes) })
      }
      return { parts,nextMarker:numbers.length>pageSize ? parts.at(-1).partNumber : null }
    },
    async completeMultipartUpload(ref) {
      const { objectKey,parts } = ref
      const actual = await listAllParts(adapter,ref)
      ensure(actual.length && actual.length===parts.length)
      const injected = await faults.completeMultipartUpload?.(ref)
      if (injected) return assertCompletion(injected)
      async function* chunks() {
        for (const [index,part] of parts.entries()) {
          ensure(part.partNumber===index+1 && actual[index].partNumber===part.partNumber)
          const bytes = await readFile(join(uploadPath(ref),String(index+1)))
          ensure(bytes.length===part.sizeBytes && sha256(bytes)===part.etag)
          yield bytes
        }
      }
      const result = await publish(objectKey,chunks())
      await rm(uploadPath(ref),{ recursive:true,force:true })
      return assertCompletion({ ...result,etag:sha256(JSON.stringify(parts))+'-'+parts.length })
    },
    async abortMultipartUpload(ref) {
      await faults.abortMultipartUpload?.(ref)
      await rm(uploadPath(ref),{ recursive:true,force:true })
    },
    headObject,
    async getObjectRange(ref) {
      const head = await headObject(ref)
      const range = byteRange(ref.range,head.sizeBytes)
      const body = Buffer.alloc(ref.method==='HEAD' ? 0 : range.length)
      if (body.length) {
        const fd = await open(dataPath(ref.objectKey),'r')
        try {
          let offset = 0
          while (offset<body.length) {
            const { bytesRead } = await fd.read(body,offset,body.length-offset,range.start+offset)
            ensure(bytesRead>0)
            offset+=bytesRead
          }
        } finally { await fd.close() }
      }
      return { ...head,...range,body }
    },
    async putObject({ objectKey,body }) {
      ensure(Buffer.isBuffer(body) || body?.[Symbol.asyncIterator])
      return publish(objectKey,Buffer.isBuffer(body) ? [body] : body)
    },
    async deleteObject(ref) {
      objectVersion(ref.objectVersionId)
      await headObject(ref)
      await rm(dataPath(ref.objectKey))
    },
  }
  // Keep the original disk reader behind the capability even if callers
  // instrument or replace the public storage adapter methods later.
  if (!dir.startsWith('\\\\') && !dir.startsWith('//')) localReaders.set(adapter,Object.freeze({
    bucket:adapter.bucket,region:adapter.region,getObjectRange:adapter.getObjectRange,
    present({object_key:key,object_version_id:version,size_bytes:size}) {
      if (!lstatSync(dir).isDirectory() || !lstatSync(objectPath(key)).isDirectory()) return false
      const path=dataPath(key)
      const data=lstatSync(path),tag=lstatSync(path+'.version')
      return data.isFile() && data.nlink===1 &&
        data.size===size && tag.isFile() && tag.nlink===1 && tag.size<=1024 &&
        readFileSync(path+'.version','utf8')===version
    },
  }))
  return assertStorageAdapter(adapter)
}
