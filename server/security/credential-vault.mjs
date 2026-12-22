import { createCipheriv, createDecipheriv, createSecretKey, randomBytes, randomUUID } from 'node:crypto'
import { identifier, sha256 } from '../../shared/contracts/office-identity-v1.mjs'
import { localSession } from '../auth/authorization.mjs'
import { deny,ServiceError } from '../auth/office-verifier.mjs'
import { parseHandoffLink } from '../../shared/parsers/cloud-links.mjs'
import { objectPolicy } from '../auth/object-policy.mjs'
import { transaction } from '../db/connection.mjs'

function denied() { throw new Error('Credential access denied') }
function decode(value, length) {
  const bytes = Buffer.from(value,'base64')
  if (bytes.toString('base64') !== value || length !== undefined && bytes.length !== length) denied()
  return bytes
}
function getKey(keys, version) {
  const key = keys.get(version)
  if (!identifier(version) || !Buffer.isBuffer(key) || key.length !== 32) denied()
  return createSecretKey(key)
}
const aad = (actor,id,target,version) => Buffer.from(JSON.stringify([
  actor.tenantId,id,target.objectType,target.objectId,version,
]))

function encrypt(db, keys, version, actor, target, id, secret, now) {
  if (typeof secret !== 'string' || !/^[a-zA-Z0-9_-]{3,12}$/.test(secret)) denied()
  seal(db,keys,version,actor,target,id,secret,now)
  if (db.prepare(`UPDATE shoot_handoffs SET credential_id=? WHERE tenant_id=? AND handoff_id=?
    AND credential_id IS NULL AND status='submitted'`).run(id,actor.tenantId,target.objectId).changes !== 1) denied()
}

function seal(db,keys,version,actor,target,id,secret,now) {
  const iv = randomBytes(12)
  const context = aad(actor,id,target,version)
  const cipher = createCipheriv('aes-256-gcm',getKey(keys,version),iv,{ authTagLength:16 })
  cipher.setAAD(context)
  const ciphertext = Buffer.concat([cipher.update(secret,'utf8'),cipher.final()])
  db.prepare(`INSERT INTO media_credentials(tenant_id,credential_id,object_type,object_id,key_version,
    iv_b64,ciphertext_b64,auth_tag_b64,aad_sha256,created_by_person_id,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)`)
    .run(actor.tenantId,id,target.objectType,target.objectId,version,iv.toString('base64'),ciphertext.toString('base64'),
      cipher.getAuthTag().toString('base64'),sha256(context),actor.personId,now)
}

function decrypt(db, keys, actor, target, id) {
  const row = db.prepare(`SELECT * FROM media_credentials WHERE tenant_id=? AND credential_id=?
    AND object_type=? AND object_id=? AND revoked_at IS NULL`).get(actor.tenantId,id,target.objectType,target.objectId)
  if (!row) denied()
  const context = aad(actor,id,target,row.key_version)
  if (row.aad_sha256 !== sha256(context)) denied()
  const decipher = createDecipheriv('aes-256-gcm',getKey(keys,row.key_version),decode(row.iv_b64,12),{ authTagLength:16 })
  decipher.setAAD(context)
  decipher.setAuthTag(decode(row.auth_tag_b64,16))
  const bytes = decipher.update(decode(row.ciphertext_b64))
  try {
    decipher.final()
    return bytes
  } catch {
    bytes.fill(0)
    denied()
  }
}

// Only trusted server code supplies actors and synchronous consumers. HTTP delivery uses the narrower policy below.
export function createCredentialVault({ db, keys, keyVersion }) {
  function access(action, actor, target, input) {
    const writing = action === 'write'
    let plaintext
    try {
      const id = writing ? randomUUID() : target.credentialId
      // Handoff creation owns the outer transaction. Never deliver decrypted
      // bytes from an uncommitted transaction, even to a trusted consumer.
      const perform = () => {
        const now = Date.now()
        let result = 'denied'
        db.exec('SAVEPOINT credential_operation')
        try {
          if (!identifier(id) || target.objectType !== 'shoot_handoff' || !identifier(target.objectId)
              || target.tenantId !== undefined && actor.tenantId !== target.tenantId) denied()
          const handoff = db.prepare(`SELECT video_id,raw_version,credential_id,status FROM shoot_handoffs
            WHERE tenant_id=? AND handoff_id=?`).get(actor.tenantId,target.objectId)
          if (!handoff || !['submitted','accepted'].includes(handoff.status)) denied()
          const { allowedActions } = objectPolicy(db,actor,{ videoId:handoff.video_id,
            handoffId:target.objectId,rawVersion:handoff.raw_version })
          if (writing) {
            if (!allowedActions.includes('handoff.repair') || handoff.credential_id !== null) denied()
            encrypt(db,keys,keyVersion,actor,target,id,input,now)
          } else {
            if (typeof input !== 'function' || handoff.credential_id !== id
                || !allowedActions.includes(handoff.status === 'submitted' ? 'handoff.accept' : 'cut.upload')) denied()
            plaintext = decrypt(db,keys,actor,target,id)
          }
          result = 'granted'
        } catch {
          // Roll back partial effects, then persist the refusal in the enclosing transaction.
          db.exec('ROLLBACK TO credential_operation')
        }
        db.exec('RELEASE credential_operation')
        const digest = sha256(JSON.stringify([actor.tenantId,id,target.objectType,target.objectId]))
        const audit = db.prepare(`INSERT INTO credential_access_audit(tenant_id,audit_id,person_id,credential_id,target_sha256,action,outcome,created_at)
          VALUES(?,?,?,(SELECT credential_id FROM media_credentials WHERE tenant_id=? AND credential_id=?),?,?,?,?)`)
          .run(actor.tenantId,randomUUID(),actor.personId,actor.tenantId,id ?? null,digest,action,result,now)
        if (audit.changes !== 1) denied()
        return result
      }
      const outcome = writing && db.isTransaction ? perform() : transaction(db,perform)
      if (outcome !== 'granted') denied()
      if (writing) return { credentialId:id }
      const result = input(plaintext)
      if (typeof result?.then === 'function') {
        Promise.resolve(result).catch(() => {})
        denied()
      }
    } catch {
      denied()
    } finally { plaintext?.fill(0) }
  }
  return Object.freeze({
    write: (actor,target,secret) => access('write',actor,target,secret),
    read: (actor,target,consume) => access('read',actor,target,consume),
  })
}

// A refused request may carry a session whose epoch has already ended.
// Use its historical subject only for attribution, never for authorization.
export function auditAccessRefusal(db,req,params) {
  const token = /^Bearer ([\w-]{43})$/.exec(req.headers.authorization)?.[1]
  if (!token) return false
  function record() {
    const subject = db.prepare('SELECT tenant_id,person_id,employment_epoch FROM media_sessions WHERE token_hash=?').get(sha256(token))
    if (!subject) return false
    const target = sha256(JSON.stringify(['handoff.access',subject,params.videoId,params.handoffId,params.rawVersion]))
    const row = db.prepare(`INSERT INTO credential_access_audit VALUES(?,?,?,NULL,?,'read','denied',?)`)
      .run(subject.tenant_id,randomUUID(),subject.person_id,target,Date.now())
    if (row.changes!==1) denied()
    return true
  }
  return db.isTransaction ? record() : transaction(db,record)
}

// V3 requires a real credential FK for every grant. For a link without a code,
// seal its fingerprint separately on first delivery. Never invent a passcode,
// mutate the accepted row, or treat a failed decryption as code-free access.
function linkBinding(db,keys,version,actor,target,url) {
  const prior = db.prepare(`SELECT credential_id FROM media_credentials
    WHERE tenant_id=? AND object_type='shoot_handoff' AND object_id=?`).get(actor.tenantId,target.objectId)
  if (prior) return prior.credential_id
  const id = randomUUID()
  seal(db,keys,version,actor,target,id,sha256(url),Date.now())
  return id
}

export function createDeliveryVault(env) {
  const {db,req,requireWritable,offline,credentialKeys:keys,credentialKeyVersion:version} = env
  function read({videoId,handoffId,rawVersion},key,consume) {
    let plaintext
    try {
      const target = {videoId,handoffId,rawVersion}
      function authorize() {
        const actor = localSession(req,db)
        const {tenantId,personId} = actor
        const row = db.prepare(`SELECT * FROM shoot_handoffs WHERE tenant_id=? AND video_id=?
          ORDER BY raw_version DESC LIMIT 1`).get(tenantId,videoId)
        if (!row || row.handoff_id!==handoffId || row.raw_version!==rawVersion) deny(409,'STALE_HANDOFF')
        if (!objectPolicy(db,actor,target).allowedActions.includes('handoff.access')) deny(403,'FORBIDDEN')
        const auditId = sha256(JSON.stringify(['handoff.access',tenantId,personId,key]))
        const hash = sha256(JSON.stringify([actor,'handoff.access',target]))
        const prior = db.prepare('SELECT target_sha256 FROM credential_access_audit WHERE tenant_id=? AND audit_id=?')
          .get(tenantId,auditId)
        if (prior) deny(409,prior.target_sha256===hash ? 'ACCESS_CONSUMED' : 'IDEMPOTENCY_CONFLICT')
        let link
        try { link = parseHandoffLink(row.share_url,{offline}) } catch { deny(409,'INVALID_SHARE') }
        if (link.cleanUrl!==row.share_url || link.passcode!==null) deny(409,'INVALID_SHARE')
        const binding = {objectType:'shoot_handoff',objectId:handoffId}
        const id = row.credential_id ?? linkBinding(db,keys,version,actor,binding,row.share_url)
        plaintext = decrypt(db,keys,actor,binding,id)
        if (row.credential_id===null) {
          if (!plaintext.equals(Buffer.from(sha256(row.share_url)))) denied()
          plaintext.fill(0)
          plaintext = undefined
        } else {
          const baidu = row.share_url.startsWith('https://pan.baidu.com/')
          if (baidu && plaintext.length!==4 || plaintext.length<3 || plaintext.length>12 ||
            !plaintext.every(c=>c>=48 && c<=57 || c>=65 && c<=90 || c>=97 && c<=122 || !baidu && (c===45 || c===95)) ||
            Buffer.from(row.share_url).includes(plaintext)) deny(409,'INVALID_SHARE')
        }
        requireWritable()
        localSession(req,db)
        if (!objectPolicy(db,actor,target).allowedActions.includes('handoff.access')) deny(403,'FORBIDDEN')
        const audit = db.prepare("INSERT INTO credential_access_audit VALUES(?,?,?,?,?,'read','granted',?)")
          .run(tenantId,auditId,personId,id,hash,Date.now())
        if (audit.changes!==1) denied()
        return row.share_url
      }
      const {url,error} = transaction(db,()=>{
        db.exec('SAVEPOINT delivery')
        try {
          const url = authorize()
          db.exec('RELEASE delivery')
          return {url}
        } catch (error) {
          db.exec('ROLLBACK TO delivery; RELEASE delivery')
          auditAccessRefusal(db,req,target)
          return {error}
        }
      })
      if (error) {
        env.refusalRecorded = true
        if (error.status===401) deny(403,'FORBIDDEN')
        throw error
      }
      const result = consume(url,plaintext)
      if (result?.then) {
        Promise.resolve(result).catch(()=>{})
        denied()
      }
    } catch (error) {
      if (error instanceof ServiceError) throw error
      deny(503,'CREDENTIAL_UNAVAILABLE')
    } finally { plaintext?.fill(0) }
  }
  return Object.freeze({read})
}
