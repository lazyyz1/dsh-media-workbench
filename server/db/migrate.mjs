import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { openDatabase, transaction } from './connection.mjs'
import { initialSchema } from './migrations/001_init.mjs'
import { dossierIdentitySchema,registerProtectedPages } from './migrations/002_dossier_identity.mjs'
import { productionPipelineSchema } from './migrations/003_production_pipeline.mjs'
import { crewDisplayLabelsSchema } from './migrations/004_crew_display_labels.mjs'
import { workbenchExtensionsSchema, applyWorkbenchExtensions } from './migrations/005_workbench_extensions.mjs'
import { haitunMaterialsSchema } from './migrations/006_haitun_materials.mjs'

const migrations = [
  { sql: initialSchema },
  { sql: dossierIdentitySchema, seed: registerProtectedPages },
  { sql: productionPipelineSchema },
  { sql: crewDisplayLabelsSchema },
  { sql: workbenchExtensionsSchema, apply: applyWorkbenchExtensions },
  { sql: haitunMaterialsSchema },
]
export const LATEST_SCHEMA_VERSION = migrations.length

function currentVersion(db) {
  if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table'").get()) return 0
  const versions = db.prepare('SELECT version FROM schema_migrations ORDER BY version').all()
  if (!versions.length || versions.length > LATEST_SCHEMA_VERSION || versions.some((row,i) => row.version !== i+1))
    throw new Error('Schema version mismatch')
  return versions.length
}

function verify(db, version) {
  if (currentVersion(db) !== version) throw new Error('Schema version mismatch')
  const schema = new Map(db.prepare('SELECT name,sql FROM sqlite_schema WHERE sql IS NOT NULL').all()
    .map(row => [row.name,row.sql]))
  for (const { sql } of migrations.slice(0,version)) {
    for (const definition of sql.trim().split(/;\s*(?=CREATE |$)/)) {
      if (!definition) continue
      const name = /^CREATE (?:UNIQUE )?(?:INDEX|TABLE|TRIGGER) (\w+)/.exec(definition)?.[1]
      if (!name || schema.get(name) !== definition) throw new Error('Schema mismatch: ' + name)
    }
  }
  if (!db.prepare('PRAGMA foreign_keys').get().foreign_keys || db.prepare('PRAGMA foreign_key_check').get()
    || db.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok') throw new Error('Database integrity failure')
  return true
}

export function checkSchema(db) { return verify(db,LATEST_SCHEMA_VERSION) }

export function migrateDatabase(db) {
  for (;;) {
    const complete = transaction(db, () => {
      const version = currentVersion(db)
      verify(db,version)
      if (version === LATEST_SCHEMA_VERSION) return true
      if (migrations[version].apply) migrations[version].apply(db)
      else db.exec(migrations[version].sql)
      migrations[version].seed?.(db)
      db.prepare('INSERT INTO schema_migrations VALUES (?,?)').run(version+1, Date.now())
      verify(db,version+1)
      return version+1 === LATEST_SCHEMA_VERSION
    })
    if (complete) return LATEST_SCHEMA_VERSION
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const path = process.env.MEDIA_DB_PATH
  if (!path || path === ':memory:') throw new Error('Set MEDIA_DB_PATH to a persistent database')
  const db = openDatabase(path)
  try {
    console.log('Media schema version', migrateDatabase(db))
  } finally { db.close() }
}
