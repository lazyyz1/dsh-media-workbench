import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { loadConfig } from '../server/config.mjs'
import { createAuthorityClient, checkAuthority } from '../server/auth/authorization.mjs'

test('服务身份分离，缺失凭据不发裸请求，重定向、超时和异常回执一律关闭', async t => {
  const root = mkdtempSync(join(tmpdir(),'media-authority-'))
  const actor = { tenantId:'test-a', personId:'P-test', employmentEpoch:1, grantVersion:2 }
  const keys = new Map()
  let mode = 'valid', count = 0, redirects = 0
  const server = createServer(async (req,res) => {
    count++
    if (req.url !== '/check') redirects++
    const service = req.headers['x-office-service']
    let raw = ''
    for await (const data of req) raw += data
    if (!keys.has(service) || req.headers.authorization !== 'Bearer ' + keys.get(service) ||
      req.headers.cookie || req.headers.origin || JSON.parse(raw).grantVersion !== 2) {
      res.writeHead(401)
      return res.end()
    }
    if (mode === 'hang') return
    if (mode === 'redirect') res.writeHead(307,{ location:'/unexpected' })
    if (mode === 'unauthorized') res.writeHead(401)
    res.end(JSON.stringify(mode === 'bad' ? { status:'VALID', extra:1 } :
      { status:mode === 'invalid' ? 'INVALID' : 'VALID' }))
  })
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(async () => {
    await new Promise(resolve => { server.close(resolve); server.closeAllConnections() })
    rmSync(root,{recursive:true,force:true})
  })
  const url = 'http://127.0.0.1:' + server.address().port + '/check'
  const check = (client, timeout) => checkAuthority(client,actor,'dossier.sync',timeout)
  const missing = createAuthorityClient({authorityUrl:url},'media-api')
  await assert.rejects(check(missing),{status:503})
  assert.equal(count,0)
  assert.throws(() => loadConfig({MEDIA_API_AUTHORITY_FILE:'a',MEDIA_WORKER_AUTHORITY_FILE:'b'}))
  for (const name of ['api','worker']) {
    const service = 'media-' + name
    const file = join(root,name)
    keys.set(service,randomBytes(32).toString('base64url'))
    writeFileSync(file,keys.get(service),{mode:0o600})
    const config = loadConfig({MEDIA_AUTHORITY_URL:url,['MEDIA_' + name.toUpperCase() + '_AUTHORITY_FILE']:file})
    const client = createAuthorityClient(config,service)
    mode = 'valid'
    assert.equal(await check(client),true)
    mode = 'invalid'
    assert.equal(await check(client),false)
    for (mode of ['bad','redirect','unauthorized','hang'])
      await assert.rejects(check(client,mode === 'hang' ? 80 : 2000),{status:503})
    assert.equal(redirects,0)
  }
})
