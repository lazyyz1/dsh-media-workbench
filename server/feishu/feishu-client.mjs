import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { requirePng } from './rasterizer.mjs'

import { setTimeout as delay } from 'node:timers/promises'
import { AsyncLocalStorage } from 'node:async_hooks'
import { inspectDoc } from './document-state.mjs'
import { assertPayloadWritable,assertWritable,ProtectedResourceError,resolveTableTarget,spaceId } from './kb-targets.mjs'

const guards = new AsyncLocalStorage()
export const guardedWrites = (check,fn) => guards.run(check,fn)

export function createWriteScheduler({ now = Date.now,sleep = delay,interval = 334,appInterval = 100 } = {}) {
  const tails = new Map(), starts = new Map()
  let gate = Promise.resolve(), appStart = -Infinity
  return async (key,fn) => {
    const task = (tails.get(key) ?? Promise.resolve()).then(async () => {
      const slot = gate.then(async () => {
        const wait = Math.max(appStart+appInterval,(starts.get(key) ?? -Infinity)+interval)-now()
        if (wait > 0) await sleep(wait)
        appStart = now()
        starts.set(key,appStart)
        for (const [k,time] of starts) if (time+interval <= appStart) starts.delete(k)
      })
      gate = slot.catch(() => {})
      await slot
      return fn()
    })
    const tail = task.catch(() => {})
    tails.set(key,tail)
    try { return await task } finally { if (tails.get(key) === tail) tails.delete(key) }
  }
}
const processQueue = createWriteScheduler()

function rejection(status,code) {
  const kind = status >= 500 ? 'server' : code === 1254291 ? 'write_conflict'
    : status === 429 || [99991400,99991401,99991402,99992402,1254290].includes(code) ? 'rate_limit'
    : [401,403].includes(status) || [99991672,99991679,1254302].includes(code) ? 'access_denied'
    : 'business'
  const error = new FeishuClientError('Feishu request rejected',kind !== 'server' && status !== 408)
  return Object.assign(error,{ kind,httpStatus: status,code })
}
export class FeishuClientError extends Error {
  name = 'FeishuClientError'
  constructor(message, definitelyNotSent = false) {
    super(message)
    this.kind = definitelyNotSent ? 'not_sent' : 'network_unknown'
    this.definitelyNotSent = definitelyNotSent
  }
}
const invalid = () => { throw new FeishuClientError('Invalid Feishu request', true) }
function id(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,160}$/.test(value)) invalid()
  return value
}
function classify(error) {
  if (error instanceof FeishuClientError) return error
  const code = error?.cause?.code ?? error?.code
  return new FeishuClientError('Feishu transport failed',
    ['ECONNREFUSED','ENOTFOUND','ENOENT','EACCES','EPERM','EINVAL',10].includes(code))
}
function unwrap(result) {
  if (result?.ok === true) result = result.data
  if (result?.code && result.code !== 0) throw rejection(200,result.code)
  if (result?.code === 0) result = result.data
  if (!result || typeof result !== 'object' || result.ok === false || result.code != null)
    throw new FeishuClientError('Unconfirmed Feishu response')
  return result
}

function dossierClient(transport,{ db,scheduler = processQueue,isolation }) {
  const images = new Map()
  const imageOwner = (key,block) => {
    if (!key || !images.get(key)?.has(block)) throw new ProtectedResourceError()
  }
  async function write(key,ids,fn) {
    assertWritable(db,...ids)
    assertPayloadWritable(db,ids)
    return scheduler(key,async () => {
      await guards.getStore()?.()
      assertWritable(db,...ids)
      assertPayloadWritable(db,ids)
      return fn()
    })
  }
  const tablePath = target => '/bitable/v1/apps/'+id(target.baseToken)+'/tables/'+id(target.tableId)
  function recordWrite(target,fields,recordId,token) {
    const { baseToken,tableId,targetId } = target
    const spec = resolveTableTarget(targetId,isolation)
    fields = structuredClone(fields)
    if (!['03','06'].includes(targetId) || baseToken !== spec.baseToken || tableId !== spec.tableId ||
      Object.keys(fields).some(k => !spec.fields.includes(k) || k === '投放复盘备注')) throw new ProtectedResourceError()
    assertPayloadWritable(db,fields)
    return write('table:'+tableId,[baseToken,tableId,recordId ?? '',...Object.values(fields).filter(v => typeof v === 'string')],
      async () => (await request(recordId ? 'PUT' : 'POST',tablePath(spec)+'/records'+(recordId ? '/'+recordId : ''),
        recordId ? {} : { client_token: id(token) },{ fields })).record)
  }

  const request = async (method, path, params = {}, body, file) => {
    try { return await transport(method, '/open-apis' + path, params, body, file) }
    catch (error) { throw classify(error) }
  }
  async function pages(path, params = {}) {
    const items = []
    const seen = new Set()
    let cursor
    do {
      const page = await request('GET',path,{ page_size: 50, ...params, ...cursor && { page_token: cursor } })
      if (typeof page.has_more !== 'boolean' || !(Array.isArray(page.items) || page.items == null && !page.has_more))
        throw new FeishuClientError('Incomplete page')
      items.push(...page.items ?? [])
      cursor = page.has_more ? page.page_token : null
      if (page.has_more && (typeof cursor !== 'string' || !cursor || seen.has(cursor) || seen.size >= 1000))
        throw new FeishuClientError('Invalid pagination')
      seen.add(cursor)
    } while (cursor)
    return items
  }
  const doc = key => '/docx/v1/documents/' + id(key)
  const wiki = space => '/wiki/v2/spaces/' + spaceId(space) + '/nodes'
  const rev = (revision, token) => {
    if (!Number.isSafeInteger(revision) || revision < 1) invalid()
    return { document_revision_id: revision, client_token: id(token) }
  }
  async function readRevision(key) {
    const { document } = await request('GET',doc(key))
    if (document?.document_id !== key || !Number.isSafeInteger(document.revision_id) || document.revision_id < 1)
      throw new FeishuClientError('Invalid revision')
    return document.revision_id
  }
  return Object.freeze({
    readRevision,
    async readDoc(key) {
      images.delete(key)
      const revision = await readRevision(key)
      const blocks = await pages(doc(key) + '/blocks', { document_revision_id: revision, page_size: 500 })
      inspectDoc({ revision,blocks },key,revision)
      images.set(key,new Set(blocks.filter(b => b.block_type === 27 && b.image).map(b => b.block_id)))
      return { revision, blocks }
    },
    async canEdit(key) {
      const data = await request('GET','/drive/v1/permissions/' + id(key) + '/members/auth',{ type: 'docx', action: 'edit' })
      return data.auth_result === true
    },
    async documentUrl(key) {
      const { metas } = await request('POST','/drive/v1/metas/batch_query',{},{
        request_docs: [{ doc_type: 'docx', doc_token: id(key) }], with_url: true })
      const url = URL.parse(metas?.find(row => row.doc_token === key)?.url)
      if (!url || url.protocol !== 'https:' || url.username || url.password) invalid()
      return url.href
    },
    async node(token) {
      return (await request('GET','/wiki/v2/spaces/get_node',{ token: id(token) })).node
    },
    children: (space, parent) => pages(wiki(space),{ parent_node_token: id(parent) }),
    async create(space,parent,title) {
      return write('node:'+parent,[parent,title],async () => (await request('POST',wiki(space),{},{
        parent_node_token: id(parent),obj_type: 'docx',node_type: 'origin',title })).node)
    },
    async rename(space,node,title) {
      return write('node:'+node,[node,title],() => request('PUT',wiki(space)+'/'+id(node)+'/update_title',{},{ title }))
    },
    comments: key => pages('/drive/v1/files/' + id(key) + '/comments',{ file_type: 'docx', need_relation: true }),
    async addComment(key,block,text) {
      return write('doc:'+key,[key,block,text],() => request('POST','/drive/v1/files/'+id(key)+'/new_comments',{},{
        file_type: 'docx',anchor: { block_id: id(block) },reply_elements: [{ type: 'text',text }] }))
    },
    async appendRich(key,revision,token,{ childrenId,descendants,index }) {
      descendants = structuredClone(descendants)
      childrenId = [...childrenId]
      return write('doc:'+key,[key,...childrenId,...descendants.map(x => x.block_id)],() => {
        assertPayloadWritable(db,descendants)
        if (descendants.length > 100) invalid()
        return request('POST',doc(key)+'/blocks/'+id(key)+'/descendant',rev(revision,token),
          { children_id: childrenId,descendants,index })
      })
    },
    async batchUpdate(key,revision,token,requests) {
      requests = structuredClone(requests)
      return write('doc:'+key,[key,...requests.map(x => x.block_id)],() => {
        assertPayloadWritable(db,requests)
        for (const item of requests) {
          if (Object.keys(item).some(k => !['block_id','update_text_elements','update_text_style','update_callout'].includes(k))) invalid()
          if (item.update_callout && (Object.keys(item).length!==2 ||
            Object.keys(item.update_callout).some(k => !['background_color','border_color','emoji_id'].includes(k)))) invalid()
        }
        return request('PATCH',doc(key)+'/blocks/batch_update',rev(revision,token),{ requests })
      })
    },
    async uploadImage(block,bytes,key) {
      return write('doc:'+key,[key,block],async () => {
        imageOwner(key,block)
        requirePng(bytes)
        const data = await request('POST','/drive/v1/medias/upload_all',{},{
          file_name: 'dossier.png',parent_type: 'docx_image',parent_node: id(block),size: String(bytes.length) },bytes)
        if (!data.file_token) throw new FeishuClientError('Image upload not confirmed')
        return data.file_token
      })
    },
    async replaceImage(key,block,revision,token,{ fileToken,width,height }) {
      return write('doc:'+key,[key,block],() => {
        imageOwner(key,block)
        return request('PATCH',doc(key)+'/blocks/'+id(block),rev(revision,token),
          { replace_image: { token: id(fileToken),width,height } })
      })
    },
    listFields: target => pages(tablePath(target)+'/fields'),
    listRecords: target => pages(tablePath(target)+'/records'),
    async createRecord(target,fields,token) {
      return recordWrite(target,fields,null,token)
    },
    async updateRecord(target,recordId,fields) {
      return recordWrite(target,fields,id(recordId))
    },
  })
}

// The deployment supplies the trusted HTTPS origin. No production host is embedded.
export function createFeishuOpenApiClient({ appId, appSecret, db,scheduler,isolation,fetchImpl = globalThis.fetch,
  origin = process.env.MEDIA_FEISHU_API_ORIGIN }) {
  if (!appId || !appSecret) invalid()
  if (!origin && fetchImpl !== globalThis.fetch) origin = 'https://example.invalid'
  if (URL.parse(origin)?.origin !== origin || !origin?.startsWith('https://')) invalid()
  async function send(path, options) {
    const response = await fetchImpl(origin + path, { ...options, redirect: 'error', signal: AbortSignal.timeout(20000) })
    let data
    try { data = await response.json() } catch {
      if (response.ok) throw new FeishuClientError('Malformed Feishu response')
    }
    if (!response.ok || data?.code !== 0) {
      if (response.ok && !Number.isInteger(data?.code)) throw new FeishuClientError('Malformed Feishu response')
      throw rejection(response.status,data?.code)
    }
    return data
  }
  let token, expires = 0
  return dossierClient(async (method,path,params,body,file) => {
    if (!token || expires <= Date.now()) {
      try {
        const auth = await send('/open-apis/auth/v3/tenant_access_token/internal',{
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ app_id: appId, app_secret: appSecret }) })
        token = auth.tenant_access_token
        if (!token) invalid()
        expires = Date.now() + Math.max(0,Number(auth.expire ?? 0) - 60)*1000
      } catch { throw new FeishuClientError('Feishu authentication failed',true) }
    }
    const headers = { authorization: 'Bearer ' + token }
    let payload
    if (file) {
      payload = new FormData()
      for (const [name,value] of Object.entries(body)) payload.set(name,value)
      payload.set('file',new Blob([file], { type: 'image/png' }),body.file_name)
    } else if (body) {
      headers['content-type'] = 'application/json'
      payload = JSON.stringify(body)
    }
    const query = new URLSearchParams(params).toString()
    return unwrap(await send(path + (query ? '?' + query : ''),{ method, headers, body: payload }))
  },{ db,scheduler,isolation })
}

export function createLarkCliFeishuClient({ cliPath = process.platform === 'win32' ? 'lark-cli.cmd' : 'lark-cli',
  identity = 'user',db,scheduler,isolation, execFileImpl = promisify(execFile), tempRoot = tmpdir() } = {}) {
  if (!['user','bot'].includes(identity) || !/^[\w .:\\/-]+$/.test(cliPath)) invalid()
  return dossierClient(async (method,path,params,body,file) => {
    const cwd = mkdtempSync(join(tempRoot,'media-cli-'))
    try {
      const args = ['api',method,path,'--as',identity,'--format','json']
      for (const [key, value] of [['params',params],['data',body]]) {
        if (!value || !Object.keys(value).length) continue
        writeFileSync(join(cwd,key + '.json'),JSON.stringify(value),{ mode: 0o600 })
        args.push('--' + key,'@' + key + '.json')
      }
      if (file) {
        writeFileSync(join(cwd,'dossier.png'),file,{ mode: 0o600 })
        args.push('--file','file=dossier.png')
      }
      // cmd shims cannot be launched directly by Node on Windows. All dynamic JSON stays in files.
      const shim = process.platform === 'win32' && /\.cmd$/i.test(cliPath)
      if (shim && !args.every(s => /^[a-zA-Z0-9_@./=-]+$/.test(s))) invalid()
      const { stdout } = await execFileImpl(shim ? process.env.ComSpec : cliPath,
        shim ? ['/d','/s','/c','""' + cliPath + '" ' + args.join(' ') + '"'] : args,
        { cwd, windowsHide: true, windowsVerbatimArguments: shim, timeout: 30000, maxBuffer: 16*1024*1024 })
      return unwrap(JSON.parse(stdout))
    } finally { rmSync(cwd,{ recursive: true, force: true, maxRetries: 3 }) }
  },{ db,scheduler,isolation })
}
