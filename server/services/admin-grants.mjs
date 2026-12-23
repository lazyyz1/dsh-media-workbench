import { randomUUID } from 'node:crypto'
import { audit } from '../auth/session-service.mjs'
import { navigationPolicy } from '../auth/object-policy.mjs'
import { allowed, check, conflict, found, permit, receipt, shape } from './workflow.mjs'

const VALID_ROLES = new Set(['boss', 'ops', 'shooter', 'editor', 'media_buyer', 'admin', 'acting_reviewer'])
const NO_FUNDS_ROLES = new Set(['shooter', 'editor', 'admin'])

function requireGrantAdmin(db, actor) {
  const nav = navigationPolicy(db, actor)
  if (nav.domainRoles.some(r => r === 'boss' || r === 'admin')) return
  const p = db.prepare("SELECT plugin_roles FROM media_principals WHERE tenant_id=? AND person_id=? AND employment_status='active'")
    .get(actor.tenantId, actor.personId)
  const roles = p ? JSON.parse(p.plugin_roles || '[]') : []
  allowed(Array.isArray(roles) && roles.includes('access_admin'))
}

export function listDomainGrants(ctx) {
  const { db, actor, tenant } = ctx
  requireGrantAdmin(db, actor)
  const principals = db.prepare(`SELECT p.person_id personId, p.employment_epoch employmentEpoch,
    p.grant_version grantVersion, p.authz_version authzVersion, p.employment_status status, p.plugin_roles pluginRolesJson,
    l.display_name displayName
    FROM media_principals p
    LEFT JOIN crew_display_labels l ON l.tenant_id=p.tenant_id AND l.person_id=p.person_id AND l.employment_epoch=p.employment_epoch
    WHERE p.tenant_id=? ORDER BY p.person_id`).all(tenant)
  const roles = db.prepare(`SELECT person_id personId, employment_epoch employmentEpoch, grant_version grantVersion,
    authz_version authzVersion, project_id projectId, business_line businessLine, role
    FROM media_role_grants WHERE tenant_id=? AND revoked_at IS NULL AND video_id IS NULL`).all(tenant)
  const accounts = db.prepare(`SELECT person_id personId, employment_epoch employmentEpoch, grant_version grantVersion,
    authz_version authzVersion, project_id projectId, business_line businessLine, account_id accountId, can_view_funds canViewFunds
    FROM media_account_grants WHERE tenant_id=? AND revoked_at IS NULL`).all(tenant)
  return {
    principals: principals.map(p => ({
      personId: p.personId,
      displayName: p.displayName ?? null,
      employmentEpoch: p.employmentEpoch,
      grantVersion: p.grantVersion,
      authzVersion: p.authzVersion,
      status: p.status,
      pluginRoles: JSON.parse(p.pluginRolesJson || '[]'),
      roles: roles.filter(r => r.personId === p.personId && r.employmentEpoch === p.employmentEpoch
        && r.grantVersion === p.grantVersion && r.authzVersion === p.authzVersion)
        .map(({ projectId, businessLine, role }) => ({ projectId, businessLine, role })),
      accounts: accounts.filter(a => a.personId === p.personId && a.employmentEpoch === p.employmentEpoch
        && a.grantVersion === p.grantVersion && a.authzVersion === p.authzVersion)
        .map(({ projectId, businessLine, accountId, canViewFunds }) => ({ projectId, businessLine, accountId, canViewFunds: canViewFunds === 1 })),
    })),
  }
}

export function saveDomainGrants(ctx, _params, body) {
  shape(body, ['personId', 'employmentEpoch', 'grantVersion', 'roles', 'accounts'], ['displayName', 'reason'])
  const { db, actor, tenant, now } = ctx
  requireGrantAdmin(db, actor)
  permit(ctx, { scope: 'web' }, 'web.read')
  check(typeof body.personId === 'string' && body.personId.length > 0 && body.personId.length <= 128)
  check(Number.isSafeInteger(body.employmentEpoch) && body.employmentEpoch >= 0)
  check(Number.isSafeInteger(body.grantVersion) && body.grantVersion > 0)
  check(Array.isArray(body.roles) && body.roles.length <= 32)
  check(Array.isArray(body.accounts) && body.accounts.length <= 64)

  const target = found(db.prepare('SELECT * FROM media_principals WHERE tenant_id=? AND person_id=?').get(tenant, body.personId))
  conflict(target.employment_status === 'active', 'PRINCIPAL_INACTIVE')
  // Strict anti-resurrection check: caller must match exact current epoch & grant version.
  conflict(target.employment_epoch === body.employmentEpoch && target.grant_version === body.grantVersion, 'GRANT_VERSION_CONFLICT')

  const hasNoFundsRole = body.roles.some(r => NO_FUNDS_ROLES.has(r?.role))
  for (const r of body.roles) {
    shape(r, ['projectId', 'businessLine', 'role'])
    check(VALID_ROLES.has(r.role) && typeof r.projectId === 'string' && r.projectId.length > 0 && typeof r.businessLine === 'string' && r.businessLine.length > 0)
  }
  for (const a of body.accounts) {
    shape(a, ['projectId', 'businessLine', 'accountId', 'canViewFunds'])
    check(typeof a.projectId === 'string' && a.projectId.length > 0 && typeof a.businessLine === 'string' && a.businessLine.length > 0
      && typeof a.accountId === 'string' && a.accountId.length > 0 && typeof a.canViewFunds === 'boolean')
    if (a.canViewFunds && hasNoFundsRole) conflict(false, 'FUNDS_ROLE_CONFLICT')
  }

  // Revoke prior live grants for this principal and bump authz_version atomically.
  const nextAuthz = target.authz_version + 1
  db.prepare(`UPDATE media_role_grants SET revoked_at=? WHERE tenant_id=? AND person_id=? AND revoked_at IS NULL AND video_id IS NULL`)
    .run(now, tenant, target.person_id)
  db.prepare(`UPDATE media_account_grants SET revoked_at=? WHERE tenant_id=? AND person_id=? AND revoked_at IS NULL`)
    .run(now, tenant, target.person_id)
  db.prepare(`UPDATE media_principals SET authz_version=? WHERE tenant_id=? AND person_id=?`)
    .run(nextAuthz, tenant, target.person_id)

  const insRole = db.prepare(`INSERT INTO media_role_grants(tenant_id,person_id,employment_epoch,grant_version,authz_version,
    project_id,business_line,role,video_id,expires_at,revoked_at) VALUES(?,?,?,?,?,?,?,?,NULL,NULL,NULL)`)
  for (const r of body.roles) {
    insRole.run(tenant, target.person_id, target.employment_epoch, target.grant_version, nextAuthz, r.projectId, r.businessLine, r.role)
  }
  const insAcct = db.prepare(`INSERT INTO media_account_grants(tenant_id,person_id,employment_epoch,grant_version,authz_version,
    project_id,business_line,account_id,can_view_funds,expires_at,revoked_at) VALUES(?,?,?,?,?,?,?,?,?,NULL,NULL)`)
  for (const a of body.accounts) {
    insAcct.run(tenant, target.person_id, target.employment_epoch, target.grant_version, nextAuthz,
      a.projectId, a.businessLine, a.accountId, a.canViewFunds ? 1 : 0)
  }
  if (typeof body.displayName === 'string' && body.displayName.trim().length > 0 && body.displayName.trim().length <= 40) {
    db.prepare(`INSERT INTO crew_display_labels(tenant_id,person_id,employment_epoch,display_name)
      VALUES(?,?,?,?) ON CONFLICT(tenant_id,person_id,employment_epoch) DO UPDATE SET display_name=excluded.display_name`)
      .run(tenant, target.person_id, target.employment_epoch, body.displayName.trim())
  }
  const id = randomUUID()
  audit(db, actor, 'grant.admin.write', target.person_id, JSON.stringify({
    authzVersion: nextAuthz, roleCount: body.roles.length, accountCount: body.accounts.length,
    reason: typeof body.reason === 'string' ? body.reason.slice(0, 120) : '',
  }), now)
  return receipt(id, {
    personId: target.person_id,
    employmentEpoch: target.employment_epoch,
    grantVersion: target.grant_version,
    authzVersion: nextAuthz,
    roleCount: body.roles.length,
    accountCount: body.accounts.length,
  })
}
