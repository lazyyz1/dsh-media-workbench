import { localSession,requireAuthorized } from '../auth/authorization.mjs'
import { currentCut,readImage } from '../ai/evidence.mjs'
import { allowed,conflict,found } from '../services/workflow.mjs'
import { resolveProxy } from './playback-access.mjs'
import { localPreviewReader } from './storage-contract.mjs'

// Future cache adapters must be explicitly approved and supply immutable
// local reads by version. A miss must never trigger a network read, a new
// transcode, or an analysis. Today this capability exists only offline.
export const previewReader=env=>env.previewOffline===true && localPreviewReader(env.storage)
const limit=512*1024
function frameFor(ctx,params) {
  const {db,tenant,reader}=ctx
  const {videoId,cutVersionId,frameIndex}=params
  if(frameIndex!==undefined && !/^[0-3]$/.test(frameIndex)) return
  // The same object policy as playback, plus the current accepted source,
  // verified source/proxy digests and evidence from the successful worker.
  const proxy=resolveProxy({...ctx,storage:reader},params)
  const {source}=currentCut(db,{tenantId:tenant,videoId,cutVersionId})
  const frame=db.prepare(`SELECT f.* FROM media_assets f
    JOIN worker_jobs w ON w.tenant_id=f.tenant_id AND w.video_id=f.video_id AND w.action='media.process'
      AND w.status='succeeded' AND w.revoked_at IS NULL AND w.input_snapshot_json->>'cutVersionId'=f.cut_version_id
    JOIN media_audit_events a ON a.tenant_id=f.tenant_id AND a.action='media.verified' AND a.object_id=w.worker_job_id
      AND a.status->>'$.result.sourceAssetId'=f.derived_from_asset_id AND a.status->>'$.result.proxyAssetId'=?
    JOIN json_each(a.status,'$.result.frames') witness ON witness.value->>'id'=f.asset_id
    WHERE f.tenant_id=? AND f.video_id=? AND f.cut_version_id=? AND f.derived_from_asset_id=?
      AND f.asset_kind='keyframe' AND f.derivation_recipe_version='proxy-frame-jpeg-v1'
      AND f.lifecycle_status='verified' AND f.verified_at IS NOT NULL AND f.size_bytes BETWEEN 5 AND ?
      AND f.bucket=? AND f.region=? AND (? IS NULL OR witness.key=?) ORDER BY CASE WHEN witness.key=0 THEN 1 ELSE 0 END,witness.key LIMIT 1`)
    .get(proxy.proxyAssetId,tenant,videoId,cutVersionId,source.asset_id,limit,reader.bucket,reader.region,frameIndex??null,Number(frameIndex??0))
  if (frame?.object_key===['tenants',tenant,'videos',videoId,'cuts',cutVersionId,'keyframe',frame?.asset_id].join('/') &&
      reader.present(frame)) return frame
}

// A missing or unhealthy optional preview must not break the workbench.
function available(ctx,params) {
  try {return frameFor(ctx,params)}
  catch {return undefined}
}
export const hasPreview=(ctx,params)=>!!ctx.reader && !!available(ctx,params)

export async function preview(env,params) {
  const reader=found(previewReader(env) || null)
  const {req,db}=env
  const actor=await requireAuthorized(req,{...env,action:'video.read',sensitive:true})
  const ctx={db,actor,tenant:actor.tenantId,reader}
  const frame=available(ctx,params)
  allowed(frame)
  const image=await readImage(reader,frame)
  conflict(image.mime==='image/jpeg','INVALID_IMAGE')
  // No part of this response is released before the post-read auth check.
  const current=localSession(req,db)
  allowed(JSON.stringify(current)===JSON.stringify(actor))
  const again=available({...ctx,actor:current},params)
  allowed(again && again.asset_id===frame.asset_id && again.object_version_id===frame.object_version_id && again.sha256===frame.sha256)
  return {videoId:params.videoId,cutVersionId:params.cutVersionId,mime:image.mime,base64:image.bytes.toString('base64')}
}
