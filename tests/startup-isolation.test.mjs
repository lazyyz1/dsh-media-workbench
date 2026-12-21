import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import net from 'node:net'
import http from 'node:http'
import https from 'node:https'
import timers from 'node:timers'
import fs from 'node:fs'
import sqlite from 'node:sqlite'
import { setup, listen } from './support/office.mjs'
import { syncBuiltinESMExports } from 'node:module'
import { loadConfig } from '../server/config.mjs'

test('导入、连续三次 apply 和 Worker 生命周期均不监听、不迁移、不请求、不启动消费者', async t => {
  const calls = []
  const deny = key => () => { calls.push(key); throw new Error('Forbidden startup action: ' + key) }
  for (const [target, keys] of [
    [sqlite, ['DatabaseSync']],
    [net.Server.prototype, ['listen']], [net.Socket.prototype, ['connect']],
    [globalThis, ['fetch', 'setInterval', 'setTimeout']], [timers, ['setInterval', 'setTimeout']],
    [http, ['request', 'get']], [https, ['request', 'get']],
    [fs, ['writeFile', 'writeFileSync', 'unlinkSync', 'rmSync']], [fs.promises, ['writeFile', 'rm']],
  ]) for (const key of keys) t.mock.method(target, key, deny(key))
  syncBuiltinESMExports()
  try {
    const ctx = new Proxy({ db: { migrate: deny('migration') }, database: { migrate: deny('migration') },
      queue: { consume: deny('consumer') } }, { set: deny('registration') })
    const { apply, pluginMeta } = await import('../index.mjs?isolation')
    for (let i = 0; i < 3; i++) assert.equal(await apply(ctx, {}), pluginMeta)
    await import('../server/api.mjs?isolation')
    await import('../server/db/migrate.mjs?isolation')
    await import('../scripts/verify-feishu-v2-live.mjs?isolation')
    const { createMediaWorker } = await import('../worker/index.mjs?isolation')
    const worker = createMediaWorker(loadConfig({}))
    assert.equal(worker.status().running, false)
    const idle = { running: true, state: 'idle', activeJobs: 0, consumers: 0 }
    assert.deepEqual(await worker.start(), idle)
    assert.deepEqual(await worker.start(), idle)
    assert.equal((await worker.stop()).running, false)
    assert.equal((await worker.stop()).state, 'stopped')
    assert.deepEqual(calls, [])
  } finally {
    t.mock.restoreAll()
    syncBuiltinESMExports()
  }
})

const disabled = { storage: false, asr: false, ai: false, feishu: false }
const flags = { MEDIA_STORAGE_ENABLED: 'true', MEDIA_ASR_ENABLED: 'true', MEDIA_AI_ENABLED: 'true', MEDIA_FEISHU_ENABLED: 'true' }

test('缺密和未显式启用均关闭，非法开关、端口和公网监听均拒绝', () => {
  assert.deepEqual(loadConfig({}), { host: '127.0.0.1', port: 3460, capabilities: disabled })
  assert.deepEqual(loadConfig({ ...flags, MEDIA_FEISHU_APP_ID: 'test-only-app', MEDIA_AI_API_KEY: ' ' }).capabilities, disabled)
  assert.deepEqual(loadConfig({ MEDIA_AI_API_KEY: 'test-only-key' }).capabilities, disabled)
  for (const port of [-1, '1.2', '12x', '', 65536, NaN]) assert.throws(() => loadConfig({ MEDIA_PORT: port }))
  assert.throws(() => loadConfig({ MEDIA_HOST: '0.0.0.0' }))
  assert.throws(() => loadConfig({ MEDIA_ASR_ENABLED: 'yes' }))
})

test('回环 HTTP 探针无密钥，两类路由均拒绝伪造身份和未认证请求', async t => {
  const { createMediaApiServer } = await import('../server/api.mjs')
  assert.throws(() => createMediaApiServer({ host: '0.0.0.0' }))
  const config = loadConfig({ ...flags, MEDIA_PORT: '0', MEDIA_AI_API_KEY: 'test-only-api-key' })
  const server = createMediaApiServer({ ...config, secret: 'test-only-extra' })
  assert.equal(server.listening, false)
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections() }))
  server.start()
  await once(server, 'listening')
  assert.equal(server.address().address, '127.0.0.1')
  const origin = 'http://127.0.0.1:' + server.address().port
  for (const path of ['/healthz', '/readyz']) {
    const response = await fetch(origin + path)
    assert.equal(response.status, 200)
    const body = await response.text()
    assert.doesNotMatch(body, /test-only|secret|key/i)
    assert.deepEqual(JSON.parse(body), { service: 'media-api', mode: 'skeleton',
      status: path === '/readyz' ? 'ready' : 'ok', capabilities: { ...disabled, ai: true } })
  }
  for (const prefix of ['/media/api/v1', '/internal/media/v1']) {
    for (const method of ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'HEAD', 'OPTIONS']) {
      for (const suffix of ['', '/', '/videos/TEST-DEMO-001?role=boss', '/healthz']) {
        const headers = suffix ? { 'x-role': 'boss', 'x-service-token': 'test-only', authorization: 'Bearer test-only',
          cookie: 'role=boss', 'x-user-id': 'test-only' } : {}
        assert.equal((await fetch(origin + prefix + suffix, { method, headers })).status, 401)
      }
    }
  }
  assert.equal((await fetch(origin + '/other')).status, 404)
})

test('就绪探针实查迁移、密钥、目录和撤权表，存活探针不泄漏配置', async t => {
  const { db, config } = setup(t)
  for (const options of [{ ...config, stateDir: 'test-missing-dir' }, { port: 0 }, config]) {
    const call = await listen(t, options, { db })
    assert.equal((await call('/readyz')).status, options === config ? 200 : 503)
    const live = await call('/healthz')
    assert.equal(live.status, 200)
    assert.doesNotMatch(JSON.stringify(live.body), /key|dir|path|test-|secret/i)
    if (options === config) {
      db.exec('UPDATE schema_migrations SET version=0 WHERE version=1')
      assert.equal((await call('/readyz')).status, 503)
      db.exec('UPDATE schema_migrations SET version=1 WHERE version=0; DROP TABLE media_revocation_receipts')
      assert.equal((await call('/readyz')).status, 503)
    }
  }
  const missing = 'test-missing-db.sqlite'
  const call = await listen(t, { ...config, dbPath: missing })
  assert.equal((await call('/readyz')).status, 503)
  assert.equal(fs.existsSync(missing), false)
})
