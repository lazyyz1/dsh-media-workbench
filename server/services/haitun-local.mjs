import {closeSync,existsSync,lstatSync,openSync,realpathSync} from 'node:fs'
import {dirname,extname,isAbsolute,resolve} from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {sha256} from '../../shared/contracts/office-identity-v1.mjs'
import {transaction} from '../db/connection.mjs'
import {conflict} from './workflow.mjs'

// Optional local archive for a dedicated, ephemeral Harness instance. The only
// durable values are verified business projections, opaque ownership digests
// and hashes of manually supplied proof. It never snapshots the main database.
const active=new WeakMap()
const appId=1213485873
const definitions=[
  `CREATE TABLE pages(
    scope_hash TEXT NOT NULL, observation_id TEXT NOT NULL,
    business_date TEXT NOT NULL,report_kind TEXT NOT NULL,account_scope TEXT NOT NULL,
    captured_at INTEGER NOT NULL,fingerprint TEXT NOT NULL CHECK(length(fingerprint)=64),
    report_json TEXT NOT NULL CHECK(json_valid(report_json)),checksum TEXT NOT NULL CHECK(length(checksum)=64),
    PRIMARY KEY(scope_hash,observation_id)) STRICT`,
  `CREATE TABLE proof(
    scope_hash TEXT NOT NULL, observation_id TEXT NOT NULL,position INTEGER NOT NULL,
    plan_id TEXT NOT NULL,source_ref_hash TEXT NOT NULL,checksum TEXT NOT NULL,
    PRIMARY KEY(scope_hash,observation_id,position),UNIQUE(scope_hash,observation_id,plan_id),
    FOREIGN KEY(scope_hash,observation_id) REFERENCES pages(scope_hash,observation_id)) STRICT`,
  'CREATE INDEX by_scope ON pages(scope_hash,business_date,report_kind,account_scope,captured_at)'
]
const verify=value=>{if(!value)throw Error('INVALID_HAITUN_ARCHIVE')}
const digest=(...items)=>sha256(JSON.stringify(items))
function verifyFile(db){
  verify(db.prepare('PRAGMA application_id').get().application_id===appId)
  const sql=db.prepare("SELECT sql FROM sqlite_schema WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%'").all()
  verify(sql.length===definitions.length && definitions.every(s=>sql.some(r=>r.sql===s)))
  verify(db.prepare('PRAGMA quick_check').get().quick_check==='ok')
  verify(!db.prepare('PRAGMA foreign_key_check').get())
}

export function openHaitunArchive(db,{path,namespace}) {
  verify(!db.location() && !active.has(db) && !db.isTransaction)
  verify(typeof namespace==='string' && /^[\p{L}\p{N}_.:-]{1,100}$/u.test(namespace))
  verify(typeof path==='string' && isAbsolute(path) && !/^(?:\\\\|\/\/)/.test(path) &&
    /\.(?:sqlite3?|db)$/i.test(extname(path)) && resolve(path)===path)
  const folder=dirname(path)
  verify(lstatSync(folder).isDirectory() && realpathSync(folder)===folder)
  const fresh=!existsSync(path)
  if(fresh)closeSync(openSync(path,'wx',0o600))
  const info=lstatSync(path)
  verify(info.isFile() && info.nlink===1 && !info.isSymbolicLink() && realpathSync(path)===path)
  const file=new DatabaseSync(path,{readOnly:!fresh,timeout:5000})
  try {
    if(fresh)transaction(file,()=>{
      file.exec('PRAGMA application_id='+appId)
      for(const sql of definitions)file.exec(sql)
    })
    verifyFile(file)
  } finally {file.close()}
  // Participation in the existing API transaction prevents a failed local
  // audit or an exception from leaving a durable orphan observation.
  db.prepare('ATTACH DATABASE ? AS ht_source').run(path)
  try {
    db.exec('PRAGMA ht_source.synchronous=FULL')
    verify(db.prepare('PRAGMA ht_source.application_id').get().application_id===appId)
    active.set(db,namespace)
  }catch(e){db.exec('DETACH DATABASE ht_source');throw e}
  return ()=>{
    if(!active.has(db))return
    if(db.isOpen)db.exec('DETACH DATABASE ht_source')
    active.delete(db)
  }
}

export const isolated=db=>active.has(db)
export const ownerHash=(db,owner)=>digest('haitun-source-v1',active.get(db)??'',...owner)
export function pageScope(db,owner,clause){
  return isolated(db)?{table:'ht_source.pages',where:'scope_hash=?',args:[ownerHash(db,owner)]}:
    {table:'haitun_observations',where:clause,args:owner}
}
export function persistPage(db,owner,id,page,serialized) {
  const scope=ownerHash(db,owner)
  const args=[scope,id,page.day,page.report,page.scope,Date.parse(page.capturedAt),page.sourceFingerprint,serialized]
  db.prepare('INSERT INTO ht_source.pages VALUES(?,?,?,?,?,?,?,?,?)').run(...args,digest(...args))
}
export function persistLink(db,owner,id,index,planId,sourceRefHash) {
  const args=[ownerHash(db,owner),id,index,planId,sourceRefHash]
  db.prepare('INSERT INTO ht_source.proof VALUES(?,?,?,?,?,?)').run(...args,digest(...args))
}
export function archivedPage(db,record){
  const {scope_hash:scope,observation_id:id,business_date:day,report_kind:kind,account_scope:account,
    captured_at:stamp,fingerprint,report_json:serialized,checksum}=record
  conflict(checksum===digest(scope,id,day,kind,account,stamp,fingerprint,serialized),'HAITUN_STORED_REPORT_CHANGED')
  const links=db.prepare('SELECT position AS "index",plan_id planId,source_ref_hash sourceRefHash,checksum FROM ht_source.proof WHERE scope_hash=? AND observation_id=? ORDER BY position')
    .all(scope,id).map(({index,planId,sourceRefHash,checksum})=>{
      conflict(checksum===digest(scope,id,index,planId,sourceRefHash),'HAITUN_LINK_CONFLICT')
      return {index,planId,sourceRefHash}
    })
  return {serialized,links}
}
