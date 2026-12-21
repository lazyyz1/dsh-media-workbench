import { initialSchema } from '../server/db/migrations/001_init.mjs'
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
    assert.equal(db.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all().length, 21)
    assert.deepEqual(db.prepare('SELECT version FROM schema_migrations ORDER BY version').all().map(x => x.version),[1,2])
    db.prepare('VACUUM INTO ?').run(join(dir, 'copy.sqlite'))
    db.exec('UPDATE schema_migrations SET version=3 WHERE version=2')
  } finally { db.close() }
  for (const name of ['test.sqlite','copy.sqlite']) {
    const copy = openDatabase(join(dir, name), { create: false })
    try {
      if (name.startsWith('test')) assert.throws(() => migrateDatabase(copy), /mismatch/)
      else {
        assert.ok(checkSchema(copy))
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
