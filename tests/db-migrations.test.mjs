import { initialSchema } from '../server/db/migrations/001_init.mjs'
import { dossierIdentitySchema, registerProtectedPages } from '../server/db/migrations/002_dossier_identity.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { openDatabase } from '../server/db/connection.mjs'
import { migrateDatabase, checkSchema, LATEST_SCHEMA_VERSION } from '../server/db/migrate.mjs'

test('显式迁移、重开、备份恢复、版本拒绝和 SQLite 约束', t => {
  const dir = mkdtempSync(join(process.cwd(), 'test-db-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'test.sqlite')
  assert.throws(() => openDatabase(file, { create: false }))
  const db = openDatabase(file)
  try {
    assert.throws(() => checkSchema(db))
    for (const [key, value] of Object.entries({ foreign_keys: 1, journal_mode: 'wal', synchronous: 2, busy_timeout: 5000 }))
      assert.equal(Object.values(db.prepare('PRAGMA ' + key).get())[0], value)
    assert.equal(migrateDatabase(db), LATEST_SCHEMA_VERSION)
    assert.equal(migrateDatabase(db), LATEST_SCHEMA_VERSION)
    assert.equal(LATEST_SCHEMA_VERSION, 6)
    assert.equal(db.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all().length, 56)
    assert.deepEqual(db.prepare('SELECT version FROM schema_migrations ORDER BY version').all().map(x => x.version),[1,2,3,4,5,6])
    db.exec("INSERT INTO video_number_sequences VALUES('test-a','DZ','261221',7)")
    db.prepare('VACUUM INTO ?').run(join(dir, 'copy.sqlite'))
    db.exec('UPDATE schema_migrations SET version=7 WHERE version=6')
  } finally { db.close() }
  for (const name of ['test.sqlite','copy.sqlite']) {
    const copy = openDatabase(join(dir, name), { create: false })
    try {
      if (name.startsWith('test')) assert.throws(() => migrateDatabase(copy), /mismatch/)
      else {
        assert.ok(checkSchema(copy))
        assert.equal(copy.prepare('SELECT last_sequence FROM video_number_sequences').get().last_sequence,7)
        assert.equal(copy.prepare('PRAGMA integrity_check').get().integrity_check, 'ok')
      }
    } finally { copy.close() }
  }
})

test('同步事务拒绝 Promise、异常回滚、跨租户外键拒绝', t => {
  const db = openDatabase(':memory:')
  t.after(() => db.close())
  db.exec(initialSchema)
  db.exec('INSERT INTO schema_migrations VALUES(1,0)')
  assert.equal(db.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all().length,13)
  const insert = () => db.exec("INSERT INTO videos VALUES('a','TEST-DEMO-001','p','line','account',1,NULL)")
  assert.throws(() => db.transaction(async () => insert()), /synchronous/)
  assert.throws(() => db.transaction(() => { insert(); throw new Error('rollback') }), /rollback/)
  db.transaction(insert)
  assert.throws(() => db.exec("INSERT INTO external_receipts VALUES('b','TEST-DEMO-001','full','op','pending','hash','{}',0)"), /FOREIGN KEY/)
  migrateDatabase(db)
  assert.throws(() => db.exec("INSERT INTO dossier_title_reservations VALUES('b','test','title','TEST-DEMO-001')"), /FOREIGN KEY/)
  assert.throws(() => db.exec("INSERT INTO external_receipts VALUES('a','TEST-DEMO-001','full','op','pending','hash','{}',0)"), /read-only/)
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), [])
})

test('真实 v1 → v2 → v3 → v4 文件升级，写版本时故障整批回滚，恢复后新旧保护均生效', t => {
  const dir = mkdtempSync(join(process.cwd(), 'test-db-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'upgrade.sqlite')
  const db = openDatabase(file)
  try {
    db.exec(initialSchema)
    db.exec(`INSERT INTO schema_migrations VALUES(1,101);
      INSERT INTO videos VALUES('test-a','TEST-DEMO-001','project','line','account',2,7);
      INSERT INTO dossier_bindings VALUES('test-a','TEST-DEMO-001','full','123','test-parent','test-old','test-doc',1,'synced','hash',1);
      INSERT INTO dossier_blocks VALUES('test-a','TEST-DEMO-001','full','protected.boss_note','test-note',1,1,'hash','{}');
      INSERT INTO external_receipts VALUES('test-a','TEST-DEMO-001','full','test-op','done','hash','{}',1)`)
    db.transaction(() => {
      db.exec(dossierIdentitySchema)
      registerProtectedPages(db)
      db.exec('INSERT INTO schema_migrations VALUES(2,202)')
    })
    db.exec(`INSERT INTO protected_feishu_resources VALUES('docx','test-locked','historical');
      INSERT INTO dossier_bindings_v2(tenant_id,binding_id,video_id,dossier_kind,projection_policy,destination_id,
        space_id,parent_node_token,node_token,document_id,display_title,layout_version,acl_policy_version,
        last_attempted_video_version,status,updated_at)
        VALUES('test-a','test-binding','TEST-DEMO-001','canonical','employee_safe_v1','duanzong_b',
          '123','test-parent','test-new','test-new-doc','test-title','v1','v1',2,'synced',1)`)
    const schema = () => db.prepare('SELECT name,sql FROM sqlite_schema ORDER BY name').all()
    const historical = () => ['videos','dossier_bindings','dossier_blocks','external_receipts',
      'dossier_bindings_v2','protected_feishu_resources'].map(table => db.prepare('SELECT * FROM ' + table).all())
    const before = historical()
    assert.ok(before.at(-1).length > 1)
    assert.equal(db.prepare("SELECT count(*) n FROM sqlite_schema WHERE type='table'").get().n,21)
    assert.deepEqual(db.prepare('SELECT version FROM schema_migrations ORDER BY version').all().map(x => x.version),[1,2])
    assert.throws(() => checkSchema(db),/version mismatch/)
    db.exec(`CREATE TRIGGER fail_v3 BEFORE INSERT ON schema_migrations WHEN NEW.version=3
      BEGIN SELECT RAISE(ABORT,'test v3 rollback'); END`)
    const original = schema()
    assert.throws(() => migrateDatabase(db),/test v3 rollback/)
    assert.deepEqual(schema(),original)
    assert.deepEqual(historical(),before)
    db.exec('DROP TRIGGER fail_v3')
    db.exec(`CREATE TRIGGER fail_v4 BEFORE INSERT ON schema_migrations WHEN NEW.version=4
      BEGIN SELECT RAISE(ABORT,'test v4 rollback'); END`)
    assert.throws(() => migrateDatabase(db),/test v4 rollback/)
    assert.deepEqual(db.prepare('SELECT version FROM schema_migrations ORDER BY version').all().map(x=>x.version),[1,2,3])
    assert.equal(db.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all().length,47)
    assert.throws(()=>db.prepare('SELECT * FROM crew_display_labels'),/no such table/)
    assert.deepEqual(historical(),before)
    db.exec('DROP TRIGGER fail_v4')
    for (let i=0;i<2;i++) {
      assert.equal(migrateDatabase(db),6)
      assert.ok(checkSchema(db))
      assert.deepEqual(historical(),before)
    }
    for (const table of ['dossier_bindings','dossier_blocks','external_receipts']) {
      for (const statement of [`UPDATE ${table} SET tenant_id=tenant_id`,`DELETE FROM ${table}`,`INSERT INTO ${table} SELECT * FROM ${table}`])
        assert.throws(() => db.exec(statement),/read-only/)
    }
    assert.throws(() => db.exec("UPDATE dossier_bindings_v2 SET document_id='test-locked'"),/Protected resource/)
    assert.deepEqual(historical(),before)
    db.prepare('VACUUM INTO ?').run(join(dir,'backup.sqlite'))
  } finally { db.close() }
  for (const name of ['upgrade.sqlite','backup.sqlite']) {
    const copy = openDatabase(join(dir,name),{ create:false,preflight:checkSchema })
    try {
      assert.deepEqual(copy.prepare('SELECT applied_at FROM schema_migrations ORDER BY version LIMIT 2').all()
        .map(row => row.applied_at),[101,202])
      assert.equal(copy.prepare('SELECT total_plays FROM videos').get().total_plays,7)
      assert.equal(copy.prepare('SELECT document_id FROM dossier_bindings_v2').get().document_id,'test-new-doc')
      assert.throws(() => copy.exec('DELETE FROM dossier_blocks'),/read-only/)
    } finally { copy.close() }
  }
})

test('005 严格接管既有扩展表并拒绝半迁移或结构漂移', async t => {
  const { productionPipelineSchema } = await import('../server/db/migrations/003_production_pipeline.mjs')
  const { crewDisplayLabelsSchema } = await import('../server/db/migrations/004_crew_display_labels.mjs')
  const { extensionGroups } = await import('../server/db/migrations/005_workbench_extensions.mjs')
  const v4 = () => {
    const db = openDatabase(':memory:')
    t.after(() => db.close())
    db.exec(initialSchema); db.exec('INSERT INTO schema_migrations VALUES(1,1)')
    db.exec(dossierIdentitySchema); registerProtectedPages(db); db.exec('INSERT INTO schema_migrations VALUES(2,2)')
    db.exec(productionPipelineSchema); db.exec('INSERT INTO schema_migrations VALUES(3,3)')
    db.exec(crewDisplayLabelsSchema); db.exec('INSERT INTO schema_migrations VALUES(4,4)')
    return db
  }
  // 1. Pre-existing extension group (original_lessons) with row is adopted without data loss
  const db1 = v4()
  db1.exec("INSERT INTO media_principals VALUES('t1','p1',1,1,1,'active','[\"member\"]',1)")
  db1.exec("INSERT INTO videos VALUES('t1','V1','proj','edu','acc',1,0)")
  db1.exec(extensionGroups[1].tables[0][1])
  db1.exec("INSERT INTO original_lessons VALUES('t1','V1',1,1,'p1',1,1,1,'paid','标题','事实','动作',99)")
  assert.equal(migrateDatabase(db1), 6)
  assert.ok(checkSchema(db1))
  assert.equal(db1.prepare('SELECT title FROM original_lessons WHERE video_id=?').get('V1').title, '标题')
  assert.equal(db1.prepare("SELECT count(*) n FROM sqlite_schema WHERE type='table'").get().n, 56)

  // 2. Partial haitun_observations group (only 1 of 3 tables) must fail and roll back
  const db2 = v4()
  db2.exec(extensionGroups[0].tables[0][1])
  assert.throws(() => migrateDatabase(db2), /Partial extension tables/)
  assert.deepEqual(db2.prepare('SELECT version FROM schema_migrations ORDER BY version').all().map(r=>r.version), [1,2,3,4])

  // 3. Drifted DDL must fail and roll back
  const db3 = v4()
  db3.exec('CREATE TABLE original_lessons(id INTEGER PRIMARY KEY) STRICT')
  assert.throws(() => migrateDatabase(db3), /Extension schema drift/)
  assert.deepEqual(db3.prepare('SELECT version FROM schema_migrations ORDER BY version').all().map(r=>r.version), [1,2,3,4])
})
