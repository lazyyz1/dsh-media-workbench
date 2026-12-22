import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { setup } from './office.mjs'
import { createMediaApiServer } from '../../server/api.mjs'
import { exchangeSession } from '../../server/auth/session-service.mjs'
import { createLocalStorageAdapter, MiB } from '../../server/storage/storage-contract.mjs'
import { sha256 } from '../../shared/contracts/office-identity-v1.mjs'

export const videoId = 'TEST-DEMO-001'
export const videos = '/videos/'+videoId
export const sessions = '/uploads/sessions'
export const noon = Date.parse('2026-12-21T12:00:00+08:00')
export const capacity = { actualFreeBytes:8192*MiB,freeMemoryBytes:1024*MiB }
export const admin = { tenantId:'test-a',personId:'admin',employmentEpoch:1,authzVersion:1,grantVersion:1 }

export async function workspace(t) {
  await mkdir('generated',{ recursive:true })
  const root = await mkdtemp(resolve('generated','test-media-'))
  t.after(() => rm(root,{ recursive:true,force:true,maxRetries:4 }))
  return root
}

export async function mediaFixture(t,options={}) {
  const env = setup(t)
  const { db,config,signed } = env
  const tokens = {}
  const control = { status:'VALID',checks:0 }
  const authorityClient = { async checkAuthorization() {
    assert.equal(db.isTransaction,false)
    control.checks++
    return { status:control.status }
  } }
  const root = await workspace(t)
  const storage = await createLocalStorageAdapter({ root:join(root,'objects'),pageSize:1,...options })
  for (const [id,role] of Object.entries({ edit:'editor',shoot:'shooter',review:'ops',admin:'admin',other:'editor' })) {
    tokens[id] = 'Bearer '+exchangeSession(signed(undefined,{ personId:id }),env).token
    db.prepare("INSERT INTO media_role_grants VALUES('test-a',?,1,1,1,'project','line',?,NULL,NULL,NULL)").run(id,role)
    db.prepare("INSERT INTO media_account_grants VALUES('test-a',?,1,1,1,'project','line','account',0,NULL,NULL)").run(id)
  }
  db.exec(`INSERT INTO video_cards(tenant_id,video_id,destination_id,topic_title,business_date,creator_person_id,
    assigned_shooter_id,assigned_editor_id,assigned_reviewer_id,publish_policy_mode,archive_status,created_at,updated_at)
    VALUES('test-a','TEST-DEMO-001','duanzong_b','test','2026-12-21','review','shoot','edit','review','mixed','active',1,1);
    INSERT INTO shoot_handoffs(tenant_id,video_id,raw_version,handoff_id,shooter_person_id,assigned_editor_id,
      share_url,status,accepted_by_editor_id,accepted_at,created_at) VALUES('test-a','TEST-DEMO-001',1,'test-handoff',
      'shoot','edit','https://example.invalid/test','accepted','edit',1,1);
    INSERT INTO media_platform_accounts VALUES('test-a','douyin','account')`)
  const api = createMediaApiServer(config,{ db,offline:true,storage,authorityClient,videoPrefix:options.videoPrefix,
    credentialKeys:options.credentialKeys,credentialKeyVersion:options.credentialKeyVersion,dossierAvailable:options.dossierAvailable })
  api.start()
  await once(api,'listening')
  t.after(() => new Promise(resolve => { api.close(resolve); api.closeAllConnections() }))
  const base = 'http://127.0.0.1:'+api.address().port
  const call = (path,opts) => fetch(base+(path.startsWith('/media/') ? '' : '/media/api/v1')+path,opts)
  async function request(path,data,status=200,person='edit',key=randomUUID(),headers={}) {
    const authorization = tokens[person]
    const binary = Buffer.isBuffer(data)
    const response = await call(path,{ method:binary ? 'PUT' : data===undefined ? 'GET' : 'POST',
      headers:{ authorization,origin:config.officeOrigin,'x-csrf-token':sha256(authorization),'idempotency-key':key,
        'content-type':binary ? 'application/octet-stream' : 'application/json',...headers },
      body:binary ? data : JSON.stringify(data) })
    const body = await response.json()
    assert.equal(response.status,status,path+' '+JSON.stringify(body))
    return body
  }
  const reserve = () => request(videos+'/cut-reservations',{ rawVersion:1,stage:'fine_cut' })
  const cut = await reserve()
  const create = (size=4,extra={},status,key) => request(sessions,{ videoId,cutVersionId:cut.cutVersionId,
    cutVersion:1,expectedSizeBytes:size,...extra },status,'edit',key)
  const signs = (id,partNumbers=[1],status=200) => request(sessions+'/'+id+'/parts',{ sessionVersion:1,partNumbers },status)
  const finish = (id,status=200,extra={},key) => request(sessions+'/'+id+'/complete',{ sessionVersion:1,...extra },status,'edit',key)
  async function uploaded(data=Buffer.from('test')) {
    const { sessionId } = await create(data.length)
    const { parts } = await signs(sessionId)
    await request(parts[0].url,data)
    return sessionId
  }
  const enqueue = async data => finish(await uploaded(data))
  const worker = { db,authorityClient,clock:() => noon,...capacity,handlers:{ 'media.process':async () => {} } }
  return { ...env,worker,control,root,storage,authorityClient,cut,reserve,call,tokens,request,create,signs,finish,uploaded,enqueue }
}
