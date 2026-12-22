import test from 'node:test'
import assert from 'node:assert/strict'
import { sha256 } from '../shared/contracts/office-identity-v1.mjs'
import { randomBytes } from 'node:crypto'
import { mediaFixture,videos } from './support/media.mjs'

const list='/workbench/videos', detail='/workbench'+videos+'/detail'
async function fixture(t) {
  const env=await mediaFixture(t,{credentialKeys:new Map([['v1',randomBytes(32)]]),credentialKeyVersion:'v1'})
  env.db.exec(`INSERT INTO crew_display_labels VALUES
    ('test-a','edit',1,'剪辑甲'),('test-a','edit',2,'未来标签'),('test-a','other',1,'未参与'),
    ('test-a','review',1,'审片乙'),('test-a','shoot',1,'密码')`)
  return env
}

test('optional self only, original projections unchanged, no client personnel lookup',async t=>{
  const {request,call}=await fixture(t)
  assert.equal((await request('/me')).displayName,'剪辑甲')
  for (const who of ['shoot','admin']) assert.ok(!Object.hasOwn(await request('/me',undefined,200,who),'displayName'))
  for (const path of ['/videos',videos+'/detail']) assert.doesNotMatch(JSON.stringify(await request(path)),/personLabels|剪辑甲|未来标签/)
  for (const path of [list,detail]) {
    assert.equal((await call(path)).status,401)
    await request(path+'?personId=other',undefined,400)
    const data=await request(path)
    assert.deepEqual((data.videos?.[0]??data).personLabels,{edit:'剪辑甲',review:'审片乙'})
    assert.doesNotMatch(JSON.stringify(data),/未参与|密码|未来标签|shareUrl|passcode|credential|objectKey|playbackHandle/)
  }
  await request(list+'?destinationId=duanzong_b&destinationId=duanzong_b',undefined,400)
  assert.deepEqual((await request(list+'?destinationId=shanshi_b')).videos,[])
})

test('person scope is tenant, employment, plugin, current grants, project, line, account and video',async t=>{
  const {db,request}=await fixture(t)
  db.exec(`INSERT INTO videos VALUES('test-a','TEST-HIDDEN','hidden','line','account',1,0);
    INSERT INTO video_cards(tenant_id,video_id,destination_id,topic_title,business_date,creator_person_id,
      assigned_shooter_id,assigned_editor_id,publish_policy_mode,archive_status,created_at,updated_at)
      VALUES('test-a','TEST-HIDDEN','shanshi_b','private','2026-12-21','review','shoot','other','mixed','active',1,1);
    INSERT INTO media_principals SELECT 'test-b',person_id,employment_epoch,grant_version,authz_version,
      employment_status,plugin_roles,session_version FROM media_principals WHERE person_id='edit';
    INSERT INTO crew_display_labels VALUES('test-b','edit',1,'他租户')`)
  await request(list+'/TEST-HIDDEN/detail',undefined,403,'review')
  for (const change of [
    "media_principals SET employment_status='revoked'","media_principals SET plugin_roles='[]'",
    'media_principals SET employment_epoch=2','media_principals SET grant_version=2','media_principals SET authz_version=2',
    "media_role_grants SET video_id='TEST-HIDDEN'","media_role_grants SET role='admin'",
    "media_role_grants SET project_id='hidden'","media_account_grants SET business_line='wrong'",
    "media_account_grants SET account_id='wrong'",'media_account_grants SET expires_at=1','media_role_grants SET revoked_at=1'
  ]) {
    db.exec("SAVEPOINT label; UPDATE "+change+" WHERE person_id='edit' AND tenant_id='test-a'")
    for (const path of [list,detail]) assert.doesNotMatch(JSON.stringify(await request(path,undefined,200,'review')),
      /剪辑甲|未来标签|他租户|未参与|TEST-HIDDEN/,change)
    db.exec('ROLLBACK TO label; RELEASE label')
  }
})

test('history without employment proof never inherits a live assignment label, counts omit bodies',async t=>{
  const {db,request,cut}=await fixture(t)
  db.prepare(`INSERT INTO review_notes VALUES('test-a','TEST-N','TEST-DEMO-001',?,'review',625,
    'must_fix','TEST-NOTE-BODY','open',NULL,NULL,1,1)`).run(cut.cutVersionId)
  const result=await request(list)
  const c=result.videos[0].latestCut
  assert.deepEqual([c.openNoteCount,c.openMustFixCount,c.sourceBound,c.approvalId,c.approvalDecision],[1,1,false,null,null])
  assert.doesNotMatch(JSON.stringify(result),/TEST-NOTE-BODY|sessions|notes"/)
  db.exec("UPDATE review_notes SET status='resolved', resolved_by_person_id='edit'")
  const data=await request(detail)
  assert.deepEqual(data.latestCut.notes[0].personLabels,{})
  assert.equal(data.latestCut.openMustFixCount,0)
})

test('repair keeps old reservation but enhanced view removes invalid upload actions and backend still returns 409',async t=>{
  const {request,cut}=await fixture(t)
  const repair=await request(videos+'/handoffs',{rawVersion:1,shareText:'https://pan.baidu.com/s/TEST-repair'},200,'shoot')
  await request(videos+'/handoffs/'+repair.handoffId+'/accept',{rawVersion:2})
  assert.ok((await request(videos+'/detail')).latestCut.allowedActions.includes('transcript.upload'))
  assert.equal((await request(videos+'/cuts/'+cut.cutVersionId+'/transcript',{version:1,content:'test',format:'txt'},409)).error,'STALE_HANDOFF')
  for (const path of [list,detail]) {
    const data=await request(path)
    const v=data.videos?.[0]??data
    assert.equal(v.latestCut.cutVersionId,cut.cutVersionId)
    assert.equal(v.latestCut.rawBindingStatus,'stale')
    assert.ok(!v.allowedActions.includes('transcript.upload'))
    assert.ok(!v.latestCut.allowedActions?.includes('upload.initiate'))
  }
})

test('delegated epoch proof, account-specific task labels, receipt isolation and repair after approval',async t=>{
  const {request,db,cut}=await fixture(t)
  const {cutVersionId}=cut
  const asset=db.prepare(`INSERT INTO media_assets(tenant_id,asset_id,video_id,cut_version_id,asset_kind,
    bucket,region,object_key,object_version_id,sha256,size_bytes,lifecycle_status,retention_locked,verified_at,
    created_at,derived_from_asset_id,derivation_recipe_version)
    VALUES('test-a',?,'TEST-DEMO-001',?,?,'test','test',?,'test-v1',?,1024,'verified',0,1,1,?,?)`)
  for (const [id,kind,parent] of [['TEST-source','source_video',null],['TEST-proxy','proxy_720p','TEST-source']])
    asset.run(id,cutVersionId,kind,id,sha256(id),parent,parent && 'test-v1')
  const clip=videos+'/cuts/'+cutVersionId
  const bound=await request(videos+'/cuts',{cutVersionId,stage:'fine_cut',version:1,
    sourceAssetId:'TEST-source',proxyAssetId:'TEST-proxy',designatedReviewerId:'review'})
  db.exec(`UPDATE media_role_grants SET role='acting_reviewer' WHERE person_id='other';
    INSERT INTO media_platform_accounts VALUES('test-a','wechat_channels','second');
    INSERT INTO media_account_grants SELECT tenant_id,person_id,1,1,1,'project','line','second',0,NULL,NULL
      FROM media_principals WHERE person_id IN ('review','edit')`)
  await request(clip+'/delegations',{actingReviewerId:'other',expiresAt:Date.now()+60000},200,'review')
  const delegated=await request(detail,undefined,200,'other')
  assert.equal(delegated.latestCut.actingForReview,true)
  assert.deepEqual(delegated.latestCut.delegations[0].personLabels,{other:'未参与',review:'审片乙'})
  const {approvalId}=await request(clip+'/approve',{version:bound.version},200,'other')
  const {taskId}=await request(videos+'/publish-tasks',{approvalId,platform:'wechat_channels',accountId:'second'},200,'review')
  const task='/publish-tasks/'+taskId
  const {version}=await request(task+'/claim',{version:1})
  assert.deepEqual((await request(detail)).publishTasks[0].personLabels,{edit:'剪辑甲'})
  db.exec("UPDATE media_account_grants SET revoked_at=1 WHERE account_id='second' AND person_id='edit'")
  assert.deepEqual((await request(detail,undefined,200,'review')).publishTasks[0].personLabels,{})
  db.exec("UPDATE media_account_grants SET revoked_at=NULL WHERE account_id='second' AND person_id='edit'")
  await request(task+'/receipt',{version,actualPublisherId:'edit',publishedAt:Date.now(),reason:'test',platformPostId:'TEST-post'},200,'review')
  await request(videos+'/handoffs',{rawVersion:1,shareText:'https://example.invalid/TEST-repair'},200,'shoot')
  const history=await request(detail)
  assert.equal(history.latestCut.rawBindingStatus,'stale')
  assert.equal(history.latestCut.approvalId,approvalId)
  assert.equal(history.latestCut.approvalDecision,'approved')
  assert.deepEqual(history.latestCut.approval.personLabels,{other:'未参与'})
  assert.equal(history.publishTasks[0].status,'published')
  assert.deepEqual(history.publishTasks[0].personLabels,{})
  assert.deepEqual(history.publishTasks[0].revisions[0].personLabels,{})
  for (const endpoint of [detail,list]) {
    const data=await request(endpoint,undefined,200,'shoot')
    assert.deepEqual((data.videos?.[0]??data).publishTasks,[])
    assert.doesNotMatch(JSON.stringify(data),/TEST-post|second|TEST-repair/)
  }
  db.exec(`UPDATE media_principals SET employment_epoch=2 WHERE person_id='other';
    UPDATE media_role_grants SET employment_epoch=2 WHERE person_id='other';
    UPDATE media_account_grants SET employment_epoch=2 WHERE person_id='other';
    INSERT INTO crew_display_labels VALUES ('test-a','other',2,'新任期')`)
  assert.deepEqual((await request(detail)).latestCut.approval.personLabels,{})
})

test('revoked sessions and changed subject epochs cannot read names',async t=>{
  const {request,db}=await fixture(t)
  for (const change of ["employment_status='revoked'",'employment_epoch=2','session_version=2']) {
    db.exec("SAVEPOINT userchange; UPDATE media_principals SET "+change+" WHERE person_id='edit'")
    for (const path of ['/me',list,detail]) await request(path,undefined,401)
    db.exec('ROLLBACK TO userchange; RELEASE userchange')
  }
})
