import {join} from 'node:path'
import {readFile,lstat} from 'node:fs/promises'
import {localSession,requireAuthorized} from '../auth/authorization.mjs'
import {resolveProxy} from '../storage/playback-access.mjs'
import {currentCut,activeTranscript} from '../ai/evidence.mjs'
import {validateStory} from '../ai/tasks.mjs'
import {sha256} from '../../shared/contracts/office-identity-v1.mjs'
import {allowed,conflict,found} from './workflow.mjs'

// Text and measurements are read on demand, under the same current-version
// authorization as playback. Never expose a filesystem path, storage key or provider reply.
export async function creativeView(env,{videoId,cutVersionId}){
  const {db,req,storage,archiveRoot}=env
  const actor=await requireAuthorized(req,{...env,action:'video.read',sensitive:true})
  const tenant=actor.tenantId,scope={tenantId:tenant,videoId,cutVersionId}
  const check=()=>{
    allowed(JSON.stringify(localSession(req,db))===JSON.stringify(actor))
    found(storage)
    resolveProxy({db,tenant,actor,storage},scope)
    const pair=currentCut(db,scope)
    allowed(pair.cut.stage==='fine_cut'&&pair.cut.status==='approved')
    return pair
  }
  const {source,cut}=check()
  const receipt=db.prepare(`SELECT status FROM media_audit_events WHERE tenant_id=? AND action='media.verified'
    AND json_valid(status) AND status->>'$.result.sourceAssetId'=? AND status->>'$.result.proxyAssetId'=?`)
    .get(tenant,source.asset_id,cut.proxy_asset_id)
  const proof=receipt?JSON.parse(receipt.status).result:null
  const frames=(proof?.frames??[]).map(({timeSec})=>timeSec)
  const transcript=activeTranscript(db,scope)
  const cues=transcript?JSON.parse(transcript.segments_json).slice(0,500).map(({startMs,endMs,text})=>({startMs,endMs,text:text.slice(0,500)})):[]
  const result={videoId,cutVersionId,cutVersion:cut.version,durationMs:source.duration_ms,
    frames,craft:proof?.craft??null,cues,cueCount:transcript?JSON.parse(transcript.segments_json).length:0}
  if(!archiveRoot || !transcript)return result
  const completed=db.prepare(`SELECT w.input_snapshot_json raw,w.input_sha256 hash
    FROM worker_jobs w JOIN media_audit_events a ON a.tenant_id=w.tenant_id AND a.object_id=w.worker_job_id
    AND a.action='pipeline.complete' AND a.status='synced' WHERE w.tenant_id=? AND w.video_id=? AND w.status='succeeded'
    AND w.action='dossier.sync' AND w.revoked_at IS NULL AND json_valid(w.input_snapshot_json)
    AND w.input_snapshot_json->>'cutVersionId'=? ORDER BY a.rowid DESC LIMIT 1`).get(tenant,videoId,cutVersionId)
  if(!completed||sha256(completed.raw)!==completed.hash)return result
  const input=JSON.parse(completed.raw)
  const id=input.jobs?.video_story_analysis
  if(!id || input.tenantId!==tenant || input.videoId!==videoId || input.sourceAssetId!==source.asset_id ||
    input.transcriptId!==transcript.transcript_id || input.cutVersion!==cut.version)return result
  const settled=db.prepare(`SELECT e.status FROM media_audit_events e JOIN ai_jobs j ON j.tenant_id=e.tenant_id
    AND j.ai_job_id=e.object_id WHERE e.tenant_id=? AND e.action='ai.result' AND e.object_id=? AND j.video_id=?
    AND j.status='SETTLED' AND j.revoked_at IS NULL`).get(tenant,id,videoId)
  if(!settled)return result
  const file=join(archiveRoot,sha256(JSON.stringify([tenant,id]))+'.result')
  const info=await lstat(file).catch(()=>null)
  if(!info || !info.isFile() || info.size>512*1024){check();return result}
  const bytes=await readFile(file)
  const fresh=check()
  conflict(fresh.cut.version===cut.version && sha256(bytes)===JSON.parse(settled.status).digest,'RESULT_MISMATCH')
  const {analysis}=validateStory(db,input,JSON.parse(bytes).output)
  const at=item=>{
    const frameIndex=(proof?.frames??[]).findIndex(f=>f.id===item.evidence_id)
    return frameIndex===-1?null:Math.round(frames[frameIndex]*1000)
  }
  result.analysis={verdict:analysis.verdict?.text??null,
    hypotheses:(analysis.hypotheses??[]).map(h=>({text:h.text,timeMs:at(h)})),
    suggestions:analysis.recommendations.map(s=>({role:s.role,action:s.action,timeMs:at(s)}))}
  return result
}
