import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { openDatabase, transaction } from './connection.mjs'
import { initialSchema } from './migrations/001_init.mjs'

export const LATEST_SCHEMA_VERSION = 1
export function checkSchema(db) {
  const versions = db.prepare('SELECT version FROM schema_migrations ORDER BY version').all()
  if (versions.length !== LATEST_SCHEMA_VERSION || versions.some((row, i) => row.version !== i + 1))
    throw new Error('Schema version mismatch')
  db.prepare('SELECT payload_sha256 FROM media_revocation_receipts LIMIT 1').get()
  db.prepare('SELECT employment_status FROM media_principals LIMIT 1').get()
  for (const table of ['media_sessions','media_used_jtis','media_role_grants','media_account_grants',
    'media_audit_events','videos','outbox_jobs','external_receipts','dossier_bindings','dossier_blocks'])
    db.prepare('SELECT tenant_id FROM ' + table + ' LIMIT 1').get()
  return true
}

export function migrateDatabase(db) {
  return transaction(db, () => {
    if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table'").get()) {
      db.exec(initialSchema)
      db.prepare('INSERT INTO schema_migrations VALUES (?,?)').run(LATEST_SCHEMA_VERSION, Date.now())
    }
    checkSchema(db)
    return LATEST_SCHEMA_VERSION
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const path = process.env.MEDIA_DB_PATH
  if (!path || path === ':memory:') throw new Error('Set MEDIA_DB_PATH to a persistent database')
  const db = openDatabase(path)
  try {
    console.log('Media schema version', migrateDatabase(db))
  } finally { db.close() }
}
