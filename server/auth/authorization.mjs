import { AuthorityCheckRequestV1, AuthorityCheckResultV1, sha256 } from '../../shared/contracts/office-identity-v1.mjs'
import { deny } from './office-verifier.mjs'
import { transaction } from '../db/connection.mjs'
import { audit } from './session-service.mjs'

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

export function localSession(request, db, now = Date.now()) {
  rejectSpoofed(request.headers)
  const match = /^Bearer ([\w-]{43})$/.exec(request.headers.authorization)
  if (!match) deny()
  const session = db.prepare(`SELECT s.tenant_id tenantId,s.person_id personId,s.employment_epoch employmentEpoch,
    s.grant_version grantVersion,s.authz_version authzVersion,p.plugin_roles access
    FROM media_sessions s JOIN media_principals p USING(tenant_id,person_id,employment_epoch,
      grant_version,authz_version,session_version)
    WHERE s.token_hash=? AND s.revoked_at IS NULL AND s.expires_at>? AND p.employment_status='active'`)
    .get(sha256(match[1]), now)
  if (!session || !JSON.parse(session.access).includes('member')) deny()
  delete session.access
  return { ...session }
}

// Join both grants inside the same scope. No role or field from a request is consulted.
export function permissions(db, actor, video, now = Date.now()) {
  const args = [actor.tenantId, actor.personId, actor.employmentEpoch, actor.grantVersion, actor.authzVersion, now, now]
  if (video) args.push(video.project_id, video.business_line, video.account_id, video.video_id)
  const grants = db.prepare(`SELECT r.role, a.can_view_funds FROM media_role_grants r
    JOIN media_account_grants a USING(tenant_id,person_id,employment_epoch,grant_version,authz_version,project_id,business_line)
    WHERE tenant_id=? AND person_id=? AND employment_epoch=? AND grant_version=? AND authz_version=?
      AND r.revoked_at IS NULL AND a.revoked_at IS NULL
      AND (r.expires_at IS NULL OR r.expires_at>?) AND (a.expires_at IS NULL OR a.expires_at>?)
    ${video ? 'AND project_id=? AND business_line=? AND account_id=? AND (r.video_id IS NULL OR r.video_id=?)' : ''}`).all(...args)
  const domainRoles = [...new Set(grants.map(g => g.role))].sort()
  const canViewFunds = !domainRoles.some(r => ['shooter','editor'].includes(r))
    && grants.some(g => g.can_view_funds === 1 && ['boss','ops','media_buyer'].includes(g.role))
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
