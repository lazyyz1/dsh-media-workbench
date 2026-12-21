import { createCipheriv, createDecipheriv, createSecretKey, randomBytes, randomUUID } from 'node:crypto'
import { identifier, sha256 } from '../../shared/contracts/office-identity-v1.mjs'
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
  const iv = randomBytes(12)
  const context = aad(actor,id,target,version)
  const cipher = createCipheriv('aes-256-gcm',getKey(keys,version),iv,{ authTagLength:16 })
  cipher.setAAD(context)
  const ciphertext = Buffer.concat([cipher.update(secret,'utf8'),cipher.final()])
  db.prepare(`INSERT INTO media_credentials(tenant_id,credential_id,object_type,object_id,key_version,
    iv_b64,ciphertext_b64,auth_tag_b64,aad_sha256,created_by_person_id,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)`)
    .run(actor.tenantId,id,target.objectType,target.objectId,version,iv.toString('base64'),ciphertext.toString('base64'),
      cipher.getAuthTag().toString('base64'),sha256(context),actor.personId,now)
  if (db.prepare(`UPDATE shoot_handoffs SET credential_id=? WHERE tenant_id=? AND handoff_id=?
    AND credential_id IS NULL AND status='submitted'`).run(id,actor.tenantId,target.objectId).changes !== 1) denied()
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

// Only trusted server code supplies actors and synchronous consumers. No browser-facing reveal method.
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
