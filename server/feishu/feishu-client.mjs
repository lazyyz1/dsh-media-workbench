import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { requirePng } from './rasterizer.mjs'

export class FeishuClientError extends Error {
  name = 'FeishuClientError'
  constructor(message, definitelyNotSent = false) {
    super(message)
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
  if (result?.code === 0) result = result.data
  if (!result || typeof result !== 'object' || result.ok === false || result.code != null)
    throw new FeishuClientError('Unconfirmed Feishu response')
  return result
}

function dossierClient(transport) {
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
  const wiki = space => '/wiki/v2/spaces/' + id(space) + '/nodes'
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
      const revision = await readRevision(key)
      const blocks = await pages(doc(key) + '/blocks', { document_revision_id: revision, page_size: 500 })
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
    async create(space, parent, title) {
      return (await request('POST',wiki(space),{},{
        parent_node_token: id(parent), obj_type: 'docx', node_type: 'origin', title })).node
    },
    comments: key => pages('/drive/v1/files/' + id(key) + '/comments',{ file_type: 'docx', need_relation: true }),
    addComment: (key, block, text) => request('POST','/drive/v1/files/' + id(key) + '/new_comments',{},{
      file_type: 'docx', anchor: { block_id: id(block) }, reply_elements: [{ type: 'text', text }] }),
    appendRich: (key, revision, token, { childrenId, descendants, index }) =>
      request('POST',doc(key) + '/blocks/' + id(key) + '/descendant', rev(revision,token),
        { children_id: childrenId, descendants, index }),
    batchUpdate: (key, revision, token, requests) =>
      request('PATCH',doc(key) + '/blocks/batch_update',rev(revision,token),{ requests }),
    async uploadImage(block, bytes) {
      requirePng(bytes)
      const data = await request('POST','/drive/v1/medias/upload_all',{},{
        file_name: 'dossier.png', parent_type: 'docx_image', parent_node: id(block), size: String(bytes.length) },bytes)
      if (!data.file_token) throw new FeishuClientError('Image upload not confirmed')
      return data.file_token
    },
    replaceImage: (key, block, revision, token, { fileToken, width, height }) =>
      request('PATCH',doc(key) + '/blocks/' + id(block),rev(revision,token),
        { replace_image: { token: id(fileToken), width, height } }),
  })
}

// The deployment supplies the trusted HTTPS origin. No production host is embedded.
export function createFeishuOpenApiClient({ appId, appSecret, fetchImpl = globalThis.fetch,
  origin = process.env.MEDIA_FEISHU_API_ORIGIN }) {
  if (!appId || !appSecret) invalid()
  if (!origin && fetchImpl !== globalThis.fetch) origin = 'https://example.invalid'
  if (URL.parse(origin)?.origin !== origin || !origin?.startsWith('https://')) invalid()
  async function send(path, options) {
    const response = await fetchImpl(origin + path, { ...options, redirect: 'error', signal: AbortSignal.timeout(20000) })
    if (!response.ok) throw new FeishuClientError('Feishu HTTP failure',
      response.status >= 400 && response.status < 500 && response.status !== 408)
    const data = await response.json()
    if (data?.code !== 0) throw new FeishuClientError('Feishu API rejected request', data?.code === 99992402)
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
  })
}

export function createLarkCliFeishuClient({ cliPath = process.platform === 'win32' ? 'lark-cli.cmd' : 'lark-cli',
  identity = 'user', execFileImpl = promisify(execFile), tempRoot = tmpdir() } = {}) {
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
  })
}
