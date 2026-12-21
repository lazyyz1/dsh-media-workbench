import { identifier,sha256 } from '../../shared/contracts/office-identity-v1.mjs'
import { objectPolicy } from '../auth/object-policy.mjs'
import { localSession } from '../auth/authorization.mjs'
import { deny,ServiceError } from '../auth/office-verifier.mjs'
import { transaction } from '../db/connection.mjs'

export const check = (ok,code='INVALID_BODY') => { if (!ok) deny(400,code) }
export const conflict = (ok,code='VERSION_CONFLICT') => { if (!ok) deny(409,code) }
export const allowed = ok => { if (!ok) deny(403,'FORBIDDEN') }
export const found = row => row ?? deny(404,'NOT_FOUND')
export function shape(value,required,optional=[]) {
  check(value && Object.getPrototypeOf(value)===Object.prototype && required.every(k => Object.hasOwn(value,k))
    && Object.keys(value).every(k => required.includes(k) || optional.includes(k)))
}
export function ids(...values) { check(values.every(identifier),'INVALID_ID') }
export function integer(n,min=0) {
  check(Number.isSafeInteger(n) && n>=min,'INVALID_INTEGER')
  return n
}
export function version(expected,actual) { conflict(integer(expected,1)===actual) }
export function date(value) {
  check(typeof value==='string' && /^20\d\d-\d\d-\d\d$/.test(value) && Number.isFinite(Date.parse(value))
    && new Date(value).toISOString().slice(0,10)===value,'INVALID_DATE')
  return value
}
export function clean(text,limit=500) {
  check(typeof text==='string' && text.isWellFormed() && text.length<=limit && text.trim()
    && !/[\x00-\x08\x0b-\x0c\x0e-\x1f\x7f]/.test(text))
  const compact = text.normalize('NFKC').replace(/[\s\p{Cf}._-]/gu,'')
  check(!/提取码|取件码|访问码|密码|口令|pwd|pass(?:word|code)|accesscode|[?&#]code=|1[3-9]\d{9}|客户(?:姓名|原话)|微信号|手机号|(?:https?|ftp):|www\./i.test(compact),
    'SENSITIVE_TEXT')
  return text.trim().normalize('NFC')
}
export function parse(fn,code='INVALID_BODY') {
  try { return fn() } catch (error) {
    if (error instanceof ServiceError) throw error
    deny(400,code)
  }
}
export function principal(ctx,personId) {
  ids(personId)
  const actor = ctx.db.prepare(`SELECT tenant_id tenantId,person_id personId,employment_epoch employmentEpoch,
    grant_version grantVersion,authz_version authzVersion FROM media_principals
    WHERE tenant_id=? AND person_id=? AND employment_status='active'`).get(ctx.tenant,personId)
  allowed(actor)
  return actor
}

export function permit(ctx,target,action) {
  const policy = objectPolicy(ctx.db,ctx.actor,target)
  allowed(policy.allowedActions.includes(action))
  // Re-evaluate the original account, project, role and field scope on retries.
  if (ctx.guards) {
    const { cutVersionId,rawVersion,handoffId,...scope } = target
    const guard = { scope,roles:policy.domainRoles,action }
    ctx.guards.set(JSON.stringify(guard),guard)
  }
  return policy
}
export function video(ctx,id,action='video.read') {
  ids(id)
  const row = found(ctx.db.prepare(`SELECT v.*,c.* FROM videos v JOIN video_cards c USING(tenant_id,video_id)
    WHERE v.tenant_id=? AND v.video_id=?`).get(ctx.tenant,id))
  permit(ctx,{ videoId:id },action)
  return row
}
export function bump(ctx,id) {
  return ctx.db.prepare('UPDATE videos SET version=version+1 WHERE tenant_id=? AND video_id=? RETURNING version')
    .get(ctx.tenant,id).version
}

// Persist only small, non-sensitive acknowledgement fields. Financial deltas and
// external payloads are returned separately, never copied into the audit log.
export function receipt(objectId,result,extra) { return { objectId,result,extra } }
export function halted(objectId,error) { return { objectId,result:{ error },status:409 } }
export function evidence(ctx,action,objectId) {
  const row = ctx.db.prepare(`SELECT status FROM media_audit_events WHERE tenant_id=? AND action=? AND object_id=?
    ORDER BY rowid DESC LIMIT 1`).get(ctx.tenant,action,objectId)
  return row && JSON.parse(row.status).result
}

function replay(ctx,prior,digest) {
  const { result,guards,requestHash,status } = JSON.parse(prior.status)
  conflict(requestHash===digest,'IDEMPOTENCY_CONFLICT')
  for (const { scope,roles,action } of guards) {
    const grant = objectPolicy(ctx.db,ctx.actor,scope)
    allowed(roles.length && roles.every(r => grant.domainRoles.includes(r)))
    if (action.startsWith('funds.') || action.startsWith('brief.') || scope.scope)
      allowed(grant.allowedActions.includes(action))
  }
  return { status,body:result }
}

export function writeOperation(env,route,key,digest,body) {
  const { db,req } = env
  return transaction(db,() => {
    const actor = localSession(req,db)
    const { tenantId:tenant,personId:person } = actor
    const auditId = sha256(JSON.stringify(['workflow',tenant,person,key]))
    const requestHash = sha256(JSON.stringify([actor,route.action,route.params,digest]))
    const ctx = { ...env,actor,tenant,person,now:Date.now(),key:auditId,guards:new Map() }
    const prior = db.prepare('SELECT status FROM media_audit_events WHERE tenant_id=? AND audit_id=?').get(tenant,auditId)
    if (prior) return replay(ctx,prior,requestHash)
    const { objectId,result,extra,status=200 } = route.run(ctx,route.params,body)
    if (!ctx.guards.size || !objectId || !result) throw new Error('Missing workflow guard or receipt')
    const record = JSON.stringify({ requestHash,status,guards:[...ctx.guards.values()],result })
    const inserted = db.prepare('INSERT INTO media_audit_events VALUES(?,?,?,?,?,?,?)')
      .run(tenant,person,auditId,route.action,objectId,record,ctx.now)
    if (inserted.changes!==1) throw new Error('Missing audit event')
    return { status,body:{ ...result,...extra } }
  })
}
