import { directories,tables } from '../feishu/kb-targets.mjs'
import { refreshRules } from '../feishu/kb-rules-reader.mjs'
import { digest } from '../feishu/block-builder.mjs'
import { localSession,requireAuthorized } from '../auth/authorization.mjs'
import { sha256 } from '../../shared/contracts/office-identity-v1.mjs'
import { deny } from '../auth/office-verifier.mjs'
import { permit,shape,conflict } from './workflow.mjs'

export const labels = { duanzong_b:'段局教培 B 端',duanzong_c:'天工少年 C 端',shanshi_b:'山石 IP' }
const actions = { pacing_rules:'rules.08.refresh',banned_words:'rules.09.refresh' }
export function refreshAction(kind) {
  if (!Object.hasOwn(actions,kind)) deny(404,'NOT_FOUND')
  return actions[kind]
}

export function center(ctx) {
  const { allowedActions } = permit(ctx,{scope:'center'},'rules.read')
  const rules = Object.entries(actions).map(([ruleKind,action]) => {
    const row = ctx.db.prepare(`SELECT * FROM kb_rule_snapshots WHERE tenant_id=? AND rule_kind=?
      ORDER BY fetched_at DESC,rowid DESC LIMIT 1`).get(ctx.tenant,ruleKind)
    let status = row?.status ?? 'STALE'
    if (status==='ACTIVE') {
      const items = JSON.parse(row.rules_json)
      if (row.expires_at<=Date.now()) status = 'STALE'
      else if (row.table_id!==tables[ruleKind].tableId || row.base_token!==tables[ruleKind].baseToken) status = 'SCHEMA_DRIFT'
      else if (!Array.isArray(items) || !items.length || items.length!==row.item_count || digest(items)!==row.content_hash)
        status = 'INVALID_CONTENT'
    }
    return { ruleKind,status,itemCount:row?.item_count ?? 0,expiresAt:row?.expires_at ?? null,
      fetchedAt:row?.fetched_at ?? null,allowedActions:allowedActions.filter(a=>a===action) }
  })
  return { rules,allowedActions,directories:Object.keys(directories).map(destinationId=>({destinationId,label:labels[destinationId]})) }
}

export async function refresh(env,{ruleKind},key,body) {
  shape(body,[])
  const {db,req,ruleReader:reader} = env
  const action = refreshAction(ruleKind)
  const check = () => {
    const actor = localSession(req,db)
    permit({db,actor},{scope:'center'},action)
    return actor
  }
  const actor = check()
  const {tenantId,personId} = actor
  if (!reader?.client || !reader.schemas?.[ruleKind] || !reader.review || !reader.assertAuthorized)
    deny(503,'FEISHU_DISABLED')
  const id = sha256(JSON.stringify(['workflow',tenantId,personId,key]))
  const requestHash = sha256(JSON.stringify([actor,action]))
  const prior = db.prepare('SELECT status FROM media_audit_events WHERE tenant_id=? AND audit_id=?').get(tenantId,id)
  if (prior) {
    const receipt = JSON.parse(prior.status)
    conflict(receipt.requestHash===requestHash && receipt.result,'IDEMPOTENCY_CONFLICT')
    return receipt.result
  }
  // Reserve the key before any asynchronous read. An interrupted refresh cannot be replayed blindly.
  db.prepare('INSERT INTO media_audit_events VALUES(?,?,?,?,?,?,?)')
    .run(tenantId,personId,id,action,ruleKind,JSON.stringify({requestHash}),Date.now())
  const result = await refreshRules({ db,tenantId,ruleKind,client:reader.client,schema:reader.schemas[ruleKind],
    ttlMs:reader.ttlMs,review:reader.review,async assertAuthorized(context) {
      if (!await reader.assertAuthorized({...context,actor})) return false
      await requireAuthorized(req,{...env,action,sensitive:true})
      check()
      return true
    } })
  db.prepare('UPDATE media_audit_events SET status=? WHERE tenant_id=? AND audit_id=?')
    .run(JSON.stringify({requestHash,result}),tenantId,id)
  check()
  return result
}
