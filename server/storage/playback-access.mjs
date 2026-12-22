import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { sha256 } from '../../shared/contracts/office-identity-v1.mjs'
import { localSession, requireAuthorized } from '../auth/authorization.mjs'
import { reviewMandate } from '../auth/object-policy.mjs'
import { transaction } from '../db/connection.mjs'
import { allowed, check, conflict, found, permit, shape } from '../services/workflow.mjs'
import { assertStorageAdapter, byteRange, ensure, MiB, objectVersion } from './storage-contract.mjs'

export function resolveProxy(ctx,{ videoId,cutVersionId }) {
  const { db,tenant,actor,storage } = ctx
  const { domainRoles } = permit(ctx,{ videoId },'video.read')
  const video = found(db.prepare('SELECT * FROM videos WHERE tenant_id=? AND video_id=?').get(tenant,videoId))
  const card = found(db.prepare('SELECT * FROM video_cards WHERE tenant_id=? AND video_id=?').get(tenant,videoId))
  const cut = found(db.prepare('SELECT * FROM cut_versions WHERE tenant_id=? AND video_id=? AND cut_version_id=?')
    .get(tenant,videoId,cutVersionId))
  allowed(card.archive_status!=='frozen_revoked' && cut.status!=='revoked_frozen' &&
    (reviewMandate(db,actor,video,card,cut,domainRoles,Date.now())!==undefined ||
      domainRoles.includes('editor') && actor.personId===cut.editor_person_id && card.assigned_editor_id===actor.personId))
  const asset = found(db.prepare(`SELECT * FROM media_assets WHERE tenant_id=? AND video_id=? AND cut_version_id=?
    AND asset_id=? AND asset_kind='proxy_720p' AND lifecycle_status='verified' AND derived_from_asset_id=?`)
    .get(tenant,videoId,cutVersionId,cut.proxy_asset_id,cut.source_asset_id))
  conflict(asset.bucket===storage.bucket && asset.region===storage.region && asset.size_bytes>0,'PROXY_CHANGED')
  return { videoId,cutVersionId,proxyAssetId:asset.asset_id,objectVersionId:objectVersion(asset.object_version_id),
    objectKey:asset.object_key,sizeBytes:asset.size_bytes }
}

export function createPlaybackAccess() {
  const handles = new Map()
  function bound(ctx,handle,renew=false) {
    const grant = handles.get(handle)
    allowed(grant && grant.owner===sha256(JSON.stringify(ctx.actor)) && grant.expiresAt+(renew ? 60000 : 0)>Date.now())
    const current = resolveProxy(ctx,grant.proxy)
    conflict(JSON.stringify(current)===JSON.stringify(grant.proxy),'PROXY_CHANGED')
    return current
  }
  return {
    async issue(env,params,b,key) {
      shape(b,[],['handle'])
      const { db,storage,req } = env
      assertStorageAdapter(storage)
      const actor = await requireAuthorized(req,{ ...env,action:'video.read',sensitive:true })
      const tenant = actor.tenantId
      const ctx = { ...env,tenant,actor }
      const proxy = b.handle===undefined ? resolveProxy(ctx,params) : bound(ctx,b.handle,true)
      conflict(proxy.videoId===params.videoId && proxy.cutVersionId===params.cutVersionId)
      const now = Date.now()
      for (const [id,g] of handles) if (g.expiresAt+60000<=now) handles.delete(id)
      check(handles.size<4096,'PLAYBACK_LIMIT')
      const auditId = sha256(JSON.stringify(['workflow',tenant,actor.personId,key]))
      const requestHash = sha256(JSON.stringify([actor,proxy,b.handle]))
      const handle = transaction(db,() => {
        const prior = db.prepare('SELECT status FROM media_audit_events WHERE tenant_id=? AND audit_id=?').get(tenant,auditId)
        if (prior) {
          conflict(JSON.parse(prior.status).requestHash===requestHash,'IDEMPOTENCY_CONFLICT')
          const active = [...handles.entries()].find(([,g]) => g.auditId===auditId && g.expiresAt>now)
          conflict(active,'HANDLE_EXPIRED')
          return active[0]
        }
        db.prepare('INSERT INTO media_audit_events VALUES(?,?,?,?,?,?,?)')
          .run(tenant,actor.personId,auditId,'playback.issue',proxy.proxyAssetId,JSON.stringify({ requestHash }),now)
        return randomUUID()
      })
      if (!handles.has(handle)) handles.set(handle,{ owner:sha256(JSON.stringify(actor)),auditId,proxy,expiresAt:now+120000 })
      return { handle,expiresAt:handles.get(handle).expiresAt,...params,proxyAssetId:proxy.proxyAssetId }
    },
    async stream(env,handle) {
      const { req,res,storage,db } = env
      assertStorageAdapter(storage)
      const actor = await requireAuthorized(req,{ ...env,action:'video.read',sensitive:true })
      const ctx = { ...env,tenant:actor.tenantId,actor }
      const ref = bound(ctx,handle)
      const cancel = new AbortController()
      res.once('close',() => cancel.abort())
      const signal = cancel.signal
      const head = await storage.headObject({ ...ref,signal })
      ensure(head.objectVersionId===ref.objectVersionId && head.sizeBytes===ref.sizeBytes)
      const range = byteRange(req.method==='HEAD' ? undefined : req.headers.range,ref.sizeBytes)
      const headers = { 'content-type':'video/mp4','accept-ranges':'bytes','cache-control':'private, no-store',
        'content-length':range.length,'x-content-type-options':'nosniff' }
      if (range.contentRange) headers['content-range'] = range.contentRange
      function verify() {
        localSession(req,db)
        bound(ctx,handle)
      }
      verify()
      if (req.method==='HEAD' || range.status===416) {
        res.writeHead(range.status,headers)
        return res.end()
      }
      for (let start=range.start; start<=range.end; start+=2*MiB) {
        const end = Math.min(start+2*MiB-1,range.end)
        signal.throwIfAborted()
        const chunk = await storage.getObjectRange({ ...ref,signal,range:`bytes=${start}-${end}` })
        ensure(chunk.status===206 && chunk.objectVersionId===ref.objectVersionId &&
          chunk.contentRange===`bytes ${start}-${end}/${ref.sizeBytes}` && chunk.body.length===end-start+1)
        verify()
        if (!res.headersSent) res.writeHead(range.status,headers)
        if (!res.write(chunk.body)) await once(res,'drain',{ signal })
      }
      res.end()
    },
  }
}
