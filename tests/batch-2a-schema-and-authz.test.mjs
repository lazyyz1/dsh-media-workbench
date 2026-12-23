import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { setup, listen } from './support/office.mjs'
import { paths, sha256 } from '../shared/contracts/office-identity-v1.mjs'
import { exchangeSession, applyEmploymentRevocation } from '../server/auth/session-service.mjs'
import { localSession } from '../server/auth/authorization.mjs'
import { checkSchema } from '../server/db/migrate.mjs'
import { objectPolicy, stripFinancialFields } from '../server/auth/object-policy.mjs'
import { createCredentialVault } from '../server/security/credential-vault.mjs'

const tenantId = 'test-a', videoId = 'TEST-DEMO-001'
const video = { videoId }
const digest = sha256('test-source'), proxy = sha256('test-proxy')
const endpoint = '/media/api/v1/videos/' + videoId + '/access'
const identities = { shoot: 'shooter', edit: 'editor', otherShoot: 'shooter', otherEdit: 'editor',
  review: 'acting_reviewer', deputy: 'acting_reviewer', owner: 'boss', manage: 'ops', buyer: 'media_buyer', root: 'admin' }

function fixture(t) {
  const ctx = setup(t)
  const { db, signed } = ctx
  const actors = {}, requests = {}
  for (const [id,role] of Object.entries(identities)) {
    const { token } = exchangeSession(signed(undefined,{ personId:id }),ctx)
    requests[id] = { headers: { authorization:'Bearer ' + token } }
    actors[id] = localSession(requests[id],db)
    db.prepare("INSERT INTO media_role_grants VALUES('test-a',?,1,1,1,'project','line',?,NULL,NULL,NULL)").run(id,role)
    db.prepare("INSERT INTO media_account_grants VALUES('test-a',?,1,1,1,'project','line','account',1,NULL,NULL)").run(id)
  }
  db.exec(`INSERT INTO media_platform_accounts VALUES('test-a','douyin','account'),('test-a','wechat_channels','second');
    INSERT INTO video_cards(tenant_id,video_id,destination_id,topic_title,business_date,creator_person_id,
      assigned_shooter_id,assigned_editor_id,assigned_reviewer_id,publish_policy_mode,archive_status,created_at,updated_at)
      VALUES('test-a','TEST-DEMO-001','duanzong_b','test-topic','2026-12-21','owner','shoot','edit','review','mixed','active',1,1);
    INSERT INTO shoot_handoffs(tenant_id,video_id,raw_version,handoff_id,shooter_person_id,assigned_editor_id,share_url,status,created_at)
      VALUES('test-a','TEST-DEMO-001',1,'test-handoff','shoot','edit','https://example.invalid/test','submitted',1)`)
  function cut(id='test-cut',no=1) {
    db.prepare(`INSERT INTO cut_versions VALUES('test-a',?,'TEST-DEMO-001',?,'fine_cut','edit',NULL,NULL,
      'review','ready_for_review',1,1,1)`).run(id,no)
  }
  const policy = (id,target=video) => objectPolicy(db,actors[id],target)
  const actions = (id,target) => policy(id,target).allowedActions
  return { ...ctx, actors, requests, cut, policy, actions }
}

function approved(db) {
  const asset = db.prepare(`INSERT INTO media_assets(tenant_id,asset_id,video_id,cut_version_id,asset_kind,
    bucket,region,object_key,object_version_id,sha256,size_bytes,lifecycle_status,retention_locked,verified_at,created_at)
    VALUES('test-a',?,'TEST-DEMO-001','test-cut',?,'test-bucket','test-region',?,'test-version',?,42,'verified',1,1,1)`)
  asset.run('test-src','source_video','test-source',digest)
  asset.run('test-preview','proxy_720p','test-preview',proxy)
  db.exec("UPDATE cut_versions SET source_asset_id='test-src',proxy_asset_id='test-preview',status='approved'")
  db.prepare(`INSERT INTO approvals VALUES('test-a','test-approval','TEST-DEMO-001','test-cut','test-src',?,
    'test-preview',?,'review',NULL,1,1,'approved','test-operation',1)`).run(digest,proxy)
  db.prepare(`INSERT INTO publish_tasks(tenant_id,publish_task_id,video_id,approval_id,source_asset_id,source_sha256,
    platform,account_id,publish_policy_mode,status,version,created_at,updated_at)
    SELECT tenant_id,account_id,'TEST-DEMO-001','test-approval','test-src',?,platform,account_id,'mixed','pending',1,1,1
    FROM media_platform_accounts`).run(digest)
}

function locked(db,table) {
  assert.throws(() => db.exec(`UPDATE ${table} SET tenant_id=tenant_id`),/Append only/)
  assert.throws(() => db.exec(`DELETE FROM ${table}`),/Append only/)
  assert.throws(() => db.exec(`INSERT OR REPLACE INTO ${table} SELECT * FROM ${table}`),/Append only/)
}

test('v4 全部 STRICT，租户键、日期、片号、拍剪分离和稿件约束', t => {
  const { db, cut } = fixture(t)
  assert.ok(checkSchema(db))
  const tables = db.prepare("SELECT name,strict FROM pragma_table_list WHERE name NOT LIKE 'sqlite_%'").all()
  assert.equal(tables.length,56)
  assert.ok(tables.every(row => row.strict === 1))
  const sequence = db.prepare("INSERT INTO video_number_sequences VALUES('test-a',?,?,?)")
  for (const prefix of ['DZ','TG','SS']) sequence.run(prefix,'261221',1)
  assert.throws(() => sequence.run('SS','260230',1),/CHECK/)
  assert.throws(() => sequence.run('DZ','261222','bad'),/INTEGER/)
  assert.throws(() => db.exec('UPDATE video_number_sequences SET last_sequence=0'),/advance/)
  db.exec("INSERT INTO videos VALUES('test-b','TEST-OTHER','project','line','account',1,NULL)")
  assert.throws(() => db.exec("UPDATE video_cards SET parent_video_id='TEST-OTHER',remake_variable='test-variable'"),/FOREIGN KEY/)
  for (const edit of ["assigned_editor_id='shoot'","business_date='2026-02-30'",'edit_window_start_min=12'])
    assert.throws(() => db.exec('UPDATE video_cards SET '+edit),/CHECK/)
  cut()
  const transcript = db.prepare(`INSERT INTO transcript_assets VALUES(?,?,'TEST-DEMO-001','test-cut',?,'txt','edit',
    'test-text',?,?,1,?,1)`)
  transcript.run(tenantId,'test-transcript','editor_upload','[]',digest,1)
  assert.throws(() => transcript.run(tenantId,'test-asr','doubao_asr','[]',digest,1),/UNIQUE/)
  transcript.run(tenantId,'test-asr','doubao_asr','[]',digest,0)
  for (const [json,hash] of [['bad',digest],['[]','g'.repeat(64)]])
    assert.throws(() => transcript.run(tenantId,'test-bad','editor_upload',json,hash,0),/CHECK/)
  assert.throws(() => db.exec("UPDATE transcript_assets SET tenant_id='test-b'"),/FOREIGN KEY/)
  assert.throws(() => db.exec("UPDATE transcript_assets SET video_id='TEST-OTHER'"),/FOREIGN KEY/)
  db.exec("UPDATE shoot_handoffs SET status='superseded',superseded_at=2 WHERE handoff_id='test-handoff'")
  db.exec(`INSERT INTO shoot_handoffs(tenant_id,video_id,raw_version,handoff_id,shooter_person_id,assigned_editor_id,share_url,status,created_at)
    VALUES('test-a','TEST-DEMO-001',2,'test-handoff-2','shoot','edit','https://example.invalid/share?from=app','submitted',2)`)
  for (const badUrl of ['https://example.invalid/s?pwd=1234','https://example.invalid/s#1234','https://u@example.invalid/s']) {
    db.exec("UPDATE shoot_handoffs SET status='superseded',superseded_at=3 WHERE status='submitted'")
    assert.throws(() => db.prepare(`INSERT INTO shoot_handoffs(tenant_id,video_id,raw_version,handoff_id,shooter_person_id,assigned_editor_id,share_url,status,created_at)
      VALUES('test-a','TEST-DEMO-001',3,'test-handoff-bad','shoot','edit',?,'submitted',3)`).run(badUrl), /CHECK/)
  }
  assert.ok(checkSchema(db))
})

test('不可变资产、同版终审、回执绑定与只增不改', t => {
  const { db, cut } = fixture(t)
  cut()
  approved(db)
  assert.throws(() => db.exec("UPDATE media_assets SET object_key='test-change'"),/Immutable/)
  assert.throws(() => db.exec("UPDATE media_assets SET lifecycle_status='deleted'"),/CHECK/)
  assert.throws(() => db.exec('DELETE FROM media_assets'),/Immutable/)
  assert.throws(() => db.prepare('UPDATE publish_tasks SET source_sha256=?').run(proxy),/FOREIGN KEY/)
  assert.throws(() => db.exec("UPDATE publish_tasks SET platform='test-other'"),/FOREIGN KEY/)
  db.exec(`INSERT INTO publish_receipt_revisions VALUES('test-a','account',1,'owner','manage','test-post',
    'https://example.invalid/test','test-first',1)`)
  locked(db,'publish_receipt_revisions')
  locked(db,'approvals')
  assert.ok(checkSchema(db))
})

test('资金物理分离，非负安全整数、混投、窗口去重与匿名转化边界', t => {
  const { db } = fixture(t)
  const snapshot = db.prepare(`INSERT INTO performance_snapshots(tenant_id,snapshot_id,video_id,source_kind,source_fingerprint,
    platform,account_id,plan_id,attribution_level,window_kind,window_start,window_end,business_date,total_plays,
    staging_status,created_at) VALUES('test-a',?,'TEST-DEMO-001','manual_verified','test-source','douyin','account',
    'test-plan','exact_video','daily',0,1,'2026-12-21',?,'candidate',1)`)
  snapshot.run('test-snapshot',0)
  assert.throws(() => snapshot.run('test-copy',1),/UNIQUE/)
  assert.throws(() => snapshot.run('test-invalid',-1),/CHECK/)
  const stats = db.prepare('SELECT * FROM performance_snapshots').get()
  assert.equal(stats.total_plays,0)
  assert.equal(stats.organic_plays,null)
  assert.doesNotMatch(Object.keys(stats).join(' '),/fen|beans|spend|net_new|closed_deals|valid_consults/)
  assert.doesNotMatch(db.prepare('PRAGMA table_info(sales_quality_summaries)').all().map(x => x.name).join(' '),
    /phone|mobile|customer|message|chat|content|text|quote/)
  const metric = db.prepare(`INSERT INTO financial_metrics(tenant_id,metric_id,video_id,snapshot_id,platform,account_id,plan_id,
    business_date,ledger_scope,attribution_level,direction,cash_spend_fen,staging_status,created_at)
    VALUES('test-a',?,?,?,'douyin','account','test-plan','2026-12-21','test-scope',?,'debit',0,'candidate',1)`)
  assert.throws(() => metric.run('test-none',null,null,'exact_video'),/CHECK/)
  assert.throws(() => metric.run('test-item',videoId,null,'mixed_unattributed'),/CHECK/)
  assert.throws(() => metric.run('test-bad',null,'test-snapshot','mixed_unattributed'),/FOREIGN KEY/)
  metric.run('test-mixed',null,null,'mixed_unattributed')
  metric.run('test-exact',videoId,'test-snapshot','exact_video')
  for (const col of ['budget_fen','cash_spend_fen','wechat_beans_fen','wechat_beans_qty','empty_spend_fen','revenue_fen']) {
    const set = db.prepare('UPDATE financial_metrics SET '+col+'=?')
    for (const n of [-1,0.1,2**53]) assert.throws(() => set.run(n),/CHECK|INTEGER/)
    for (const n of [Number.MAX_SAFE_INTEGER,0,null]) set.run(n)
  }
})

for (const role of ['owner','manage','buyer']) {
  for (const key of ['project_id','business_line','account_id']) {
    test(`${identities[role]} 跨 ${key} 对象权限为空且接口拒绝`, async t => {
      const { db,config,requests,policy } = fixture(t)
      const call = await listen(t,config,{ db })
      assert.equal(policy(role).canViewFunds,true)
      assert.ok(policy(role).allowedActions.includes('funds.confirm'))
      db.exec(`UPDATE videos SET ${key}='other'`)
      assert.deepEqual(policy(role).allowedActions,[])
      assert.equal(policy(role).canViewFunds,false)
      assert.equal((await call(endpoint,requests[role])).status,403)
    })
  }
}

test('纯身份导航，跨租户同编号隔离，过期与伪造会话均拒绝', async t => {
  const ctx = fixture(t)
  const { db,actors,requests,signed,config,policy } = ctx
  const call = await listen(t,config,{ db })
  assert.deepEqual(await call(endpoint,requests.shoot),{ status:200,body:{
    videoId,projectId:'project',businessLine:'line',accountId:'account',domainRoles:['shooter'],
    canViewFunds:false,allowedActions:['handoff.repair','video.read'],
  } })
  const me = await call('/media/api/v1/me',requests.shoot)
  assert.deepEqual(me,{ status:200,body:{ ...actors.shoot,domainRoles:['shooter'],canViewFunds:false,navigation:['videos','handoffs'],
    desktopCapabilities:{ haitun:false,dailySync:false,materialSync:false,minimumBridgeVersion:'1.0.0' } } })
  assert.equal((await call(endpoint)).status,401)
  assert.equal((await call(endpoint,{ headers:{ ...requests.manage.headers,'x-role':'boss' } })).status,401)
  const other = exchangeSession(signed(undefined,{ tenantId:'test-b',personId:'shoot' }),ctx)
  const req = { headers:{authorization:'Bearer '+other.token} }
  assert.equal((await call(endpoint,req)).status,404)
  db.exec("INSERT INTO videos VALUES('test-b','TEST-DEMO-001','other','other','other',1,123)")
  assert.equal((await call(endpoint,req)).status,403)
  assert.equal((await call(endpoint,requests.shoot)).body.projectId,'project')
  assert.deepEqual(policy('shoot',{ ...video,tenantId:'test-b' }).allowedActions,[])
  db.exec('UPDATE media_sessions SET expires_at=0')
  assert.equal((await call(endpoint,requests.owner)).status,401)
})

test('当前任期、主体、岗位及账号授权逐项失效，拒绝跨作品', t => {
  const { db,actions,actors } = fixture(t)
  for (const key of ['employmentEpoch','grantVersion','authzVersion'])
    assert.deepEqual(objectPolicy(db,{ ...actors.owner,[key]:2 },video).allowedActions,[])
  for (const [table,patch] of [['media_principals',"employment_status='revoked'"],['media_principals',"plugin_roles='[]'"],
    ...['media_role_grants','media_account_grants'].flatMap(table =>
      ['revoked_at=0','expires_at=1','grant_version=2','authz_version=2','employment_epoch=2'].map(patch => [table,patch]))]) {
    db.exec(`SAVEPOINT test_grant; UPDATE ${table} SET ${patch} WHERE person_id='owner'`)
    assert.deepEqual(actions('owner'),[])
    db.exec('ROLLBACK TO test_grant; RELEASE test_grant')
  }
  db.exec(`INSERT INTO videos VALUES('test-a','TEST-OTHER','project','line','account',1,NULL);
    UPDATE media_role_grants SET video_id='TEST-OTHER' WHERE person_id='owner'`)
  assert.deepEqual(actions('owner'),[])
})

test('拍摄与剪辑仅操作本人交接、当前链接版本和文字稿', t => {
  const { db,actions,cut } = fixture(t)
  cut()
  assert.ok(actions('shoot').includes('handoff.repair'))
  assert.ok(actions('edit').includes('handoff.accept'))
  assert.ok(!actions('edit',{ ...video,rawVersion:2 }).includes('handoff.accept'))
  assert.ok(!actions('shoot').includes('handoff.accept'))
  db.exec("UPDATE shoot_handoffs SET status='accepted',accepted_at=2,accepted_by_editor_id='edit'")
  assert.ok(actions('edit').includes('cut.upload'))
  assert.ok(actions('edit').includes('transcript.upload'))
  for (const id of ['shoot','otherShoot','otherEdit','manage','root'])
    assert.ok(!actions(id).some(a => ['handoff.accept','cut.upload','transcript.upload'].includes(a)))
  db.exec("UPDATE shoot_handoffs SET status='superseded',superseded_at=3")
  assert.ok(!actions('edit').includes('cut.upload'))
  db.exec("UPDATE video_cards SET assigned_shooter_id='otherShoot'")
  assert.ok(!actions('otherShoot').some(a => a.startsWith('handoff.')))
})

for (const id of ['shoot','edit','root']) test(`${identities[id]} 误配资金授权也拒绝，递归剥离金额和派生字段`, t => {
  const { db,policy } = fixture(t)
  const assertBlocked = () => {
    const access = policy(id)
    assert.equal(access.canViewFunds,false)
    assert.ok(!access.allowedActions.some(a => a.startsWith('funds.')))
    const input = { videoId, cash_spend_fen:22,unknownAmount:4,metrics:[{ totalPlays:0,beansQty:2,cpmYuan:1,
      wechat_beans_qty:3,emptySpendFen:10,unitPrice:1,costPerAddedFen:19,roi:1,idleSpendPct:2 }] }
    assert.deepEqual(stripFinancialFields(input,access.canViewFunds),{ videoId,metrics:[{ totalPlays:0 }] })
    assert.deepEqual(stripFinancialFields(input,true),input)
    assert.deepEqual(stripFinancialFields(input,1),{ videoId,metrics:[{ totalPlays:0 }] })
  }
  assertBlocked()
  if (id!=='root') {
    db.prepare("INSERT INTO media_role_grants VALUES('test-a',?,1,1,1,'project','line','boss',NULL,NULL,NULL)").run(id)
    assertBlocked()
    db.prepare("UPDATE media_role_grants SET project_id='other' WHERE role<>'boss' AND person_id=?").run(id)
    assertBlocked()
  }
})

test('精剪审片限指定人员、管理岗及有效同版代审，旧版、初剪、过期、撤销与版本变化即时拒绝', t => {
  const { db,cut,actions } = fixture(t)
  cut()
  const review = (id,cutVersionId='test-cut') => actions(id,{ ...video,cutVersionId }).filter(a => a.startsWith('review.'))
  for (const id of ['owner','manage','review']) assert.deepEqual(review(id),['review.approve','review.note'])
  for (const id of ['root','buyer','shoot','edit','deputy']) assert.deepEqual(review(id),[])
  db.prepare(`INSERT INTO acting_reviewer_delegations VALUES('test-a','test-act','TEST-DEMO-001','test-cut',
    'review','deputy',1,1,1,?,NULL,1)`).run(Date.now()+60000)
  assert.deepEqual(review('deputy'),['review.approve','review.note'])
  for (const patch of ['expires_at=0','revoked_at=0','authz_version=2','grant_version=2','employment_epoch=2']) {
    db.exec(`SAVEPOINT test_act; UPDATE acting_reviewer_delegations SET ${patch}`)
    assert.deepEqual(review('deputy'),[])
    db.exec('ROLLBACK TO test_act; RELEASE test_act')
  }
  cut('test-second',2)
  assert.deepEqual(review('deputy','test-second'),[])
  assert.deepEqual(review('deputy'),[])
  db.exec("UPDATE cut_versions SET stage='rough_cut'")
  assert.deepEqual(review('owner','test-second'),[])
})

test('发布逐任务校验平台账号、指定人员、作品与任务策略、终审撤销，老板同样无例外', async t => {
  const { db,cut,actions,requests,config } = fixture(t)
  cut()
  approved(db)
  const call = await listen(t,config,{ db })
  const second = { videoId,platform:'wechat_channels',accountId:'second' }
  for (const id of ['owner','manage','edit']) {
    assert.ok(actions(id).includes('publish.claim'))
    assert.deepEqual(actions(id,second),[])
    assert.deepEqual(actions(id,{ ...second,platform:'douyin' }),[])
  }
  const url = endpoint+'?platform=wechat_channels&accountId=second'
  assert.equal((await call(url,requests.owner)).status,403)
  db.exec("INSERT INTO media_account_grants VALUES('test-a','owner',1,1,1,'project','line','second',0,NULL,NULL)")
  assert.ok(actions('owner',second).includes('publish.claim'))
  assert.equal((await call(url,requests.owner)).body.canViewFunds,false)
  assert.deepEqual(actions('owner',{ ...second,platform:'douyin' }),[])
  db.exec("UPDATE video_cards SET publish_policy_mode='ops_publish'")
  assert.ok(!actions('edit').includes('publish.claim'))
  db.exec("UPDATE video_cards SET publish_policy_mode='mixed'; UPDATE publish_tasks SET publish_policy_mode='editor_publish'")
  assert.ok(!actions('manage').includes('publish.claim'))
  assert.ok(!actions('owner').includes('publish.claim'))
  db.exec("UPDATE publish_tasks SET assigned_publisher_id='edit'")
  assert.ok(actions('edit').includes('publish.execute'))
  assert.ok(!actions('otherEdit').includes('publish.execute'))
  db.exec(`INSERT INTO approvals SELECT tenant_id,'test-revoke',video_id,cut_version_id,source_asset_id,source_sha256,
    proxy_asset_id,proxy_sha256,reviewer_person_id,NULL,1,2,'revoked','test-revoke',2 FROM approvals`)
  assert.ok(!actions('edit').includes('publish.execute'))
})

test('外部参考、飞书同步和两类规则独立操作权，冻结后停写', t => {
  const { db,actions } = fixture(t)
  for (const action of ['brief.preview','brief.approve','brief.export','dossier.sync','rules.08.refresh','rules.09.refresh']) {
    assert.ok(actions('owner').includes(action))
    assert.ok(!actions('edit').includes(action))
  }
  assert.ok(actions('manage').includes('brief.preview'))
  assert.ok(!actions('manage').includes('brief.approve'))
  assert.ok(!actions('root').includes('dossier.sync'))
  db.exec("UPDATE video_cards SET archive_status='frozen_revoked'")
  assert.ok(!actions('owner').includes('dossier.sync'))
  assert.ok(!actions('owner').includes('funds.confirm'))
})

const handoff = { objectType:'shoot_handoff',objectId:'test-handoff' }
function vaultFixture(t) {
  const ctx = fixture(t)
  const { db,actors } = ctx
  const keys = new Map([['test-v1',randomBytes(32)],['test-v2',randomBytes(32)]])
  const vault = createCredentialVault({ db,keys,keyVersion:'test-v1' })
  const secret = randomBytes(8).toString('base64url')
  const ref = vault.write(actors.shoot,handoff,secret)
  const read = (options={},consume=() => {}) => vault.read(actors.edit,{ ...handoff,...ref,...options },consume)
  const audit = () => db.prepare('SELECT outcome FROM credential_access_audit ORDER BY rowid').all().map(x => x.outcome)
  function denied(fn) {
    const before = audit()
    assert.throws(fn,{ message:'Credential access denied' })
    assert.deepEqual(audit(),[...before,'denied'])
  }
  return { ...ctx,vault,keys,ref,secret,read,audit,denied }
}

test('凭据写读同事务审计，仅在受控回调短暂可见，拒绝未授权、旧链接与撤销', t => {
  const { db,actors,vault,ref,secret,read,audit,denied,keys } = vaultFixture(t)
  assert.deepEqual(Object.keys(ref),['credentialId'])
  let delivered,valid
  assert.equal(read({},bytes => { delivered=bytes; valid=bytes.toString()===secret; return secret }),undefined)
  assert.equal(valid,true)
  assert.ok(delivered.every(n => n===0))
  assert.deepEqual(audit(),['granted','granted'])
  assert.equal(db.prepare('SELECT credential_id FROM shoot_handoffs').get().credential_id,ref.credentialId)
  for (const table of ['media_credentials','shoot_handoffs','credential_access_audit']) {
    const data = JSON.stringify(db.prepare('SELECT * FROM '+table).all())
    assert.ok(!data.includes(secret) && !data.includes(keys.get('test-v1').toString('base64')))
  }
  assert.throws(() => db.prepare('UPDATE shoot_handoffs SET share_url=?').run('https://example.invalid/test?pwd='+secret),/CHECK/)
  denied(() => vault.write(actors.otherShoot,handoff,secret))
  denied(() => vault.read(actors.otherEdit,{ ...handoff,...ref },() => {}))
  denied(() => vault.read(actors.owner,{ ...handoff,...ref },() => {}))
  denied(() => read({ objectId:'test-other' }))
  denied(() => read({ objectType:'other' }))
  denied(() => read({ credentialId:'test-other' }))
  denied(() => read({ tenantId:'test-b' }))
  db.exec("UPDATE shoot_handoffs SET status='superseded',superseded_at=2")
  denied(() => read())
  db.exec("UPDATE shoot_handoffs SET status='submitted',superseded_at=NULL; UPDATE media_credentials SET revoked_at=0")
  denied(() => read())
  locked(db,'credential_access_audit')
})

test('密钥版本、AAD、密文、认证标签和密钥错误全部拒绝并留痕', t => {
  const { db,actors,keys,ref,secret,read,denied } = vaultFixture(t)
  const row = db.prepare('SELECT * FROM media_credentials').get()
  const flip = value => (value[0]==='a' ? 'b' : 'a')+value.slice(1)
  const change = (column,value) => db.prepare('UPDATE media_credentials SET '+column+'=?').run(value)
  for (const col of ['iv_b64','ciphertext_b64','auth_tag_b64','aad_sha256','key_version']) {
    change(col,col==='key_version' ? 'test-v2' : flip(row[col]))
    let consumed=false
    denied(() => read({},() => { consumed=true }))
    assert.ok(!consumed)
    change(col,row[col])
  }
  for (const key of [randomBytes(32),randomBytes(31),undefined]) {
    const wrong = createCredentialVault({ db,keys:new Map([['test-v1',key]]),keyVersion:'test-v1' })
    denied(() => wrong.read(actors.edit,{ ...handoff,...ref },() => {}))
  }
  const rotated = createCredentialVault({ db,keys,keyVersion:'test-v2' })
  let correct
  rotated.read(actors.edit,{ ...handoff,...ref },bytes => { correct=bytes.toString()===secret })
  assert.ok(correct)
  assert.throws(() => read({},() => { throw new Error(secret) }),{ message:'Credential access denied' })
})

test('拒绝跨租户同编号密文移植，伪造公开摘要仍无法解密', t => {
  const { db,actors,keys,ref,read,denied } = vaultFixture(t)
  const transplanted = db.prepare('SELECT * FROM media_credentials').get()
  const vault = createCredentialVault({ db,keys,keyVersion:'test-v1' })
  for (const [tenant,id,type,object,version] of [
    ['test-b',ref.credentialId,handoff.objectType,handoff.objectId,'test-v1'],
    [tenantId,ref.credentialId,handoff.objectType,'test-other','test-v1'],
    [tenantId,'test-other',handoff.objectType,handoff.objectId,'test-v1'],
  ]) {
    db.prepare('UPDATE media_credentials SET aad_sha256=?').run(sha256(JSON.stringify([tenant,id,type,object,version])))
    denied(() => read())
  }
  db.prepare('UPDATE media_credentials SET aad_sha256=?').run(transplanted.aad_sha256)
  db.exec(`UPDATE shoot_handoffs SET status='superseded',superseded_at=2;
    INSERT INTO shoot_handoffs(tenant_id,video_id,raw_version,handoff_id,shooter_person_id,assigned_editor_id,share_url,status,created_at)
    VALUES('test-a','TEST-DEMO-001',2,'test-second','shoot','edit','https://example.invalid/test','submitted',2)`)
  const second = { ...handoff,objectId:'test-second' }
  const next = vault.write(actors.shoot,second,randomBytes(6).toString('hex'))
  db.prepare('UPDATE media_credentials SET ciphertext_b64=?,iv_b64=?,auth_tag_b64=? WHERE credential_id=?')
    .run(transplanted.ciphertext_b64,transplanted.iv_b64,transplanted.auth_tag_b64,next.credentialId)
  denied(() => vault.read(actors.edit,{ ...second,...next },() => {}))
  denied(() => read())
})

test('审计故障回滚写入与交接绑定，读取不交付明文', t => {
  const { db,actors } = fixture(t)
  const vault = createCredentialVault({ db,keys:new Map([['test-key',randomBytes(32)]]),keyVersion:'test-key' })
  const block = () => db.exec(`CREATE TRIGGER fail_audit BEFORE INSERT ON credential_access_audit
    BEGIN SELECT RAISE(ABORT,'test failure'); END`)
  const write = () => vault.write(actors.shoot,handoff,randomBytes(6).toString('hex'))
  block()
  assert.throws(write,/Credential access denied/)
  assert.equal(db.prepare('SELECT count(*) n FROM media_credentials').get().n,0)
  assert.equal(db.prepare('SELECT credential_id FROM shoot_handoffs').get().credential_id,null)
  db.exec('DROP TRIGGER fail_audit')
  const ref = write()
  block()
  let consumed=false
  assert.throws(() => vault.read(actors.edit,{ ...handoff,...ref },() => { consumed=true }),/Credential access denied/)
  assert.ok(!consumed)
})

function paidJob(db) {
  db.exec("INSERT INTO project_budgets VALUES('test-a','project','2026-12',100,0,0,1,1,1)")
  db.prepare(`INSERT INTO ai_jobs(tenant_id,ai_job_id,project_id,budget_month,video_id,person_id,employment_epoch,
    grant_version,authz_version,video_version,idempotency_key,job_kind,provider,model_version,approved_by_person_id,
    approved_at,estimated_fen,approved_limit_fen,input_sha256,status,version,created_at,updated_at)
    VALUES('test-a','test-job','project','2026-12','TEST-DEMO-001','edit',1,1,1,1,'test-key','asr','test-provider',
      'test-model','owner',1,30,40,?,'APPROVED',1,1,1)`).run(digest)
  return status => db.prepare('UPDATE ai_jobs SET status=?, version=version+1').run(status)
}

test('预算预占上限、费用分录、提交未知只允许查询或对账，结算不可重启', t => {
  const { db } = fixture(t)
  const step = paidJob(db)
  assert.throws(() => db.exec('UPDATE project_budgets SET reserved_fen=90,settled_fen=11'),/CHECK/)
  assert.throws(() => step('SUBMITTED'),/transition/)
  const entry = db.prepare("INSERT INTO ai_cost_ledger VALUES('test-a',?,'test-job',?,?,'debit',?,1)")
  assert.throws(() => entry.run('test-one','test-one','reserve',-1),/CHECK/)
  db.transaction(() => {
    db.exec('UPDATE project_budgets SET reserved_fen=30,version=2')
    entry.run('test-one','test-one','reserve',30)
    step('BUDGET_RESERVED')
  })
  assert.throws(() => entry.run('test-two','test-two','reserve',30))
  step('SUBMIT_INTENT_RECORDED')
  step('SUBMIT_UNKNOWN')
  for (const status of ['APPROVED','BUDGET_RESERVED','SUBMIT_INTENT_RECORDED','SUBMITTED','SETTLED'])
    assert.throws(() => step(status),/transition/)
  for (const status of ['QUERYING','RECONCILIATION_REQUIRED','SUCCEEDED','SETTLED']) step(status)
  entry.run('test-two','test-two','settle',30)
  assert.throws(() => step('APPROVED'),/transition/)
  locked(db,'ai_cost_ledger')
  assert.ok(checkSchema(db))
})

function worker(db) {
  db.prepare(`INSERT INTO worker_jobs(tenant_id,worker_job_id,video_id,person_id,employment_epoch,grant_version,
    authz_version,video_version,idempotency_key,action,project_id,business_line,account_id,input_snapshot_json,input_sha256,
    status,disk_reserved_bytes,attempt_count,max_attempts,created_at,updated_at)
    VALUES('test-a','test-worker','TEST-DEMO-001','edit',1,1,1,1,'test-key','test-action','project','line','account',
    '{}',?,'pending',42,0,2,1,1)`).run(sha256('{}'))
  db.exec(`UPDATE worker_jobs SET status='running',lease_generation=1,lease_owner='test-worker',lease_expires_at=20,attempt_count=1`)
}

test('Worker 租约代次、预占空间、重试上限与死信', t => {
  const { db } = fixture(t)
  worker(db)
  for (const patch of ["lease_owner='test-new'","lease_generation=0","disk_reserved_bytes=-1","attempt_count=3",
    "status='dead_letter'","status='retry',attempt_count=2"])
    assert.throws(() => db.exec('UPDATE worker_jobs SET '+patch),/Stale|CHECK/)
  db.exec(`UPDATE worker_jobs SET status='retry';
    UPDATE worker_jobs SET status='running',attempt_count=2,lease_generation=2;
    UPDATE worker_jobs SET status='dead_letter',dead_lettered_at=22`)
  assert.throws(() => db.exec("UPDATE worker_jobs SET status='pending',attempt_count=0"),/Stale/)
})

test('离职同事务撤销分片、代审与在途任务，已记录付费意图进入对账，保留预占和历史', t => {
  const ctx = fixture(t)
  const { db,cut,signed } = ctx
  cut()
  worker(db)
  const step = paidJob(db)
  for (const status of ['BUDGET_RESERVED','SUBMIT_INTENT_RECORDED','SUBMIT_UNKNOWN']) step(status)
  db.exec(`UPDATE project_budgets SET reserved_fen=30;
    INSERT INTO acting_reviewer_delegations VALUES('test-a','test-delegate','TEST-DEMO-001','test-cut',
      'review','edit',1,1,1,99,NULL,1);
    INSERT INTO upload_sessions VALUES('test-a','test-upload','TEST-DEMO-001','test-cut','source_video','edit',
      1,1,1,'test-bucket','test-region','test-object','test-provider',42,42,1,'[]',1,99,'uploading',1,1)`)
  assert.throws(() => db.exec("UPDATE upload_sessions SET uploaded_parts_json='bad'"),/CHECK/)
  const revoke = () => applyEmploymentRevocation(signed(paths.revoke,{personId:'edit'}),ctx)
  db.exec(`CREATE TRIGGER fail_revoke BEFORE INSERT ON media_revocation_receipts
    BEGIN SELECT RAISE(ABORT,'test failure'); END`)
  assert.throws(revoke,/test failure/)
  assert.equal(db.prepare('SELECT status FROM worker_jobs').get().status,'running')
  db.exec('DROP TRIGGER fail_revoke')
  revoke()
  for (const [table,status] of [['worker_jobs','cancelled'],['upload_sessions','revoked'],['ai_jobs','RECONCILIATION_REQUIRED']])
    assert.equal(db.prepare('SELECT status FROM '+table).get().status,status)
  for (const table of ['worker_jobs','ai_jobs','acting_reviewer_delegations'])
    assert.ok(db.prepare('SELECT revoked_at FROM '+table).get().revoked_at)
  assert.equal(db.prepare('SELECT reserved_fen FROM project_budgets').get().reserved_fen,30)
  assert.ok(checkSchema(db))
})

test('跨租户真实同编号密文搬移，即使重算 AAD 摘要和使用相同密钥也拒绝', t => {
  const { db,actors,vault,ref,denied } = vaultFixture(t)
  db.exec(`INSERT INTO media_principals SELECT 'test-b',person_id,employment_epoch,grant_version,authz_version,
      employment_status,plugin_roles,session_version FROM media_principals;
    INSERT INTO media_role_grants VALUES('test-b','edit',1,1,1,'project','line','editor',NULL,NULL,NULL);
    INSERT INTO media_account_grants VALUES('test-b','edit',1,1,1,'project','line','account',0,NULL,NULL);
    INSERT INTO videos VALUES('test-b','TEST-DEMO-001','project','line','account',1,0);
    INSERT INTO video_cards SELECT 'test-b',video_id,destination_id,topic_title,business_date,creator_person_id,
      assigned_shooter_id,assigned_editor_id,assigned_reviewer_id,scheduled_date,edit_window_start_min,edit_window_end_min,
      parent_video_id,remake_variable,publish_policy_mode,archive_status,created_at,updated_at FROM video_cards`)
  const forged = sha256(JSON.stringify(['test-b',ref.credentialId,handoff.objectType,handoff.objectId,'test-v1']))
  db.prepare(`INSERT INTO media_credentials SELECT 'test-b',credential_id,object_type,object_id,key_version,iv_b64,
    ciphertext_b64,auth_tag_b64,?,created_by_person_id,revoked_at,created_at FROM media_credentials`).run(forged)
  db.exec(`INSERT INTO shoot_handoffs SELECT 'test-b',video_id,raw_version,handoff_id,shooter_person_id,assigned_editor_id,
    share_url,credential_id,status,accepted_by_editor_id,accepted_at,superseded_at,created_at FROM shoot_handoffs`)
  const actor = { ...actors.edit,tenantId:'test-b' }
  assert.ok(objectPolicy(db,actor,video).allowedActions.includes('handoff.accept'))
  denied(() => vault.read(actor,{ ...handoff,...ref },() => {}))
  assert.equal(db.prepare("SELECT outcome FROM credential_access_audit WHERE tenant_id='test-b'").get().outcome,'denied')
})

test('终审阻断未豁免必改项，摘要、同版源片和回执修订身份不能替换', t => {
  const { db,cut,actions } = fixture(t)
  cut()
  db.exec(`INSERT INTO review_notes VALUES('test-a','test-note','TEST-DEMO-001','test-cut','review',
    0,'must_fix','test-body','open',NULL,NULL,1,1)`)
  assert.ok(!actions('owner').includes('review.approve'))
  assert.throws(() => approved(db),/not approvable/)
  assert.throws(() => db.exec("UPDATE review_notes SET status='waived',resolved_by_person_id='review'"),/CHECK/)
  db.exec("UPDATE review_notes SET status='waived',resolved_by_person_id='review',waiver_reason='test-reason'")
  const approve = db.prepare(`INSERT INTO approvals VALUES('test-a',?,'TEST-DEMO-001','test-cut','test-src',?,
    'test-preview',?,'review',NULL,1,1,'approved','test-first',1)`)
  assert.throws(() => approve.run('test-wrong',proxy,digest),/FOREIGN KEY/)
  approve.run('test-first',digest,proxy)
  assert.throws(() => db.exec(`INSERT OR REPLACE INTO approvals SELECT tenant_id,'test-replacement',video_id,cut_version_id,
    source_asset_id,source_sha256,proxy_asset_id,proxy_sha256,reviewer_person_id,NULL,1,1,'approved','test-second',2 FROM approvals`),
    /Append only/)
})

test('不能用相同交接编号转移已绑定的凭据，撤销后不可恢复', t => {
  const { db } = vaultFixture(t)
  for (const patch of ["handoff_id='test-other'","assigned_editor_id='otherEdit'","shooter_person_id='otherShoot'",
    "credential_id=NULL","raw_version=2"])
    assert.throws(() => db.exec('UPDATE shoot_handoffs SET '+patch),/Immutable/)
  db.exec('UPDATE media_credentials SET revoked_at=3')
  assert.throws(() => db.exec('UPDATE media_credentials SET revoked_at=NULL'),/Revoked/)
})

test('不能通过新分录号覆盖已预占费用或重置 Worker 租约', t => {
  const { db } = fixture(t)
  paidJob(db)
  worker(db)
  db.exec("INSERT INTO ai_cost_ledger VALUES('test-a','test-entry','test-job','test-key','reserve','debit',30,1)")
  assert.throws(() => db.exec("INSERT OR REPLACE INTO ai_cost_ledger VALUES('test-a','test-next','test-job','test-new','reserve','debit',1,1)"),
    /Append only/)
  assert.throws(() => db.exec("INSERT OR REPLACE INTO worker_jobs SELECT * FROM worker_jobs"),/replace/)
})

test('不允许从已失去同范围权限的委托人继承审片权', t => {
  const { db,cut,actions } = fixture(t)
  cut()
  db.prepare(`INSERT INTO acting_reviewer_delegations VALUES('test-a','test-delegation','TEST-DEMO-001','test-cut',
    'review','deputy',1,1,1,?,NULL,1)`).run(Date.now()+60000)
  assert.ok(actions('deputy').includes('review.approve'))
  db.exec("UPDATE media_account_grants SET revoked_at=1 WHERE person_id='review'")
  assert.ok(!actions('deputy').includes('review.approve'))
})

test('同片号指定外租户一律 404，同租户会话只能看本地范围', async t => {
  const { db,config,requests } = fixture(t)
  const call = await listen(t,config,{ db })
  db.exec("INSERT INTO videos VALUES('test-b','TEST-DEMO-001','test-b-project','test-b-line','account',1,999)")
  assert.equal((await call(endpoint+'?tenantId=test-b',requests.owner)).status,404)
  assert.equal((await call(endpoint+'?accountId=account&accountId=second',requests.owner)).status,400)
  assert.equal((await call(endpoint,requests.owner)).body.projectId,'project')
  assert.deepEqual((await call(endpoint.replace('access','summary'),requests.owner)).body,{videoId,version:1,totalPlays:0})
})

test('冻结作品和标记为历史保护的作品均不能进入写档队列', async t => {
  const { db,config,requests } = fixture(t)
  const call = await listen(t,config,{ db,authorityClient:{ checkAuthorization:() => ({ status:'VALID' }) } })
  const { authorization } = requests.owner.headers
  const post = () => call(endpoint.replace('access','dossier/sync'),{ method:'POST',body:'{"version":1}',
    headers:{ authorization,origin:config.officeOrigin,'x-csrf-token':sha256(authorization),'idempotency-key':'test-sync' } })
  for (const mutation of ["UPDATE video_cards SET archive_status='frozen_revoked'",
    "UPDATE video_cards SET archive_status='active'; INSERT INTO protected_feishu_resources VALUES('video_code','TEST-DEMO-001','historical')"]) {
    db.exec(mutation)
    assert.ok(!(await call(endpoint,requests.owner)).body.allowedActions.includes('dossier.sync'))
    assert.equal((await post()).status,403)
    assert.equal(db.prepare('SELECT count(*) n FROM outbox_jobs').get().n,0)
  }
})

test('密钥缺配与越权写入只保留拒绝审计，授权不得由客户端伪造', t => {
  const { db,actors } = fixture(t)
  const secret = randomBytes(6).toString('hex')
  for (const keys of [undefined,new Map(),new Map([['test-key',randomBytes(16)]])]) {
    const vault = createCredentialVault({ db,keys,keyVersion:'test-key' })
    assert.throws(() => vault.write(actors.shoot,handoff,secret),{message:'Credential access denied'})
  }
  const vault = createCredentialVault({ db,keys:new Map([['test-key',randomBytes(32)]]),keyVersion:'test-key' })
  assert.throws(() => vault.write({ ...actors.otherShoot,allowedActions:['handoff.repair'] },handoff,secret),
    {message:'Credential access denied'})
  assert.equal(db.prepare('SELECT count(*) n FROM media_credentials').get().n,0)
  assert.equal(db.prepare('SELECT credential_id FROM shoot_handoffs').get().credential_id,null)
  assert.equal(db.prepare("SELECT count(*) n FROM credential_access_audit WHERE outcome='denied' AND action='write'").get().n,4)
})
