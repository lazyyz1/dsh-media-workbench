import { LATEST_SCHEMA_VERSION } from '../server/db/migrate.mjs'
import { backup, DatabaseSync } from 'node:sqlite'
import { lstatSync,mkdirSync,readdirSync,renameSync,rmdirSync,unlinkSync } from 'node:fs'
import { dirname,join } from 'node:path'
import { parseArgs } from 'node:util'
import { sha256 } from '../shared/contracts/office-identity-v1.mjs'
import { inProtectionWindow } from '../worker/scheduler.mjs'
import { backupOptions,checkMount,main,cli,ensure,inside,safePath } from './ops-common.mjs'
import { assetsName,databaseName,hashes,inspectDatabase,json,manifestName,save,stampOf,sumFile,
  verifyResults,verifySnapshot } from './snapshot.mjs'

async function expire(root,before,sourceId) {
  let removed = 0
  for (const item of readdirSync(root,{withFileTypes:true})) {
    if (!item.isDirectory() || !/^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d\.\d{3}Z$/.test(item.name)
      || item.name>=before) continue
    const dir = join(root,item.name)
    const {manifest,results} = await verifySnapshot(dir)
    if (manifest.sourceId!==sourceId || stampOf(manifest.createdAt)!==item.name) continue
    // Never recursively delete arbitrary siblings, partial snapshots or unknown artifacts.
    for (const name of [...results,databaseName,assetsName,manifestName,'SHA256SUMS']) unlinkSync(join(dir,name))
    rmdirSync(join(dir,'work'))
    rmdirSync(dir)
    removed++
  }
  return removed
}

export async function createBackup({ source,workRoot,root,mount,keepDays=14,now=Date.now(),forceWindow=false }) {
  ensure(Number.isSafeInteger(now) && (forceWindow===true || !inProtectionWindow('media.backup',now,0)),'PROTECTION_WINDOW')
  ensure(Number.isSafeInteger(keepDays) && keepDays>=1 && Number.isFinite(new Date(now-keepDays*86400000).valueOf()))
  source = safePath(source)
  root = safePath(root)
  workRoot = safePath(workRoot)
  ensure(lstatSync(source).isFile() && lstatSync(workRoot).isDirectory() && !inside(root,source)
    && !inside(root,workRoot) && !inside(workRoot,root) && root!==workRoot,'PATH_OVERLAP')
  checkMount(root,mount)
  const stamp = stampOf(now)
  const partial = join(root,'.partial-'+stamp)
  const destination = join(root,stamp)
  const dbFile = join(partial,databaseName)
  const work = join(partial,'work')
  ensure(!lstatSync(destination,{throwIfNoEntry:false}),'SNAPSHOT_EXISTS')
  for (const suffix of ['-wal','-shm','-journal']) safePath(source+suffix)
  const db = new DatabaseSync(source,{ readOnly:true,timeout:5000 })
  try {
    ensure(db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='media_principals'").get())
    mkdirSync(root,{recursive:true,mode:0o700})
    mkdirSync(partial,{mode:0o700})
    mkdirSync(work,{mode:0o700})
    await backup(db,dbFile,{rate:128})
  } finally { db.close() }

  const copy = new DatabaseSync(dbFile)
  let results,counts
  try {
    const inspected = inspectDatabase(copy)
    counts = inspected.counts
    save(join(partial,assetsName),json(inspected.cos))
    results = verifyResults(copy,workRoot,work)
  } finally { copy.close() }
  const sums = await hashes(partial,[databaseName,assetsName,...results])
  const manifest = { format:'dsh-media-v1',createdAt:new Date(now).toISOString(),schemaVersion:LATEST_SCHEMA_VERSION,
    sourceId:sha256(source),sourceDirectoryId:sha256(dirname(source)),workId:sha256(workRoot),
    counts,resultCount:results.length,sha256:sums,
    keyCustody:'Keep decryption keys offline and separate. This snapshot contains private application data, not COS objects.' }
  const data = json(manifest)
  save(join(partial,manifestName),data)
  save(join(partial,'SHA256SUMS'),sumFile({ ...sums,[manifestName]:sha256(data) }))
  await verifySnapshot(partial)
  renameSync(partial,destination)
  const removed = await expire(root,stampOf(now-keepDays*86400000),manifest.sourceId)
  return { directory:destination,stamp,removed,assetCount:counts.media_assets,resultCount:results.length }
}

if (main(import.meta.url)) await cli(async () => {
  const {values} = parseArgs({options:{'force-window':{type:'boolean'}}})
  const { stamp,removed,assetCount,resultCount } = await createBackup({ ...backupOptions(process.env),
    forceWindow:values['force-window'] })
  return { ok:true,stamp,removed,assetCount,resultCount }
})
