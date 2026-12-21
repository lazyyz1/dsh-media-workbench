import test from 'node:test'
import assert from 'node:assert/strict'
import { setup, listen } from './support/office.mjs'
import { paths, sha256, AuthorityCheckRequestV1, AuthorityCheckResultV1 } from '../shared/contracts/office-identity-v1.mjs'
import { createOfficeVerifier } from '../server/auth/office-verifier.mjs'
import { exchangeSession, applyEmploymentRevocation } from '../server/auth/session-service.mjs'
import { requireAuthorized } from '../server/auth/authorization.mjs'
import { loadConfig } from '../server/config.mjs'

test('密钥分区、原始字节、算法、签发方、受众、路径、时间、员工与重放', t => {
  const ctx = setup(t)
  const { db, config, signed, gateway, event } = ctx
  assert.throws(() => createOfficeVerifier({ ...config, trustedEventKeys: { other: gateway.publicKey } }))
  const proof = signed()
  const [header, ...rest] = proof.jws.split('.')
  const bad = [signed(undefined, {}, {}, event), signed(undefined, { pluginRoles: [] }),
    signed(undefined, { role: 'boss' }), signed(undefined, { employmentStatus: 'revoked' }),
    signed(undefined, { employmentEpoch: -1 }), signed(undefined, { pluginRoles: ['boss'] }),
    { ...proof, rawBody: Buffer.concat([proof.rawBody, Buffer.from(' ')]) },
    { ...proof, jws: [Buffer.from('{"alg":"none","kid":"first"}').toString('base64url'), ...rest].join('.') },
    ...[{ iss: 'other' }, { aud: 'dsh-media-events' }, { sub: 'other' }, { tenantId: 'other' },
      { pluginId: 'other' }, { path: paths.grant }, { method: 'GET' }, { exp: 1 }, { iat: 0 },
      { jti: '' }, { grantVersion: 5 }, { sessionId: 'other' }].map(o => signed(undefined, {}, o))]
  for (const req of bad) assert.throws(() => exchangeSession(req, ctx), { status: 401 })
  assert.throws(() => applyEmploymentRevocation(signed(paths.revoke, {}, {}, gateway), ctx), { status: 401 })
  assert.throws(() => AuthorityCheckResultV1({ status: 'VALID', extra: true }))
  assert.throws(() => AuthorityCheckRequestV1({ action: 'read' }))
  assert.ok(header)
  const { token, expiresAt } = exchangeSession(proof, ctx)
  assert.ok(expiresAt <= Date.now() + 60000)
  assert.throws(() => exchangeSession(proof, ctx), /REPLAY/)
  const row = db.prepare('SELECT * FROM media_sessions').get()
  assert.equal(row.token_hash, sha256(token))
  assert.ok(!JSON.stringify(row).includes(token))
})

test('网关到业务回环验签、来源、版本、审计与幂等写入', async t => {
  const ctx = setup(t)
  const { db, config, signed, grants } = ctx
  let status = 'UNAVAILABLE'
  const call = await listen(t, config, { db, authorityClient: { async checkAuthorization() { return { status } } } })
  const path = '/media/api/v1/videos/TEST-DEMO-001/'
  const me = '/media/api/v1/me'
  const request = signed()
  const options = { method: 'POST', body: request.rawBody, headers: { 'x-office-assertion': request.jws } }
  for (const endpoint of Object.values(paths)) assert.equal((await call(endpoint, { method: 'POST' })).status, 401)
  const response = await call(paths.exchange, options)
  assert.equal(response.status, 200)
  assert.equal((await call(paths.exchange, options)).status, 401)
  const authorization = 'Bearer ' + response.body.token
  const get = { headers: { authorization } }
  assert.equal((await call(me, get)).status, 403)
  grants()
  assert.equal((await call(me, get)).body.canViewFunds, true)
  for (const key of ['x-user-id','cookie','x-role','x-media-role','x-office-assertion','x-forwarded-for'])
    assert.equal((await call(me, { headers: { authorization, [key]: 'test' } })).status, 401)
  const post = (extra = {}, version = 1) => call(path + 'dossier/sync', { method: 'POST', body: JSON.stringify({ version }),
    headers: { authorization, origin: config.officeOrigin, 'x-csrf-token': sha256(authorization), 'idempotency-key': 'one', ...extra } })
  assert.deepEqual(await post(), { status: 503, body: { error: 'SERVICE_UNAVAILABLE' } })
  status = 'VALID'
  assert.equal((await post({ origin: 'https://other.example.invalid' })).status, 403)
  assert.equal((await post({ 'x-csrf-token': 'invalid' })).status, 403)
  assert.equal((await post({}, 2)).status, 409)
  const job = await post()
  assert.equal(job.status, 202)
  assert.deepEqual(await post(), job)
  assert.equal((await post({}, 3)).status, 409)
  assert.equal(db.prepare('SELECT count(*) n FROM outbox_jobs').get().n, 1)
  assert.equal(db.prepare("SELECT count(*) n FROM media_audit_events WHERE action='dossier.sync'").get().n, 1)
  status = 'INVALID'
  assert.equal((await post()).status, 403)
  assert.equal((await call(me, get)).status, 401)
})

test('项目、账号和对象隔离，拍剪与管理员不可见资金，拒绝跨租户', async t => {
  const ctx = setup(t)
  const { db, config, grants, signed } = ctx
  const call = await listen(t, config, { db })
  const get = (token, path = 'videos/TEST-DEMO-001/summary') => call('/media/api/v1/' + path, { headers: { authorization: 'Bearer ' + token } })
  const { token } = exchangeSession(signed(), ctx)
  grants('shooter')
  for (const role of ['editor','shooter','admin']) {
    db.prepare('UPDATE media_role_grants SET role=?').run(role)
    assert.equal((await get(token, 'me')).body.canViewFunds, false)
    assert.deepEqual((await get(token)).body, { videoId: 'TEST-DEMO-001', version: 1, totalPlays: 0 })
  }
  const other = exchangeSession(signed(undefined, { tenantId: 'test-b' }), ctx)
  assert.equal((await get(other.token)).status, 404)
  for (const field of ['account_id','project_id','business_line']) {
    db.exec(`UPDATE videos SET ${field}='other'`)
    assert.equal((await get(token)).status, 403)
    db.prepare(`UPDATE videos SET ${field}=?`).run({ account_id: 'account', project_id: 'project', business_line: 'line' }[field])
  }
  db.exec('UPDATE media_sessions SET expires_at=0')
  assert.equal((await get(token)).status, 401)
})

test('敏感复核无客户端、异常、畸形响应与在途撤权均关闭', async t => {
  const ctx = setup(t)
  const { token } = exchangeSession(ctx.signed(), ctx)
  const req = { headers: { authorization: 'Bearer ' + token } }
  const run = authorityClient => requireAuthorized(req, { db: ctx.db, action: 'dossier.sync', sensitive: true, authorityClient })
  for (const client of [undefined, { checkAuthorization() { throw new Error() } }, { checkAuthorization: () => ({ status: 'valid' }) }])
    await assert.rejects(run(client), { status: 503 })
  await assert.rejects(run({ checkAuthorization() {
    applyEmploymentRevocation(ctx.signed(paths.revoke), ctx)
    return { status: 'VALID' }
  } }), { status: 401 })
})

test('只解析显式配置，公钥配置可用且拒绝非法地址', t => {
  const ctx = setup(t)
  const keys = pair => JSON.stringify({ test: pair.publicKey.export({ type: 'spki', format: 'pem' }) })
  const config = loadConfig({ MEDIA_DB_PATH: 'test.sqlite', MEDIA_STATE_DIR: '.', MEDIA_AUTHORITY_URL: 'https://example.invalid/check',
    MEDIA_TRUSTED_EXCHANGE_KEYS_JSON: keys(ctx.gateway), MEDIA_TRUSTED_EVENT_KEYS_JSON: keys(ctx.event),
    MEDIA_FEISHU_SPACE_ID: '1000000000000000001', MEDIA_FEISHU_PARENT_NODE_TOKEN: 'test-parent' })
  assert.ok(createOfficeVerifier(config))
  assert.throws(() => loadConfig({ MEDIA_FEISHU_SPACE_ID: 'test-space' }))
  assert.equal(config.feishuSpaceId, '1000000000000000001')
  assert.throws(() => loadConfig({ MEDIA_AUTHORITY_URL: 'http://example.invalid' }))
  assert.throws(() => loadConfig({ MEDIA_TRUSTED_EVENT_KEYS_JSON: '[]' }))
})

test('本地授权逐次核对任期、准入、业务版本与公司会话版本', async t => {
  const ctx = setup(t)
  const { token } = exchangeSession(ctx.signed(),ctx)
  const request = { headers: { authorization: 'Bearer ' + token } }
  const check = () => requireAuthorized(request,{ db: ctx.db, action: 'media.read' })
  assert.equal((await check()).personId,'P-test')
  for (const field of ['employment_epoch','grant_version','authz_version','session_version']) {
    ctx.db.exec('UPDATE media_principals SET ' + field + '=2')
    await assert.rejects(check(),{ status: 401 })
    ctx.db.exec('UPDATE media_principals SET ' + field + '=1')
  }
  ctx.db.exec("UPDATE media_principals SET plugin_roles='[]'")
  await assert.rejects(check(),{ status: 401 })
})

test('敏感接口在权威未配置时返回 503，不生成任务', async t => {
  const ctx = setup(t)
  const call = await listen(t,ctx.config,{ db: ctx.db })
  const authorization = 'Bearer ' + exchangeSession(ctx.signed(),ctx).token
  ctx.grants()
  const result = await call('/media/api/v1/videos/TEST-DEMO-001/dossier/sync',{ method: 'POST',
    headers: { authorization, origin: ctx.config.officeOrigin, 'x-csrf-token': sha256(authorization),
      'idempotency-key': 'test' },body: '{"version":1}' })
  assert.deepEqual(result,{ status: 503, body: { error: 'SERVICE_UNAVAILABLE' } })
  assert.equal(ctx.db.prepare('SELECT count(*) n FROM outbox_jobs').get().n,0)
})
