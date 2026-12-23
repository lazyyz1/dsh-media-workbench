import { AuthorityCheckRequestV1, AuthorityCheckResultV1, SessionCheckRequestV1, SessionCheckResultV1, sha256 } from '../../shared/contracts/office-identity-v1.mjs'
import { lstatSync, openSync, closeSync, fstatSync, readFileSync, constants } from 'node:fs'
import { isAbsolute } from 'node:path'
import { deny } from './office-verifier.mjs'
import { transaction } from '../db/connection.mjs'
import { audit } from './session-service.mjs'
import { navigationPolicy, objectPolicy } from './object-policy.mjs'

function readCredential(file) {
  if (!lstatSync(file).isFile()) unavailable()
  const fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
  try {
    const info = fstatSync(fd)
    if (!info.isFile() || info.nlink !== 1 || info.size > 257 ||
      process.platform !== 'win32' && ![0o400,0o600].includes(info.mode & 0o7777)) unavailable()
    const secret = readFileSync(fd,'utf8').trim()
    if (!/^[A-Za-z0-9_-]{32,256}$/.test(secret)) unavailable()
    return secret
  } finally { closeSync(fd) }
}

export function authorityReady(config,service) {
  try {
    if (!createAuthorityClient(config,service) || config.apiAuthorityFile && config.workerAuthorityFile) return false
    readCredential(service==='media-api' ? config.apiAuthorityFile : config.workerAuthorityFile)
    return true
  } catch { return false }
}

export function createAuthorityClient(config, service) {
  const url = URL.parse(config.authorityUrl)
  const file = service === 'media-api' ? config.apiAuthorityFile
    : service === 'media-worker' ? config.workerAuthorityFile : undefined
  if (!url || url.username || url.password || url.search || url.hash ||
    !(url.protocol === 'https:' || url.protocol === 'http:' && url.hostname === '127.0.0.1')
    || !file || !isAbsolute(file)) return
  const sessionUrl = service === 'media-api'
    ? URL.parse(config.sessionCheckUrl || new URL('/internal/office/v1/media/session-check', url.origin).href)
    : undefined
  const client = { async checkAuthorization(query, { signal } = {}) {
    const deadline = AbortSignal.timeout(2500)
    const secret = readCredential(file)
    const response = await fetch(url, { method: 'POST', redirect: 'error',
      signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
      headers: { 'content-type': 'application/json', 'x-office-service': service, authorization: 'Bearer ' + secret },
      body: JSON.stringify(AuthorityCheckRequestV1(query)) })
    if (response.status !== 200) {
      await response.body?.cancel()
      unavailable()
    }
    return AuthorityCheckResultV1(await response.json())
  } }
  if (sessionUrl && (sessionUrl.protocol === 'https:' || sessionUrl.protocol === 'http:' && sessionUrl.hostname === '127.0.0.1')) {
    client.checkSession = async function checkSession(query, { signal } = {}) {
      const deadline = AbortSignal.timeout(2500)
      const secret = readCredential(file)
      const response = await fetch(sessionUrl, { method: 'POST', redirect: 'error',
        signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
        headers: { 'content-type': 'application/json', 'x-office-service': 'media-api', authorization: 'Bearer ' + secret },
        body: JSON.stringify(SessionCheckRequestV1(query)) })
      if (response.status !== 200) {
        await response.body?.cancel()
        unavailable()
      }
      return SessionCheckResultV1(await response.json())
    }
  }
  return client
}

export function extractMediaCookie(rawCookie) {
  if (typeof rawCookie !== 'string' || !rawCookie) return null
  const matches = rawCookie.split(';').map(part => part.trim()).filter(part => part.startsWith('media_session='))
  if (matches.length !== 1) return null
  const value = matches[0].slice('media_session='.length)
  return /^[\w-]{43}$/.test(value) ? value : null
}

export function rejectSpoofed(headers) {
  if (Object.keys(headers).some(h => /^(cookie|forwarded|x-forwarded-.*|x-media-.*|x-office-identity|x-user-id|x-role|x-employment-epoch|x-service-token)$/i.test(h)))
    deny()
}
const unavailable = () => deny(503, 'SERVICE_UNAVAILABLE')
export async function checkAuthority(authorityClient, actor, action, timeoutMs = 3000) {
  const { tenantId, personId, employmentEpoch, grantVersion } = actor
  const query = AuthorityCheckRequestV1({ tenantId, personId, pluginId: 'media', employmentEpoch, grantVersion, action })
  const controller = new AbortController()
  let timer
  try {
    const result = await Promise.race([
      authorityClient.checkAuthorization(query, { signal: controller.signal }),
      new Promise((_, reject) => { timer = setTimeout(() => { controller.abort(); reject() }, timeoutMs) }),
    ])
    const { status } = AuthorityCheckResultV1(result)
    if (status === 'UNAVAILABLE') unavailable()
    return status === 'VALID'
  } catch { unavailable() } finally { clearTimeout(timer) }
}

export function localSessionRecord(request, db, now = Date.now()) {
  rejectSpoofed(request.headers)
  const match = /^Bearer ([\w-]{43})$/.exec(request.headers.authorization)
  if (!match) deny()
  const session = db.prepare(`SELECT s.tenant_id tenantId,s.person_id personId,s.employment_epoch employmentEpoch,
    s.grant_version grantVersion,s.authz_version authzVersion,s.session_id sessionId,
    s.session_version sessionVersion,p.plugin_roles access
    FROM media_sessions s JOIN media_principals p USING(tenant_id,person_id,employment_epoch,
      grant_version,authz_version,session_version)
    WHERE s.token_hash=? AND s.revoked_at IS NULL AND s.expires_at>? AND p.employment_status='active'`)
    .get(sha256(match[1]), now)
  const roles = session && JSON.parse(session.access)
  if (!Array.isArray(roles) || !roles.includes('member')) deny()
  delete session.access
  return { ...session }
}

export function localSession(request, db, now = Date.now()) {
  const { tenantId, personId, employmentEpoch, grantVersion, authzVersion } = localSessionRecord(request, db, now)
  return { tenantId, personId, employmentEpoch, grantVersion, authzVersion }
}

export async function checkOfficeSession(authorityClient, session, timeoutMs = 3000) {
  const { tenantId, personId, employmentEpoch, grantVersion, sessionId, sessionVersion } = session
  const query = SessionCheckRequestV1({ tenantId, personId, employmentEpoch, grantVersion, sessionId, sessionVersion })
  const controller = new AbortController()
  let timer
  try {
    const result = await Promise.race([
      authorityClient.checkSession(query, { signal: controller.signal }),
      new Promise((_, reject) => { timer = setTimeout(() => { controller.abort(); reject() }, timeoutMs) }),
    ])
    const parsed = SessionCheckResultV1(result)
    if (parsed.status === 'UNAVAILABLE') unavailable()
    return parsed.status === 'VALID'
      ? { valid: true, navigation: { sales: parsed.navigation.sales === true, boss: parsed.navigation.boss === true } }
      : { valid: false }
  } catch { unavailable() } finally { clearTimeout(timer) }
}

export async function verifyActiveSession(request, { db, authorityClient, action = 'session.check' }) {
  const record = localSessionRecord(request, db)
  const result = await checkOfficeSession(authorityClient, record)
  if (!result.valid) {
    transaction(db, () => {
      const now = Date.now()
      db.prepare('UPDATE media_sessions SET revoked_at=? WHERE token_hash=? AND revoked_at IS NULL')
        .run(now, sha256(request.headers.authorization.slice(7)))
      audit(db, record, action, 'session', 'invalid', now)
    })
    deny(401, 'SESSION_INVALID')
  }
  const actor = localSession(request, db)
  return { actor, navigation: result.navigation }
}

// Compatibility projection for callers that only need the two original fields.
export function permissions(db, actor, video) {
  const { domainRoles, canViewFunds } = video
    ? objectPolicy(db, actor, { tenantId:video.tenant_id, videoId:video.video_id,
      projectId:video.project_id, businessLine:video.business_line, accountId:video.account_id })
    : navigationPolicy(db, actor)
  return { domainRoles, canViewFunds }
}

export async function requireAuthorized(request, { db, action, sensitive, authorityClient }) {
  const actor = localSession(request, db)
  if (sensitive === true) {
    if (!await checkAuthority(authorityClient, actor, action)) {
      transaction(db, () => {
        const now = Date.now()
        db.prepare('UPDATE media_sessions SET revoked_at=? WHERE token_hash=?')
          .run(now, sha256(request.headers.authorization.slice(7)))
        audit(db, actor, action, 'authority', 'invalid', now)
      })
      deny(403, 'AUTHORITY_INVALID')
    }
    return localSession(request, db)
  }
  return actor
}
