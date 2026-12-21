import { randomUUID } from 'node:crypto'
import { transaction } from '../db/connection.mjs'
import { digest } from './block-builder.mjs'
import { ensure } from './document-state.mjs'
import { authorizeTable,textValue,validateFields,validateValue } from './bitable-schema.mjs'
import { tables,validId } from './kb-targets.mjs'

const scope = 'tenant_id=? AND rule_kind=?'
const injection = /忽略.*(?:指令|提示|规则)|系统提示|执行(?:脚本|命令)|覆盖.*指令|ignore.*(?:instruction|previous|prompt)|systemprompt|<\/?(?:script|system)|javascript:|\b(?:curl|powershell)\b/i
function getTarget(tenantId,kind) {
  ensure(validId(tenantId) && ['pacing_rules','banned_words'].includes(kind),'Invalid rule scope')
  return tables[kind]
}

function content(records,fields,previous) {
  ensure(Array.isArray(records) && records.length && records.length * 2 >= previous,'Rule count anomaly')
  const ids = new Set()
  return records.map(({ record_id: id,fields: row }) => {
    ensure(validId(id) && !ids.has(id),'Duplicate rule')
    ids.add(id)
    const values = {}
    for (const field of fields) {
      const value = row[field.name]
      if (field.name === '备注' && value == null) continue
      validateValue(field,value)
      const list = Array.isArray(value) ? value : [value]
      ensure(list.length > 0 && list.every(v => typeof v === 'string' && textValue(v)
        && !injection.test(v.normalize('NFKC').replace(/[\s\p{C}]/gu,''))),'Unsafe rule')
      values[field.name] = value
    }
    return { id,values }
  }).sort((a,b) => a.id.localeCompare(b.id))
}

export function readActiveRules({ db,tenantId,ruleKind,now = Date.now }) {
  const target = getTarget(tenantId,ruleKind)
  const row = db.prepare("SELECT * FROM kb_rule_snapshots WHERE "+scope+" AND status='ACTIVE'").get(tenantId,ruleKind)
  const closed = { status: 'STALE',rules: [],adAutomation: false,blockAutomaticApproval: true }
  if (!row) return closed
  const rules = JSON.parse(row.rules_json)
  if (row.expires_at <= now() || row.table_id !== target.tableId || row.base_token !== target.baseToken ||
    !Array.isArray(rules) || !rules.length || rules.length !== row.item_count || digest(rules) !== row.content_hash) {
    db.prepare("UPDATE kb_rule_snapshots SET status='STALE' WHERE "+scope+" AND snapshot_id=?")
      .run(tenantId,ruleKind,row.snapshot_id)
    return closed
  }
  return { status: 'ACTIVE',snapshotId: row.snapshot_id,rules,adAutomation: false,
    blockAutomaticApproval: ruleKind !== 'banned_words' }
}

export async function refreshRules({ db,tenantId,ruleKind,client,schema,assertAuthorized,review,ttlMs,now = Date.now }) {
  const target = getTarget(tenantId,ruleKind)
  const time = now()
  ensure(Number.isSafeInteger(ttlMs) && ttlMs > 0 && Number.isSafeInteger(time+ttlMs),'Invalid rule lifetime')
  const snapshotId = randomUUID()
  const keys = [tenantId,ruleKind,snapshotId]
  const context = { tenantId,target,snapshotId }
  const previous = db.prepare(`SELECT * FROM kb_rule_snapshots WHERE ${scope}
    AND status IN ('ACTIVE','STALE') AND item_count>0 ORDER BY fetched_at DESC,rowid DESC LIMIT 1`)
    .get(tenantId,ruleKind)
  db.prepare(`INSERT INTO kb_rule_snapshots(tenant_id,rule_kind,snapshot_id,base_token,table_id,status,fetched_at,
    expires_at,rules_json,diff_summary_json) VALUES(?,?,?,?,?,'FETCHING',?,?,'[]','{}')`)
    .run(...keys,target.baseToken,target.tableId,time,time+ttlMs)
  const update = (status,patch = {}) => {
    const fields = Object.keys(patch)
    const assignments = ['status',...fields].map(field => field+'=?').join(',')
    ensure(db.prepare('UPDATE kb_rule_snapshots SET '+assignments+' WHERE '+scope+' AND snapshot_id=?')
      .run(status,...Object.values(patch),...keys).changes)
    return { status,snapshotId }
  }
  let failure = 'ACCESS_DENIED'
  try {
    await authorizeTable(assertAuthorized,{ ...context,action: 'rules.read' })
    failure = 'REFRESH_FAILED'
    const { schemaHash,fields } = await validateFields(client,target,schema)
    if (previous && previous.schema_hash !== schemaHash) return update('SCHEMA_DRIFT')
    update('SCHEMA_VALIDATED',{ schema_hash: schemaHash })
    const records = await client.listRecords(target)
    failure = 'INVALID_CONTENT'
    const rules = content(records,fields,previous?.item_count ?? 0)
    const contentHash = digest(rules)
    const diff = { previous: previous?.item_count ?? 0,current: rules.length,changed: previous?.content_hash !== contentHash }
    update('CONTENT_VALIDATED',{ content_hash: contentHash,item_count: rules.length,rules_json: JSON.stringify(rules),
      diff_summary_json: JSON.stringify(diff) })
    failure = 'ACCESS_DENIED'
    ensure(typeof review === 'function' && await review({ ...context,contentHash,rules: structuredClone(rules),diff }) === true)
    await authorizeTable(assertAuthorized,{ ...context,action: 'rules.activate',contentHash })
    update('REVIEWED')
    failure = 'REFRESH_FAILED'
    return transaction(db,() => {
      if (now() >= time+ttlMs) return update('STALE')
      const current = db.prepare("SELECT snapshot_id FROM kb_rule_snapshots WHERE "+scope+" AND status='ACTIVE'")
        .get(tenantId,ruleKind)
      ensure(!current || current.snapshot_id === previous?.snapshot_id,'Concurrent promotion')
      db.prepare("UPDATE kb_rule_snapshots SET status='STALE' WHERE "+scope+" AND status='ACTIVE'").run(tenantId,ruleKind)
      return update('ACTIVE')
    })
  } catch (error) {
    if (error.kind === 'access_denied') failure = 'ACCESS_DENIED'
    else if (/schema/i.test(error.message)) failure = 'SCHEMA_DRIFT'
    return update(failure)
  }
}
