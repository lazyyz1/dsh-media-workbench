import { FULL,SAFE,assertWritable,validateTarget } from '../server/feishu/kb-targets.mjs'
import { loadConfig } from '../server/config.mjs'
import { createAuthorityClient, checkAuthority } from '../server/auth/authorization.mjs'
import { objectPolicy } from '../server/auth/object-policy.mjs'
import { deny } from '../server/auth/office-verifier.mjs'

// Inject this guard into the sync engine. Starting a Worker never claims a job.
export function createDossierJobGuard({ db, tenantId, jobId, config, authorityClient = createAuthorityClient(config ?? loadConfig(), 'media-worker'), assertAcl, isolation }) {
  function local({ actor, videoId, version, dossierKind, projectionPolicy, binding, target, action }) {
    const job = db.prepare(`SELECT j.person_id personId,j.employment_epoch employmentEpoch,
      j.grant_version grantVersion,j.authz_version authzVersion,p.plugin_roles access
      FROM outbox_jobs j JOIN media_principals p USING(tenant_id,person_id,employment_epoch,grant_version,authz_version)
      WHERE j.tenant_id=? AND j.job_id=? AND j.video_id=? AND j.video_version=? AND j.action='dossier.sync'
      AND j.status IN ('pending','running','retry') AND p.employment_status='active'`).get(tenantId,jobId,videoId,version)
    if (actor.tenantId !== tenantId || actor.personId !== job?.personId || !job || action !== 'dossier.sync'
      || !JSON.parse(job.access).includes('member') || target.tenantId !== tenantId || dossierKind !== 'canonical')
      deny(403,'JOB_FORBIDDEN')
    try {
      validateTarget(db,target,videoId,projectionPolicy,isolation)
      if (binding) {
        assertWritable(db,binding.node_token,binding.document_id)
        if (binding.tenant_id !== tenantId || binding.video_id !== videoId || binding.dossier_kind !== dossierKind
          || binding.projection_policy !== projectionPolicy || binding.destination_id !== target.destinationId
          || binding.space_id !== target.spaceId || binding.parent_node_token !== target.parentNodeToken
          || binding.acl_policy_version !== target.aclPolicyVersion) deny(403,'JOB_FORBIDDEN')
      }
    } catch { deny(403,'JOB_FORBIDDEN') }
    const video = db.prepare('SELECT * FROM videos WHERE tenant_id=? AND video_id=? AND version=?')
      .get(tenantId,videoId,version)
    if (!video) deny(409,'VERSION_CONFLICT')
    const principal = { tenantId, personId: job.personId, employmentEpoch: job.employmentEpoch,
      grantVersion: job.grantVersion, authzVersion: job.authzVersion }
    const grants = objectPolicy(db,principal,{ videoId })
    if (!grants.allowedActions.includes('dossier.sync') ||
      !(projectionPolicy === SAFE || projectionPolicy === FULL && grants.canViewFunds)) deny(403,'JOB_FORBIDDEN')
    return principal
  }
  return async context => {
    const principal = local(context)
    if (typeof assertAcl !== 'function' || await assertAcl(context) !== true
      || !await checkAuthority(authorityClient,principal,'dossier.sync')) deny(403,'JOB_FORBIDDEN')
    local(context)
    return true
  }
}
