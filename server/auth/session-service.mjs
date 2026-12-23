import { randomBytes, randomUUID } from 'node:crypto'
import { paths, sha256 } from '../../shared/contracts/office-identity-v1.mjs'
import { transaction } from '../db/connection.mjs'
import { deny } from './office-verifier.mjs'

const owner = 'tenant_id=? AND person_id=?'
const subject = v => [v.tenantId, v.personId]
const roles = list => JSON.stringify([...list].sort())
const current = (db, v) => db.prepare('SELECT * FROM media_principals WHERE ' + owner).get(...subject(v))

export function audit(db, actor, action, id, status, now) {
  db.prepare('INSERT INTO media_audit_events VALUES(?,?,?,?,?,?,?)')
    .run(...subject(actor), randomUUID(), action, id, status, now)
}
function consume(db, claims) {
  if (!db.prepare('INSERT OR IGNORE INTO media_used_jtis VALUES(?,?,?,?)')
    .run(claims.tenantId, claims.aud, claims.jti, claims.exp * 1000).changes) deny(401, 'REPLAY')
}
function invalidate(db, v, now) {
  const revoke = table => db.prepare(`UPDATE ${table} SET revoked_at=? WHERE ${owner} AND revoked_at IS NULL`)
    .run(now, ...subject(v)).changes
  db.prepare(`UPDATE acting_reviewer_delegations SET revoked_at=? WHERE tenant_id=? AND revoked_at IS NULL
    AND (acting_reviewer_person_id=? OR delegator_person_id=?)`).run(now,...subject(v),v.personId)
  db.prepare(`UPDATE upload_sessions SET status='revoked',session_version=session_version+1,updated_at=?
    WHERE tenant_id=? AND uploader_person_id=? AND status IN ('initiated','uploading','completing')`)
    .run(now,...subject(v))
  const workers = db.prepare(`UPDATE worker_jobs SET status='cancelled',revoked_at=?,updated_at=?,
    lease_generation=lease_generation+1,lease_owner=NULL,lease_expires_at=NULL,disk_reserved_bytes=0
    WHERE ${owner} AND status IN ('pending','running','retry')`).run(now,now,...subject(v)).changes
  // Keep reservations and provider evidence intact until settlement. Never resubmit unknown work.
  db.prepare(`UPDATE ai_jobs SET revoked_at=?,updated_at=?,version=version+1,
    status=CASE WHEN status IN ('APPROVED','BUDGET_RESERVED') THEN 'CANCELLED'
      ELSE 'RECONCILIATION_REQUIRED' END
    WHERE tenant_id=? AND (person_id=? OR approved_by_person_id=?) AND revoked_at IS NULL
      AND status NOT IN ('SUCCEEDED','FAILED','CANCELLED','SETTLED')`).run(now,now,...subject(v),v.personId)
  return {
    revokedSessions: revoke('media_sessions'),
    cancelledJobs: workers + db.prepare(`UPDATE outbox_jobs SET status='cancelled' WHERE ${owner}
      AND status IN ('pending','queued','running','retry')`).run(...subject(v)).changes,
    invalidatedGrants: revoke('media_role_grants') + revoke('media_account_grants'),
  }
}
function project(db, value, status, grantVersion, authzVersion, access, sessionVersion) {
  db.prepare(`INSERT INTO media_principals(tenant_id,person_id,employment_epoch,grant_version,authz_version,
    employment_status,plugin_roles,session_version) VALUES(?,?,?,?,?,?,?,?)
    ON CONFLICT(tenant_id,person_id) DO UPDATE SET employment_epoch=excluded.employment_epoch,
    grant_version=excluded.grant_version,authz_version=excluded.authz_version,employment_status=excluded.employment_status,
    plugin_roles=excluded.plugin_roles,session_version=excluded.session_version`)
    .run(...subject(value), value.employmentEpoch, grantVersion, authzVersion, status, roles(access), sessionVersion)
}

export function exchangeSession(request, { db, verifier, now = Date.now(), publicOrigin, sessionTtlMs,
  autoProvisionDefaults = false, defaultProjectId = 'default', defaultBusinessLine = 'main',
  defaultAccountId = 'default', issueTicket, onOfficeNav }) {
  const { claims, value: p } = verifier(request, paths.exchange, now)
  return transaction(db, () => {
    consume(db, claims)
    const old = current(db, p)
    const same = old?.employment_epoch === p.employmentEpoch
    if (old?.employment_epoch > p.employmentEpoch || same && (old.employment_status !== 'active'
      || p.grantVersion < old.grant_version || p.sessionVersion < old.session_version
      || p.grantVersion === old.grant_version && roles(p.pluginRoles) !== old.plugin_roles)) deny(403, 'STALE_IDENTITY')
    const changed = !same || old.grant_version !== p.grantVersion
    const authzVersion = changed ? (old?.authz_version ?? 0) + 1 : old.authz_version
    if (old && changed) invalidate(db, p, now)
    else if (same && p.sessionVersion > old.session_version)
      db.prepare(`UPDATE media_sessions SET revoked_at=? WHERE ${owner} AND revoked_at IS NULL`).run(now, ...subject(p))
    project(db, p, 'active', p.grantVersion, authzVersion, p.pluginRoles, p.sessionVersion)
    if (autoProvisionDefaults === true && p.pluginRoles.includes('member')) {
      const hasRole = db.prepare(`SELECT 1 FROM media_role_grants WHERE tenant_id=? AND person_id=?
        AND employment_epoch=? AND grant_version=? AND authz_version=? AND revoked_at IS NULL LIMIT 1`)
        .get(...subject(p), p.employmentEpoch, p.grantVersion, authzVersion)
      if (!hasRole) {
        const isSuper = p.pluginRoles.includes('access_admin')
        const defaultRoles = isSuper ? ['boss'] : ['shooter', 'editor']
        const canFunds = isSuper ? 1 : 0
        const insRole = db.prepare(`INSERT INTO media_role_grants(tenant_id,person_id,employment_epoch,grant_version,
          authz_version,project_id,business_line,role,video_id,expires_at,revoked_at) VALUES(?,?,?,?,?,?,?,?,NULL,NULL,NULL)`)
        for (const r of defaultRoles) {
          insRole.run(...subject(p), p.employmentEpoch, p.grantVersion, authzVersion, defaultProjectId, defaultBusinessLine, r)
        }
        db.prepare(`INSERT INTO media_account_grants(tenant_id,person_id,employment_epoch,grant_version,
          authz_version,project_id,business_line,account_id,can_view_funds,expires_at,revoked_at) VALUES(?,?,?,?,?,?,?,?,?,NULL,NULL)`)
          .run(...subject(p), p.employmentEpoch, p.grantVersion, authzVersion, defaultProjectId, defaultBusinessLine, defaultAccountId, canFunds)
        audit(db, p, isSuper ? 'grant.default.super_admin' : 'grant.default.member', p.personId,
          JSON.stringify({ roles: defaultRoles, canViewFunds: canFunds === 1, projectId: defaultProjectId }), now)
      }
    }
    const token = randomBytes(32).toString('base64url')
    const expiresAt = publicOrigin
      ? now + (sessionTtlMs ?? 8 * 60 * 60 * 1000)
      : Math.min(now + 60000, p.expiresAt * 1000)
    db.prepare(`INSERT INTO media_sessions(tenant_id,person_id,employment_epoch,grant_version,authz_version,
      session_version,session_id,token_hash,expires_at) VALUES(?,?,?,?,?,?,?,?,?)`)
      .run(...subject(p), p.employmentEpoch, p.grantVersion, authzVersion, p.sessionVersion, p.sessionId, sha256(token), expiresAt)
    audit(db, p, 'session.exchange', p.requestId, 'issued', now)
    if (typeof onOfficeNav === 'function') {
      onOfficeNav(sha256(token), p.officeNav ?? { sales: false, bossBoard: false })
    }
    const ssoTicket = publicOrigin && typeof issueTicket === 'function'
      ? issueTicket({ token, expiresAt, tenantId: p.tenantId, personId: p.personId })
      : undefined
    return { token, expiresAt, authzVersion, ...(ssoTicket ? { ssoTicket } : {}) }
  })
}

function applyEvent(request, { db, verifier, now = Date.now() }, path) {
  const { claims, value: event } = verifier(request, path, now)
  const { tenantId, employmentEpoch, eventId, grantVersion } = event
  return transaction(db, () => {
    const receipt = db.prepare('SELECT * FROM media_revocation_receipts WHERE tenant_id=? AND event_id=?')
      .get(tenantId, eventId)
    if (receipt) {
      if (receipt.payload_sha256 !== claims.bodySha256) deny(409, 'EVENT_CONFLICT')
      return JSON.parse(receipt.receipt_json)
    }
    consume(db, claims)
    const old = current(db, event)
    const result = { eventId, employmentEpoch, status: 'applied' }
    const same = old?.employment_epoch === employmentEpoch
    const revoke = path === paths.revoke
    if (old?.employment_epoch > employmentEpoch) result.status = 'ignored_stale_epoch'
    else if (!revoke && same && old.employment_status !== 'active') deny(409, 'EPOCH_REVOKED')
    else if (!revoke && same && grantVersion < old.grant_version) result.status = 'ignored_stale_grant'
    else if (!revoke && same && grantVersion === old.grant_version) {
      if (roles(event.roles) !== old.plugin_roles) deny(409, 'GRANT_CONFLICT')
      result.status = 'already_converged'
    } else {
      Object.assign(result, invalidate(db, event, now))
      project(db, event, revoke ? 'revoked' : 'active', revoke ? (same ? old.grant_version : 0) : grantVersion,
        (old?.authz_version ?? 0) + 1, revoke ? [] : event.roles, same ? old.session_version : 0)
    }
    audit(db, event, event.eventType, eventId, result.status, now)
    db.prepare('INSERT INTO media_revocation_receipts VALUES(?,?,?,?,?,?)')
      .run(...subject(event), eventId, claims.bodySha256, JSON.stringify(result), now)
    return result
  })
}
export const applyEmploymentRevocation = (request, options) => applyEvent(request, options, paths.revoke)
export const applyGrantChange = (request, options) => applyEvent(request, options, paths.grant)

// Unified logout push from Office: revokes all live media sessions for this principal
// without revoking employment or business grants, and advances session_version to block stale replays.
export function applySessionRevocation(request, { db, verifier, now = Date.now() }) {
  const { claims, value: event } = verifier(request, paths.sessionRevoke, now)
  const { tenantId, employmentEpoch, eventId, sessionVersion } = event
  return transaction(db, () => {
    const receipt = db.prepare('SELECT * FROM media_revocation_receipts WHERE tenant_id=? AND event_id=?')
      .get(tenantId, eventId)
    if (receipt) {
      if (receipt.payload_sha256 !== claims.bodySha256) deny(409, 'EVENT_CONFLICT')
      return JSON.parse(receipt.receipt_json)
    }
    consume(db, claims)
    const old = current(db, event)
    const result = { eventId, employmentEpoch, status: 'applied', revokedSessions: 0 }
    if (!old) {
      result.status = 'already_converged'
    } else if (old.employment_epoch > employmentEpoch) {
      result.status = 'ignored_stale_epoch'
    } else if (old.employment_epoch === employmentEpoch && sessionVersion < old.session_version) {
      result.status = 'already_converged'
    } else {
      result.revokedSessions = db.prepare(`UPDATE media_sessions SET revoked_at=? WHERE ${owner} AND revoked_at IS NULL`)
        .run(now, ...subject(event)).changes
      if (old.employment_epoch === employmentEpoch && sessionVersion > old.session_version) {
        db.prepare(`UPDATE media_principals SET session_version=? WHERE ${owner}`)
          .run(sessionVersion, ...subject(event))
      }
    }
    audit(db, event, event.eventType, eventId, result.status, now)
    if (old) {
      db.prepare('INSERT INTO media_revocation_receipts VALUES(?,?,?,?,?,?)')
        .run(...subject(event), eventId, claims.bodySha256, JSON.stringify(result), now)
    }
    return result
  })
}
