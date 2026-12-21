import { join } from 'node:path'
import { createLocalStorageAdapter } from '../../server/storage/storage-contract.mjs'
import { runOnce } from '../../worker/consumer.mjs'
import { createMediaProcessingHandler } from '../../worker/ffmpeg-pipeline.mjs'
import { noon,capacity } from './media.mjs'
import { once } from 'node:events'
import { createMediaApiServer } from '../../server/api.mjs'
import { loadConfig } from '../../server/config.mjs'
import { openDatabase } from '../../server/db/connection.mjs'
import { migrateDatabase } from '../../server/db/migrate.mjs'
import { paths, signJws, sha256, exchangeAudience, eventAudience, OfficePrincipalV1 } from '../../shared/contracts/office-identity-v1.mjs'
import { createDossierJobGuard } from '../../worker/dossier-authorization.mjs'
import { directories, FULL } from '../../server/feishu/kb-targets.mjs'
import { randomUUID } from 'node:crypto'

// Runs on the media side only. No sales imports, shared state or database paths.
export function mediaFixture({ port, officeOrigin, authorityUrl, apiFile, workerFile, exchange, event, tenantId, mediaRoot }) {
  const db = openDatabase(':memory:')
  migrateDatabase(db)
  const videoId = 'TEST-DEMO-001'
  db.prepare("INSERT INTO videos VALUES(?,?,'project','line','account',1,0)").run(tenantId, videoId)
  const config = loadConfig({ MEDIA_PORT: port, MEDIA_OFFICE_ORIGIN: officeOrigin,
    MEDIA_AUTHORITY_URL: authorityUrl, MEDIA_API_AUTHORITY_FILE: apiFile })
  let storage,server
  const start = async () => {
    if (mediaRoot) storage ??= await createLocalStorageAdapter({root:join(mediaRoot,'objects')})
    server = createMediaApiServer(config, { db,storage,videoPrefix:'TEST-', trustedExchangeKeys: { 'exchange-01': exchange.publicKey },
      trustedEventKeys: { 'event-01': event.publicKey } })
    server.start()
    await once(server, 'listening')
  }
  const stop = async () => {
    if (!server?.listening) return
    await new Promise(resolve => { server.close(resolve); server.closeAllConnections() })
  }
  function grant(person, role) {
    db.prepare(`INSERT INTO media_role_grants(tenant_id,person_id,employment_epoch,grant_version,authz_version,
      project_id,business_line,role) SELECT tenant_id,person_id,employment_epoch,grant_version,authz_version,
      'project','line',? FROM media_principals WHERE tenant_id=? AND person_id=?`).run(role,tenantId,person)
    db.prepare(`INSERT INTO media_account_grants SELECT tenant_id,person_id,employment_epoch,grant_version,authz_version,
      'project','line','account',1,NULL,NULL FROM media_principals WHERE tenant_id=? AND person_id=?`).run(tenantId,person)
  }
  async function processVideo() {
    const handler = createMediaProcessingHandler({db,storage,workRoot:mediaRoot})
    const result = await runOnce({db,clock:()=>noon,...capacity,handlers:{'media.process':handler},
      config:loadConfig({MEDIA_AUTHORITY_URL:authorityUrl,MEDIA_WORKER_AUTHORITY_FILE:workerFile})})
    const dimensions = db.prepare("SELECT width,height FROM media_assets WHERE asset_kind='proxy_720p'").get()
    return {result,...dimensions}
  }
  function platform() {
    db.prepare("INSERT INTO media_platform_accounts VALUES(?,'douyin','account')").run(tenantId)
  }
  const guard = (personId, jobId) => createDossierJobGuard({ db, tenantId, jobId, assertAcl: () => true,
    config: loadConfig({ MEDIA_AUTHORITY_URL: authorityUrl, MEDIA_WORKER_AUTHORITY_FILE: workerFile }) })({
    actor: { tenantId,personId }, videoId, version: 1, dossierKind: 'canonical', projectionPolicy: FULL,
    target: { tenantId,...directories.duanzong_b }, action: 'dossier.sync' })
  function proof(data, overrides = {}) {
    const session = !data.eventType
    const path = session ? paths.exchange : data.eventType === 'office.employment-revoked' ? paths.revoke : paths.grant
    const body = JSON.stringify(data)
    const iat = Math.floor(Date.now() / 1000)
    const { personId, employmentEpoch, sessionId, sessionVersion, grantVersion, pluginRoles } = data
    const claims = { iss: 'dsh-office-platform', aud: session ? exchangeAudience : eventAudience, pluginId: 'media',
      sub: personId, tenantId, employmentEpoch, path, method: 'POST', jti: randomUUID(), bodySha256: sha256(body),
      iat, exp: iat + 30, ...session && { sessionId, sessionVersion, grantVersion, pluginRoles }, ...overrides }
    const jws = signJws(claims, { kid: session ? 'exchange-01' : 'event-01', privateKey: (session ? exchange : event).privateKey })
    return () => fetch('http://127.0.0.1:' + port + path, { method: 'POST', body, headers: { 'x-office-assertion': jws } })
  }
  const receipt = id => db.prepare('SELECT receipt_json FROM media_revocation_receipts WHERE event_id=?').get(id)
  return { start, stop, grant, guard, platform, processVideo, proof, receipt, validate: OfficePrincipalV1, close: async () => { await stop(); db.close() } }
}
