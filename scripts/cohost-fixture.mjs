import { generateKeyPairSync,randomBytes,randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createMediaApiServer } from '../server/api.mjs'
import { MiB } from '../server/storage/storage-contract.mjs'
import { ensure } from './ops-common.mjs'
import { insertApproval,budgetMonth,createCostLedger } from '../server/ai/cost-ledger.mjs'
import { transaction } from '../server/db/connection.mjs'
import { sha256 } from '../shared/contracts/office-identity-v1.mjs'
import { createLedger } from '../server/feishu/sync-ledger.mjs'
import { assertWritable } from '../server/feishu/kb-targets.mjs'

export const actor = { tenantId:'test-load',personId:'test-ops',employmentEpoch:1,grantVersion:1,authzVersion:1 }
export const noon = Date.parse('2026-12-21T12:00:00+08:00')
export function seed(db) {
  db.exec(`INSERT INTO media_principals VALUES('test-load','test-ops',1,1,1,'active','["member"]',1);
    INSERT INTO media_principals VALUES('test-load','test-editor',1,1,1,'active','["member"]',1);
    INSERT INTO media_role_grants VALUES('test-load','test-ops',1,1,1,'test-project','test-line','ops',NULL,NULL,NULL);
    INSERT INTO media_account_grants VALUES('test-load','test-ops',1,1,1,'test-project','test-line','test-account',1,NULL,NULL);
    INSERT INTO videos VALUES('test-load','TEST-LOAD-1','test-project','test-line','test-account',1,0);
    INSERT INTO video_cards(tenant_id,video_id,destination_id,topic_title,business_date,creator_person_id,
      assigned_editor_id,assigned_reviewer_id,publish_policy_mode,archive_status,created_at,updated_at)
      VALUES('test-load','TEST-LOAD-1','duanzong_b','test','2026-12-21','test-ops','test-editor','test-ops','mixed','active',1,1);
    INSERT INTO project_budgets VALUES('test-load','test-project','2026-12',1000,0,0,1,1,1)`)
}
export function approve(db,id,task='doubao_asr') {
  const video = db.prepare("SELECT * FROM videos WHERE video_id='TEST-LOAD-1' AND tenant_id='test-load'").get()
  transaction(db,() => insertApproval({ db,tenant:actor.tenantId,person:actor.personId,now:noon,actor,key:id },
    video,budgetMonth(noon),{ task,estimatedFen:5,approvedLimitFen:5 },id,sha256(id)))
  return createCostLedger(db,actor.tenantId,() => noon)
}

export function syncIncrement(db,revision) {
  const ledger = createLedger(db,['test-load','TEST-LOAD-1','canonical'],sha256(String(revision)))
  const target = { destinationId:'test-destination',spaceId:'1',parentNodeToken:'test-parent',
    projectionPolicy:'employee_safe_v1',aclPolicyVersion:'test-acl' }
  const node = { node_token:'test-node',obj_token:'test-document' }
  assertWritable(db,'TEST-LOAD-1',node.node_token,node.obj_token)
  ledger.lock(target)
  if (!ledger.binding()) {
    ledger.reserve('test-title')
    ledger.transition('REMOTE_CONFIRMED',node)
    ledger.bind(node,target,1)
  }
  const block = { local:'test-item',id:'test-block',parent:'test-document',type:2,
    fingerprint:sha256('test-'+revision),source:sha256(String(revision)) }
  ledger.save({anchorId:'test-anchor',protected:false},[block],ledger.blocks().length===0)
  ledger.finish('synced',{conflicts:[]},revision,1)
  return ledger.binding().last_complete_revision
}

// This identity exists only in the scratch database. Separate the upload video
// from the one whose version is pinned by the concurrent cost approvals.
export async function uploadFixture(db,storage) {
  db.exec(`INSERT INTO media_principals VALUES('test-load','test-shooter',1,1,1,'active','["member"]',1);
    INSERT INTO media_role_grants VALUES('test-load','test-editor',1,1,1,'test-project','test-line','editor',NULL,NULL,NULL);
    INSERT INTO media_account_grants VALUES('test-load','test-editor',1,1,1,'test-project','test-line','test-account',0,NULL,NULL);
    INSERT INTO videos VALUES('test-load','TEST-UPLOAD-1','test-project','test-line','test-account',1,0);
    INSERT INTO video_cards(tenant_id,video_id,destination_id,topic_title,business_date,creator_person_id,
      assigned_shooter_id,assigned_editor_id,publish_policy_mode,archive_status,created_at,updated_at)
      VALUES('test-load','TEST-UPLOAD-1','duanzong_b','test','2026-12-21','test-ops','test-shooter','test-editor','mixed','active',1,1);
    INSERT INTO shoot_handoffs(tenant_id,video_id,raw_version,handoff_id,shooter_person_id,assigned_editor_id,
      share_url,status,accepted_by_editor_id,accepted_at,created_at) VALUES('test-load','TEST-UPLOAD-1',1,'test-handoff',
      'test-shooter','test-editor','https://example.invalid/test','accepted','test-editor',1,1)`)
  const token = randomBytes(32).toString('base64url')
  db.prepare("INSERT INTO media_sessions VALUES('test-load','test-editor',1,1,1,1,'test-session',?,?,NULL)")
    .run(sha256(token),Date.now()+900000)
  const authorization = 'Bearer '+token
  const origin = 'https://example.invalid'
  const keys = () => ({test:generateKeyPairSync('ed25519').publicKey})
  const api = createMediaApiServer({port:0,officeOrigin:origin,trustedExchangeKeys:keys(),trustedEventKeys:keys()},
    {db,storage,authorityClient:{checkAuthorization:async () => ({status:'VALID'})}})
  api.start()
  await once(api,'listening')
  const base = 'http://127.0.0.1:'+api.address().port
  async function request(path,data) {
    const binary = Buffer.isBuffer(data)
    const response = await fetch(base+path,{method:binary?'PUT':'POST',redirect:'error',signal:AbortSignal.timeout(15000),
      headers:{authorization,origin,'x-csrf-token':sha256(authorization),'idempotency-key':randomUUID(),
        'content-type':binary?'application/octet-stream':'application/json'},
      body:binary?data:JSON.stringify(data)})
    const result = await response.json()
    ensure(response.ok,'UPLOAD_REQUEST_FAILED')
    return result
  }
  async function upload() {
    const path = '/media/api/v1/uploads/sessions'
    const {videoId,cutVersionId} = await request('/media/api/v1/videos/TEST-UPLOAD-1/cut-reservations',
      {rawVersion:1,stage:'fine_cut'})
    const {sessionId,sessionVersion} = await request(path,{videoId,cutVersionId,cutVersion:1,expectedSizeBytes:9*MiB})
    const session = path+'/'+sessionId
    for (const partNumber of [1,2]) {
      const {parts:[part]} = await request(session+'/parts',{sessionVersion,partNumbers:[partNumber]})
      await request(part.url,Buffer.alloc(part.contentLength,7))
    }
    const receipt = await request(session+'/complete',{sessionVersion})
    ensure(receipt.status==='completed' && receipt.jobId)
  }
  return {upload,close:() => new Promise(done => api.close(done))}
}
