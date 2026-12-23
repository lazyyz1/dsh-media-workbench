import { selfLabel } from './services/person-labels.mjs'
import { approvedDispatch } from './services/dossier-dispatch.mjs'
import { productionChecks,recoveryHeld } from './readiness.mjs'
import { webAsset,serveAsset } from './web-assets.mjs'
import { createServer } from 'node:http'
import { randomBytes, randomUUID } from 'node:crypto'
import { accessSync, constants, statSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { pathToFileURL } from 'node:url'
import { loadConfig } from './config.mjs'
import { openDatabase, transaction } from './db/connection.mjs'
import { checkSchema } from './db/migrate.mjs'
import { paths, sha256, identifier } from '../shared/contracts/office-identity-v1.mjs'
import { createOfficeVerifier, deny, ServiceError } from './auth/office-verifier.mjs'
import { exchangeSession, applyEmploymentRevocation, applyGrantChange, applySessionRevocation, audit } from './auth/session-service.mjs'
import { createAuthorityClient, extractMediaCookie, rejectSpoofed, requireAuthorized, localSession, verifyActiveSession } from './auth/authorization.mjs'
import { navigationPolicy, objectPolicy } from './auth/object-policy.mjs'
import { matchWorkflow,workflow } from './routes/workflows.mjs'
import { createPlaybackAccess } from './storage/playback-access.mjs'
import { readRuntimeControl } from './runtime/runtime-control.mjs'
import { readWorkerHeartbeat } from './runtime/worker-heartbeat.mjs'

const services = new Map([[paths.exchange, exchangeSession], [paths.revoke, applyEmploymentRevocation],
  [paths.grant, applyGrantChange], [paths.sessionRevoke, applySessionRevocation]])

async function readBytes(req,limit=16384) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    if ((size += chunk.length) > limit) deny(413, 'BODY_TOO_LARGE')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

function scope(db, actor, id, action, query = {}) {
  const video = db.prepare('SELECT * FROM videos WHERE tenant_id=? AND video_id=?').get(actor.tenantId, id)
  if (!video) deny(404, 'NOT_FOUND')
  const access = objectPolicy(db, actor, { videoId:id, ...query })
  if (!access.allowedActions.includes(action)) deny(403, 'FORBIDDEN')
  return { video, access }
}

function accessQuery(url, actor) {
  const query = {}
  const params = new URLSearchParams(url.slice(url.indexOf('?')+1))
  if (params.getAll('tenantId').some(value => value !== actor.tenantId)) deny(404,'NOT_FOUND')
  params.delete('tenantId')
  for (const [key,value] of params) {
    if (!['platform','accountId','cutVersionId','publishTaskId'].includes(key) || !identifier(value) || Object.hasOwn(query,key))
      deny(400,'INVALID_SCOPE')
    query[key] = value
  }
  return query
}

function enqueue(db, req, videoId, raw, enabled) {
  const key = req.headers['idempotency-key']
  let payload
  try { payload = JSON.parse(raw) } catch { deny(400, 'INVALID_BODY') }
  if (!identifier(key) || !Number.isSafeInteger(payload?.version) || Object.keys(payload).length !== 1)
    deny(400, 'INVALID_SYNC')
  return transaction(db, () => {
    const actor = localSession(req, db)
    const { video,access } = scope(db, actor, videoId, 'dossier.sync')
    const digest = sha256(raw)
    const prior = db.prepare(`SELECT * FROM outbox_jobs WHERE tenant_id=? AND person_id=? AND idempotency_key=?`)
      .get(actor.tenantId, actor.personId, key)
    if (prior) {
      if (prior.video_id !== videoId || prior.payload_sha256 !== digest || prior.employment_epoch !== actor.employmentEpoch
        || prior.grant_version !== actor.grantVersion
        || prior.authz_version !== actor.authzVersion) deny(409, 'IDEMPOTENCY_CONFLICT')
      return { jobId: prior.job_id, status: prior.status }
    }
    if (video.version !== payload.version) deny(409, 'VERSION_CONFLICT')
    const jobId = randomUUID()
    const now = Date.now()
    // Preserve the original outbox-only receipt when there is no dispatcher.
    // Such a row has no dispatch link and can never purchase an analysis.
    if (enabled && !access.allowedActions.includes('funds.write')) deny(403,'FORBIDDEN')
    const status = enabled ? approvedDispatch(db,actor,video,jobId,now) : 'pending'
    db.prepare(`INSERT INTO outbox_jobs(tenant_id,person_id,employment_epoch,grant_version,authz_version,
      job_id,video_id,video_version,action,idempotency_key,payload_sha256,status,created_at)
      VALUES(?,?,?,?,?,?,?,?,'dossier.sync',?,?,?,?)`)
      .run(actor.tenantId, actor.personId, actor.employmentEpoch, actor.grantVersion, actor.authzVersion,
        jobId, videoId, video.version, key, digest, status, now)
    audit(db, actor, 'dossier.sync', jobId, status, now)
    return { jobId, status }
  })
}

export function createMediaApiServer(config = loadConfig(), dependencies = {}) {
  const { host, port } = loadConfig({ MEDIA_HOST: config.host, MEDIA_PORT: config.port })
  const capabilities = Object.fromEntries(['storage', 'asr', 'ai', 'feishu']
    .map(key => [key, config.capabilities?.[key] === true]))
  const { dbPath, stateDir, officeOrigin, publicOrigin } = config
  const browserOrigin = publicOrigin ?? officeOrigin
  const ssoTickets = new Map()
  const issueTicket = ({ token, expiresAt, tenantId, personId }) => {
    const now = Date.now()
    for (const [k, v] of ssoTickets) if (v.until <= now) ssoTickets.delete(k)
    if (ssoTickets.size >= 2048) ssoTickets.delete(ssoTickets.keys().next().value)
    const ticket = randomBytes(32).toString('base64url')
    ssoTickets.set(ticket, { token, expiresAt, tenantId, personId, until: now + 30_000 })
    return ticket
  }
  const mediaCookieHeader = (token, maxAgeSec) => {
    const secure = publicOrigin?.startsWith('https://') ? '; Secure' : ''
    return `media_session=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${secure}`
  }
  let storage = dependencies.storage
  if (!storage && capabilities.storage) {
    try { storage = config.createStorage?.() }
    catch (error) { if (!config.production) throw error }
  }
  function requireWritable() {
    if (recoveryHeld(config)) deny(503,'RECOVERY_HOLD')
    if (!readRuntimeControl().MEDIA_MASTER_ENABLED) deny(503,'MEDIA_DISABLED')
  }
  function dossierEnabled() {
    try {
      const ctrl = readRuntimeControl()
      if (recoveryHeld(config) || !ctrl.MEDIA_MASTER_ENABLED || !ctrl.MEDIA_AI_ENABLED || !ctrl.MEDIA_FEISHU_WRITE_ENABLED) return false
      if (typeof dependencies.dossierAvailable === 'function') return dependencies.dossierAvailable() === true
      if (config.production === true) return readWorkerHeartbeat(stateDir).dossierReady === true
      return false
    }
    catch { return false }
  }
  const playback = createPlaybackAccess()
  const authorityClient = dependencies.authorityClient ?? config.authorityClient ?? createAuthorityClient(config, 'media-api')
  let db = dependencies.db ?? config.db
  const owned = !db && !!dbPath
  const mode = db || dbPath ? 'database' : 'skeleton'
  let verifier
  try { verifier = createOfficeVerifier({ ...config, ...dependencies }) } catch { /* refuse service requests */ }
  function ready() {
    if (mode === 'skeleton') return true
    try {
      if (!db || !verifier || !checkSchema(db)) return false
      const path = db.location()
      for (const dir of new Set([path && dirname(path), stateDir || (path && dirname(path))].filter(Boolean))) {
        if (!statSync(dir).isDirectory()) return false
        accessSync(dir, constants.R_OK | constants.W_OK)
      }
      return true
    } catch { return false }
  }
  const server = createServer(async (req, res) => {
    const path = req.url.split('?')[0]
    const method = req.method
    let subdomainCsrf
    function send(status, data, extraHeaders = {}) {
      res.writeHead(status, {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
        ...(subdomainCsrf ? { 'x-csrf-token': subdomainCsrf } : {}),
        ...extraHeaders,
      })
      res.end(JSON.stringify(data))
    }
    try {
      if (method === 'GET' && (path === '/healthz' || path === '/readyz')) {
        const live = path === '/healthz'
        if (!live && config.production===true) {
          const report = productionChecks({ config,mode,db,verifier,capabilities,storage })
          return send(report.status==='ready' ? 200 : 503,{ service:'media-api',mode,capabilities,...report })
        }
        const ok = live || ready()
        return send(ok ? 200 : 503, { service: 'media-api', status: live ? 'ok' : ok ? 'ready' : 'unavailable',
          mode, capabilities })
      }
      const internal = /^\/internal\/media\/v1(?:\/|$)/.test(path)
      // N2: Unified master kill-switch constrains ALL browser pages, assets, SSO, and business reads/writes
      // without stopping the process, while keeping /healthz, /readyz, and internal revocation channels open!
      if (!internal && !readRuntimeControl().MEDIA_MASTER_ENABLED) {
        return send(503, { error: 'MEDIA_DISABLED' })
      }
      if (publicOrigin && method === 'GET' && path === '/media/sso/consume') {
        if (!db || !verifier || !ready() || recoveryHeld(config)) {
          return send(503, { error: 'MEDIA_DISABLED' })
        }
        const params = new URLSearchParams(req.url.includes('?') ? req.url.slice(req.url.indexOf('?') + 1) : '')
        const ticket = params.get('ticket')
        const entry = ticket && ssoTickets.get(ticket)
        if (ticket) ssoTickets.delete(ticket)
        if (!entry || entry.until <= Date.now() || entry.expiresAt <= Date.now()) {
          if (officeOrigin) {
            res.writeHead(302, { location: officeOrigin + '/media', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' })
            return res.end()
          }
          return send(401, { error: 'SSO_TICKET_INVALID' })
        }
        const maxAge = Math.max(1, Math.floor((entry.expiresAt - Date.now()) / 1000))
        res.writeHead(302, {
          location: '/media',
          'set-cookie': mediaCookieHeader(entry.token, maxAge),
          'cache-control': 'no-store',
          'referrer-policy': 'no-referrer',
          'x-content-type-options': 'nosniff',
        })
        return res.end()
      }
      if (publicOrigin && ((method === 'GET' && path === '/media/logout') || (method === 'POST' && path === '/media/api/v1/logout'))) {
        const cookieToken = extractMediaCookie(req.headers.cookie)
        if (db && cookieToken) {
          const hash = sha256(cookieToken)
          db.prepare('UPDATE media_sessions SET revoked_at=? WHERE token_hash=? AND revoked_at IS NULL')
            .run(Date.now(), hash)
        }
        const clearCookie = mediaCookieHeader('', 0)
        if (method === 'GET' && officeOrigin) {
          res.writeHead(302, { location: officeOrigin + '/office-logout', 'set-cookie': clearCookie, 'cache-control': 'no-store' })
          return res.end()
        }
        return send(200, { ok: true, officeLogoutUrl: officeOrigin ? officeOrigin + '/office-logout' : null }, { 'set-cookie': clearCookie })
      }
      const file = method==='GET' && webAsset(path)
      if (!file && !internal && !/^\/media\/api\/v1(?:\/|$)/.test(path)) return send(404, { error: 'not_found' })
      // Employment, grant and session revocations must still reach a frozen service.
      if (!internal && method!=='GET') requireWritable()
      if (!db || !verifier || !ready()) deny()
      if (!internal && publicOrigin && !req.headers.authorization && req.headers.cookie) {
        const cookieToken = extractMediaCookie(req.headers.cookie)
        delete req.headers.cookie
        if (cookieToken) {
          req.headers.authorization = 'Bearer ' + cookieToken
          subdomainCsrf = sha256(req.headers.authorization)
        }
      }
      rejectSpoofed(req.headers)
      if (internal) {
        const handler = services.get(req.url)
        const jws = req.headers['x-office-assertion']
        if (!handler || method !== 'POST' || !jws || req.headers.authorization || req.headers.origin) deny()
        if (req.url === paths.exchange && !readRuntimeControl().MEDIA_MASTER_ENABLED) {
          return send(503, { error: 'MEDIA_DISABLED' })
        }
        return send(200, handler({ method, path, jws, rawBody: await readBytes(req) }, {
          db, verifier, publicOrigin,
          sessionTtlMs: config.sessionTtlMs,
          autoProvisionDefaults: config.autoProvisionDefaults === true,
          defaultProjectId: config.defaultProjectId,
          defaultBusinessLine: config.defaultBusinessLine,
          defaultAccountId: config.defaultAccountId,
          issueTicket,
        }))
      }
      if (req.headers['x-office-assertion']) deny()
      if (file) {
        let actor
        try {
          if (publicOrigin && file.endsWith('.html') && typeof authorityClient?.checkSession === 'function') {
            actor = (await verifyActiveSession(req, { db, authorityClient, action: 'web.read' })).actor
          } else {
            actor = localSession(req, db)
          }
        }
        catch (err) {
          if (publicOrigin && officeOrigin && file.endsWith('.html') && err instanceof ServiceError && err.status === 401) {
            res.writeHead(302, { location: officeOrigin + '/media', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' })
            return res.end()
          }
          throw err
        }
        if (!objectPolicy(db,actor,{ scope:'web' }).allowedActions.includes('web.read')) deny(403,'FORBIDDEN')
        return serveAsset(res,file, publicOrigin ? { csrf: subdomainCsrf, officeOrigin } : {})
      }
      const route = matchWorkflow(method,path)
      if (route) {
        const result = await workflow({ req,res,db,requireWritable,storage,playback,officeOrigin:browserOrigin,publicOrigin,authorityClient,
          ruleReader:capabilities.feishu ? dependencies.ruleReader : undefined,
          archiveEnabled:dossierEnabled(),archiveRoot:dependencies.archiveRoot??config.workRoot,
          previewOffline:!config.production && dependencies.offline===true,
          offline:!config.production && (dependencies.offline===true || dependencies.videoPrefix==='TEST-'),
          videoPrefix:dependencies.videoPrefix==='TEST-' ? 'TEST-' : '',
          ownsKeys:config.credentialsEnabled===true,
          getCredentials:config.credentialsEnabled ? ()=>config.readCredentialKeys() : config.production ? ()=>({}) :
            ()=>({credentialKeys:dependencies.credentialKeys,credentialKeyVersion:dependencies.credentialKeyVersion}) },route,readBytes)
        if (result) send(result.status,result.body)
        return
      }
      const match = /^\/media\/api\/v1\/videos\/([A-Z0-9_-]{1,80})\/(summary|access|dossier\/sync)$/.exec(path)
      const write = method === 'POST' && match?.[2] === 'dossier/sync'
      let raw
      if (write) {
        localSession(req,db)
        if (!browserOrigin || req.headers.origin !== browserOrigin
          || req.headers['x-csrf-token'] !== sha256(req.headers.authorization)) deny(403, 'INVALID_SOURCE')
        raw = await readBytes(req)
      }
      const isMe = method === 'GET' && path === '/media/api/v1/me'
      let actor
      let officeLinks = { sales: false, boss: false, bossBoard: false }
      if (isMe && publicOrigin && typeof authorityClient?.checkSession === 'function') {
        const checked = await verifyActiveSession(req, { db, authorityClient, action: 'media.me' })
        actor = checked.actor
        officeLinks = {
          sales: checked.navigation.sales === true,
          boss: checked.navigation.boss === true,
          bossBoard: checked.navigation.boss === true,
        }
      } else {
        actor = await requireAuthorized(req, { db, authorityClient, action: write ? 'dossier.sync' : 'media.read',
          sensitive: write || (isMe && Boolean(publicOrigin)) })
      }
      if (isMe) {
        const grants = navigationPolicy(db, actor)
        const pRow = db.prepare("SELECT plugin_roles FROM media_principals WHERE tenant_id=? AND person_id=? AND employment_status='active'")
          .get(actor.tenantId, actor.personId)
        const pluginRoles = pRow ? JSON.parse(pRow.plugin_roles || '[]') : []
        const canManageGrants = Array.isArray(pluginRoles) && pluginRoles.includes('access_admin')
        if (!grants.domainRoles.length) {
          if (!publicOrigin) deny(403, 'FORBIDDEN')
          return send(200, { ...actor, domainRoles: [], canViewFunds: false, navigation: ['onboarding'],
            onboardingPending: true, canManageGrants, officeLinks, ...selfLabel(db, actor),
            desktopCapabilities: { haitun: false, dailySync: false, materialSync: false, minimumBridgeVersion: '1.0.0' } })
        }
        const ctrl = readRuntimeControl()
        const manager = grants.canViewFunds && grants.domainRoles.some(role=>role==='boss' || role==='ops')
        const haitun = ctrl.MEDIA_MASTER_ENABLED && ctrl.MEDIA_HAITUN_ENABLED && grants.canViewFunds &&
          grants.domainRoles.some(role=>role==='boss' || role==='ops' || role==='media_buyer')
        return send(200, { ...actor, ...grants, ...selfLabel(db,actor),
          ...(publicOrigin ? { officeLinks, canManageGrants } : {}),
          desktopCapabilities: { haitun, dailySync: haitun, materialSync: haitun, minimumBridgeVersion: '1.0.0' },
          ...manager && { dossierSyncEnabled:dossierEnabled() } })
      }
      if (method === 'GET' && ['summary','access'].includes(match?.[2])) {
        const inspect = match[2] === 'access'
        const query = inspect && req.url.includes('?') ? accessQuery(req.url,actor) : {}
        const { video, access } = scope(db, actor, match[1], 'video.read', query)
        if (inspect) return send(200, access)
        return send(200, { videoId: video.video_id, version: video.version, totalPlays: video.total_plays })
      }
      if (write) requireWritable()
      if (write) return send(202, enqueue(db, req, match[1], raw, dossierEnabled()))
      send(404, { error: 'not_found' })
    } catch (error) {
      if (res.headersSent) return res.destroy()
      if (error instanceof ServiceError) return send(error.status, { error: error.message,
        ...error.message==='HTTPS_REQUIRED' && {hint:'请从百度网盘/阿里云盘重新复制 https:// 分享链接。'} })
      send(503, { error: 'SERVICE_UNAVAILABLE' })
    }
  })
  server.start = () => {
    if (owned && !db) {
      try { db = openDatabase(dbPath, { create: false, preflight: checkSchema }) } catch { /* readyz reports failure */ }
    }
    return server.listen(port, host)
  }
  if (owned) server.on('close', () => { db?.close(); db = undefined })
  return server
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const server = createMediaApiServer()
  server.start().once('listening', () => console.log('Media API listening on loopback', server.address().port))
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => server.close())
}
