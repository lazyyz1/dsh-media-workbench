import { DatabaseSync } from 'node:sqlite'
import { existsSync } from 'node:fs'

export function transaction(db, fn) {
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = fn(db)
    if (typeof result?.then === 'function') {
      Promise.resolve(result).catch(() => {})
      throw new TypeError('Transaction must be synchronous')
    }
    db.exec('COMMIT')
    return result
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK')
    throw error
  }
}

export function openDatabase(path, { create = true, preflight } = {}) {
  if (!path || (!create && !existsSync(path))) throw new Error('Database unavailable')
  const db = new DatabaseSync(path, { timeout: 5000 })
  try {
    const tables = db.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all()
    if (tables.length && !tables.some(t => t.name === 'media_principals'))
      throw new Error('Unrecognized database')
    preflight?.(db)
    db.exec('PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON; PRAGMA synchronous=FULL')
    const { journal_mode: mode } = db.prepare('PRAGMA journal_mode=WAL').get()
    if (mode !== 'wal' && path !== ':memory:') throw new Error('WAL required')
    db.transaction = fn => transaction(db, fn)
    return db
  } catch (error) {
    db.close()
    throw error
  }
}
