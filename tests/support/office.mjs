import { generateKeyPairSync, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createMediaApiServer } from '../../server/api.mjs'
import { openDatabase } from '../../server/db/connection.mjs'
import { migrateDatabase } from '../../server/db/migrate.mjs'
import { createOfficeVerifier } from '../../server/auth/office-verifier.mjs'
import { paths, signJws, sha256, exchangeAudience, eventAudience } from '../../shared/contracts/office-identity-v1.mjs'

export function setup(t) {
  const db = openDatabase(':memory:')
  t.after(() => db.close())
  migrateDatabase(db)
  const gateway = generateKeyPairSync('ed25519')
  const event = generateKeyPairSync('ed25519')
  const config = { trustedExchangeKeys: { first: gateway.publicKey }, trustedEventKeys: { second: event.publicKey },
    officeOrigin: 'https://example.invalid', port: 0 }
  function signed(path = paths.exchange, fields = {}, overrides = {}, key) {
    const now = Math.floor(Date.now() / 1000)
    const exchange = path === paths.exchange
    const common = { schemaVersion: 1, tenantId: 'test-a', personId: 'P-test', employmentEpoch: 1 }
    const data = { ...common, ...exchange ? { employmentStatus: 'active', pluginId: 'media', pluginRoles: ['member'],
      grantVersion: 1, sessionId: 'test-session', sessionVersion: 1, issuedAt: now, expiresAt: now + 120,
      requestId: randomUUID() } : { occurredAt: new Date(0).toISOString(), eventId: randomUUID(),
      ...path === paths.revoke ? { eventType: 'office.employment-revoked', detectedAt: new Date(0).toISOString(),
        reason: 'employment_ended' } : { eventType: 'office.plugin-grant-revoked', pluginId: 'media', roles: [], grantVersion: 2 } },
      ...fields }
    const rawBody = Buffer.from(JSON.stringify(data))
    const claims = { iss: 'dsh-office-platform', aud: exchange ? exchangeAudience : eventAudience, pluginId: 'media',
      tenantId: data.tenantId, sub: data.personId, employmentEpoch: data.employmentEpoch, method: 'POST', path,
      jti: randomUUID(), iat: now, exp: now + 30, bodySha256: sha256(rawBody),
      ...exchange && { sessionId: data.sessionId, sessionVersion: data.sessionVersion,
        pluginRoles: data.pluginRoles, grantVersion: data.grantVersion }, ...overrides }
    const jws = signJws(claims, { kid: exchange ? 'first' : 'second', privateKey: (key ?? (exchange ? gateway : event)).privateKey })
    return { path, method: 'POST', rawBody, jws }
  }
  function grants(role = 'ops') {
    db.prepare(`INSERT INTO media_role_grants(tenant_id,person_id,employment_epoch,grant_version,authz_version,
      project_id,business_line,role) SELECT tenant_id,person_id,employment_epoch,grant_version,authz_version,
      'project','line',? FROM media_principals WHERE tenant_id='test-a'`).run(role)
    db.exec(`INSERT INTO media_account_grants SELECT tenant_id,person_id,employment_epoch,grant_version,authz_version,
      'project','line','account',1,NULL,NULL FROM media_principals WHERE tenant_id='test-a'`)
  }
  db.exec("INSERT INTO videos VALUES('test-a','TEST-DEMO-001','project','line','account',1,0)")
  return { db, config, signed, gateway, event, grants, verifier: createOfficeVerifier(config) }
}
export async function listen(t, config, deps) {
  const server = createMediaApiServer(config, deps)
  server.start()
  await once(server, 'listening')
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections() }))
  return async (path, options) => {
    const response = await fetch('http://127.0.0.1:' + server.address().port + path, options)
    return { status: response.status, body: await response.json() }
  }
}
