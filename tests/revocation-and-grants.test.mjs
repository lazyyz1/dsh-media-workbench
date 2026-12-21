import { directories,FULL } from '../server/feishu/kb-targets.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { setup, listen } from './support/office.mjs'
import { paths } from '../shared/contracts/office-identity-v1.mjs'
import { exchangeSession, applyEmploymentRevocation, applyGrantChange } from '../server/auth/session-service.mjs'
import { localSession } from '../server/auth/authorization.mjs'

test('撤权同事务取消任务、失效授权、重复投递与迟到事件', t => {
  const ctx = setup(t)
  const { db, signed, grants } = ctx
  const login = fields => exchangeSession(signed(paths.exchange, fields), ctx)
  login()
  login()
  grants()
  db.exec("INSERT INTO outbox_jobs VALUES('test-a','P-test',1,1,1,'job','TEST-DEMO-001',1,'dossier.sync','key','hash','pending',0)")
  const revoke = fields => applyEmploymentRevocation(signed(paths.revoke, fields), ctx)
  const eventId = 'test-end'
  const receipt = revoke({ eventId })
  assert.deepEqual(receipt, { eventId, employmentEpoch: 1, status: 'applied', revokedSessions: 2, cancelledJobs: 1, invalidatedGrants: 2 })
  assert.deepEqual(revoke({ eventId }), receipt)
  assert.throws(() => revoke({ eventId, reason: 'changed' }), { status: 409 })
  assert.throws(() => login(), { status: 403 })
  const next = login({ employmentEpoch: 2 })
  grants()
  assert.equal(revoke({}).status, 'ignored_stale_epoch')
  assert.equal(db.prepare("SELECT count(*) n FROM media_audit_events WHERE status='ignored_stale_epoch'").get().n, 1)
  assert.equal(db.prepare('SELECT count(*) n FROM media_role_grants WHERE revoked_at IS NULL').get().n, 1)
  assert.equal(localSession({ headers: { authorization: 'Bearer ' + next.token } }, db).employmentEpoch, 2)
  assert.throws(() => login({ employmentEpoch: 1, grantVersion: 10 }), { status: 403 })
})

test('先离职后换票、乱序调岗、岗位移除及版本冲突', t => {
  const ctx = setup(t)
  const { signed, db } = ctx
  applyEmploymentRevocation(signed(paths.revoke, { personId: 'P-other' }), ctx)
  assert.throws(() => exchangeSession(signed(undefined, { personId: 'P-other' }), ctx), { status: 403 })
  const session = exchangeSession(signed(), ctx)
  const change = fields => applyGrantChange(signed(paths.grant, fields), ctx)
  const event = { eventId: 'test-change', grantVersion: 4 }
  const result = change(event)
  assert.equal(result.revokedSessions, 1)
  assert.deepEqual(change(event), result)
  const late = { eventId: 'late-grant', grantVersion: 3, roles: ['board_reader'] }
  const ignored = change(late)
  assert.deepEqual(ignored, { eventId: late.eventId, employmentEpoch: 1, status: 'ignored_stale_grant' })
  assert.deepEqual(change(late), ignored)
  assert.deepEqual({ ...db.prepare('SELECT grant_version,plugin_roles FROM media_principals WHERE person_id=?').get('P-test') },
    { grant_version: 4, plugin_roles: '[]' })
  assert.throws(() => change({ ...late, roles: [] }), /EVENT_CONFLICT/)
  assert.throws(() => change({ ...event, grantVersion: 5 }), { status: 409 })
  for (const grantVersion of [1,4]) assert.throws(() => exchangeSession(signed(undefined, { grantVersion }), ctx), { status: 403 })
  change({ eventType: 'office.plugin-grant-changed', roles: ['member'], grantVersion: 5 })
  assert.ok(exchangeSession(signed(undefined, { grantVersion: 5 }), ctx).authzVersion > session.authzVersion)
  assert.throws(() => localSession({ headers: { authorization: 'Bearer ' + session.token } }, db), { status: 401 })
})

test('事件 HTTP 隔离，改岗后旧票、离职后新票均被拒绝', async t => {
  const ctx = setup(t)
  const call = await listen(t, ctx.config, { db: ctx.db })
  const send = ({ path, rawBody, jws }, extra) => call(path, { method: 'POST', body: rawBody, headers: { 'x-office-assertion': jws, ...extra } })
  const session = exchangeSession(ctx.signed(), ctx)
  const grant = ctx.signed(paths.grant)
  assert.equal((await send(grant, { authorization: 'Bearer ' + session.token })).status, 401)
  assert.equal((await send(grant)).body.revokedSessions, 1)
  const revoke = ctx.signed(paths.revoke)
  assert.deepEqual(await send(revoke), await send(revoke))
  assert.equal((await send(ctx.signed(undefined, { grantVersion: 3 }))).status, 403)
})

test('任务关闭浏览器后仍实时复核任职、版本、范围与目录 ACL，阻止在途撤权', async t => {
  const { createDossierJobGuard } = await import('../worker/dossier-authorization.mjs')
  const ctx = setup(t)
  const { db, signed, grants } = ctx
  exchangeSession(signed(),ctx)
  grants()
  db.exec("INSERT INTO outbox_jobs VALUES('test-a','P-test',1,1,1,'job','TEST-DEMO-001',1,'dossier.sync','key','hash','pending',0)")
  const tenantId = 'test-a'
  const context = { actor: { tenantId,personId: 'P-test' }, videoId: 'TEST-DEMO-001', version: 1, dossierKind: 'canonical',projectionPolicy: FULL,
    target: { tenantId,...directories.duanzong_b }, action: 'dossier.sync' }
  const guard = extra => createDossierJobGuard({ db, tenantId, jobId: 'job', assertAcl: () => true,
    authorityClient: { checkAuthorization: () => ({ status: 'VALID' }) }, ...extra })
  assert.ok(await guard()(context))
  for (const patch of [{ dossierKind: 'full' },{ projectionPolicy: 'unknown' },
    { target: { ...context.target,parentNodeToken: 'test-other' } }])
    await assert.rejects(guard()({ ...context,...patch }),{ status: 403 })
  await assert.rejects(guard({ authorityClient: undefined })(context),{ status: 503 })
  await assert.rejects(guard({ assertAcl: () => false })(context),{ status: 403 })
  await assert.rejects(guard()({ ...context, version: 2 }),{ status: 403 })
  db.exec('UPDATE media_account_grants SET can_view_funds=0')
  await assert.rejects(guard()(context),{ status: 403 })
  db.exec('UPDATE media_account_grants SET can_view_funds=1')
  await assert.rejects(guard({ authorityClient: { checkAuthorization() {
    applyEmploymentRevocation(signed(paths.revoke),ctx)
    return { status: 'VALID' }
  } } })(context),{ status: 403 })
  assert.equal(db.prepare('SELECT status FROM outbox_jobs').get().status,'cancelled')
})

test('事务写回执失败时完整回滚，文件库重启后保留撤权和防重放记录', async t => {
  const { mkdtempSync,rmSync } = await import('node:fs')
  const { join } = await import('node:path')
  const { openDatabase } = await import('../server/db/connection.mjs')
  const { migrateDatabase } = await import('../server/db/migrate.mjs')
  const { signed,verifier } = setup(t)
  const dir = mkdtempSync(join(process.cwd(),'test-restart-'))
  const file = join(dir,'db.sqlite')
  t.after(() => rmSync(dir,{ recursive: true,force: true }))
  const proof = signed(), event = signed(paths.revoke)
  let db = openDatabase(file)
  try {
    migrateDatabase(db)
    const { token } = exchangeSession(proof,{ db,verifier })
    const request = { headers: { authorization: 'Bearer ' + token } }
    db.exec("CREATE TRIGGER fail_receipt BEFORE INSERT ON media_revocation_receipts BEGIN SELECT RAISE(ABORT,'fixture failure'); END")
    assert.throws(() => applyEmploymentRevocation(event,{ db,verifier }),/fixture failure/)
    assert.equal(localSession(request,db).personId,'P-test')
    db.exec('DROP TRIGGER fail_receipt')
    const result = applyEmploymentRevocation(event,{ db,verifier })
    db.close()
    db = openDatabase(file,{ create: false })
    assert.deepEqual(applyEmploymentRevocation(event,{ db,verifier }),result)
    assert.throws(() => localSession(request,db),{ status: 401 })
    assert.throws(() => exchangeSession(proof,{ db,verifier }),/REPLAY/)
    assert.throws(() => exchangeSession(signed(),{ db,verifier }),{ status: 403 })
  } finally { db.close() }
})

test('换票先到同版本按集合收敛，冲突或离职后变岗均不能改写授权', t => {
  const ctx = setup(t)
  const { db, signed } = ctx
  const pluginRoles = ['board_reader','member']
  const { token } = exchangeSession(signed(paths.exchange,{ pluginRoles }),ctx)
  ctx.grants()
  const change = patch => applyGrantChange(signed(paths.grant, { eventType: 'office.plugin-grant-changed',
    roles: [...pluginRoles].reverse(), grantVersion: 1, ...patch }),ctx)
  assert.equal(change().status,'already_converged')
  assert.throws(() => change({ roles: ['member'] }),/GRANT_CONFLICT/)
  assert.equal(localSession({ headers: { authorization: 'Bearer ' + token } },db).authzVersion,1)
  assert.equal(applyEmploymentRevocation(signed(paths.revoke),ctx).invalidatedGrants,2)
  assert.throws(() => change({ grantVersion: 3 }),/EPOCH_REVOKED/)
  assert.equal(db.prepare('SELECT employment_status FROM media_principals').get().employment_status,'revoked')
})
