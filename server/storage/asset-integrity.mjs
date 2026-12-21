import { checkAuthority } from '../auth/authorization.mjs'
import { objectPolicy } from '../auth/object-policy.mjs'
import { audit } from '../auth/session-service.mjs'
import { transaction } from '../db/connection.mjs'
import { allowed, conflict, found, ids } from '../services/workflow.mjs'
import { objectVersion } from './storage-contract.mjs'

export const recoveryMs = 7*86400000

async function authorize({ actor,authorized,authorityClient,assetId },action) {
  ids(assetId)
  allowed(authorized===true && actor && await checkAuthority(authorityClient,actor,action))
}

function checkDependencies({ db,actor,assetId },expected) {
  const tenant = actor.tenantId
  const asset = found(db.prepare(`SELECT a.*,c.archive_status FROM media_assets a JOIN video_cards c
    USING(tenant_id,video_id) WHERE tenant_id=? AND asset_id=?`).get(tenant,assetId))
  const policy = objectPolicy(db,actor,{ videoId:asset.video_id })
  allowed(policy.domainRoles.includes('admin') && policy.allowedActions.includes('video.read'))
  conflict(asset.lifecycle_status===expected && !asset.retention_locked && asset.archive_status==='archived','ASSET_LOCKED')
  const dependent = db.prepare(`SELECT 1 FROM media_assets a WHERE a.tenant_id=? AND a.asset_id=? AND (
    EXISTS (SELECT 1 FROM cut_versions c WHERE c.tenant_id=a.tenant_id AND c.video_id=a.video_id AND
      ((c.cut_version_id=a.cut_version_id AND c.status IN ('ready_for_review','approved','processing','revoked_frozen'))
      OR a.asset_id IN (c.source_asset_id,c.proxy_asset_id))) OR
    EXISTS (SELECT 1 FROM approvals p WHERE p.tenant_id=a.tenant_id AND (p.cut_version_id=a.cut_version_id
      OR a.asset_id IN (p.source_asset_id,p.proxy_asset_id))) OR
    EXISTS (SELECT 1 FROM publish_tasks p WHERE p.tenant_id=a.tenant_id AND p.source_asset_id=a.asset_id) OR
    EXISTS (SELECT 1 FROM performance_snapshots s WHERE s.tenant_id=a.tenant_id AND s.source_asset_id=a.asset_id) OR
    EXISTS (SELECT 1 FROM ai_jobs j WHERE j.tenant_id=a.tenant_id AND j.video_id=a.video_id
      AND j.status NOT IN ('SETTLED','CANCELLED')) OR
    EXISTS (SELECT 1 FROM media_assets d WHERE d.tenant_id=a.tenant_id AND d.derived_from_asset_id=a.asset_id
      AND d.lifecycle_status<>'deleted') OR
    EXISTS (SELECT 1 FROM worker_jobs w WHERE w.tenant_id=a.tenant_id AND w.video_id=a.video_id
      AND w.status IN ('running','pending','retry')))`).get(tenant,assetId)
  conflict(!dependent,'ASSET_IN_USE')
  return asset
}

function transition(ctx,from,to,action,now) {
  const { db,actor,assetId } = ctx
  conflict(db.prepare('UPDATE media_assets SET lifecycle_status=? WHERE tenant_id=? AND asset_id=? AND lifecycle_status=?')
    .run(to,actor.tenantId,assetId,from).changes===1)
  audit(db,actor,action,assetId,to,now)
  return { assetId,status:to }
}

export async function requestAssetDeletion(ctx) {
  await authorize(ctx,'asset.delete.request')
  return transaction(ctx.db,() => {
    checkDependencies(ctx,'verified')
    const now = Date.now()
    return { ...transition(ctx,'verified','pending_delete','asset.delete.request',now),recoverUntil:now+recoveryMs }
  })
}

function pending(ctx) {
  const { db,actor,assetId } = ctx
  const asset = checkDependencies(ctx,'pending_delete')
  const request = found(db.prepare(`SELECT created_at FROM media_audit_events WHERE tenant_id=? AND object_id=?
    AND action='asset.delete.request' AND status='pending_delete' ORDER BY rowid DESC LIMIT 1`).get(actor.tenantId,assetId))
  const executing = db.prepare(`SELECT 1 FROM media_audit_events WHERE tenant_id=? AND object_id=?
    AND action='asset.delete.intent'`).get(actor.tenantId,assetId)
  conflict(!executing,'DELETE_RECONCILIATION_REQUIRED')
  return { asset,recoverUntil:request.created_at+recoveryMs }
}

export async function restorePendingAsset(ctx) {
  await authorize(ctx,'asset.restore')
  return transaction(ctx.db,() => {
    const { recoverUntil } = pending(ctx)
    conflict(Date.now()<recoverUntil,'RECOVERY_EXPIRED')
    return transition(ctx,'pending_delete','verified','asset.restore',Date.now())
  })
}

export async function executeAssetDeletion(ctx) {
  await authorize(ctx,'asset.delete.execute')
  const { db,storage,actor,assetId } = ctx
  const ref = transaction(db,() => {
    const { asset,recoverUntil } = pending(ctx)
    conflict(Date.now()>=recoverUntil,'RECOVERY_ACTIVE')
    conflict(storage.bucket===asset.bucket && storage.region===asset.region,'STORAGE_MISMATCH')
    audit(db,actor,'asset.delete.intent',assetId,'pending_delete',Date.now())
    return { objectKey:asset.object_key,objectVersionId:objectVersion(asset.object_version_id) }
  })
  // Unknown provider results stay fenced for manual reconciliation, never automatic resubmission.
  await storage.deleteObject(ref)
  return transaction(db,() => transition(ctx,'pending_delete','deleted','asset.delete.execute',Date.now()))
}
