import { randomUUID } from 'node:crypto'
import { transaction } from '../db/connection.mjs'
import { ensure } from './document-state.mjs'
import { digest } from './block-builder.mjs'
import { LAYOUT, assertWritable, validId } from './kb-targets.mjs'

const scope = 'tenant_id=? AND video_id=?'
const fence = scope + ' AND lease_generation=? AND lease_owner=? AND lease_expires_at>?'
const ttl = 180000
export function createLedger(db, [tenant,video,kind], hash, { now = Date.now } = {}) {
  ensure(kind === 'canonical')
  const keys = [tenant,video]
  const owner = randomUUID()
  let generation, operationId
  const operation = () => db.prepare('SELECT * FROM external_operations WHERE '+scope).get(...keys)
  const binding = () => db.prepare('SELECT * FROM dossier_bindings_v2 WHERE '+scope).get(...keys)
  function renew() {
    const time = now()
    ensure(db.prepare('UPDATE external_operations SET lease_expires_at=? WHERE '+fence)
      .run(time+ttl,...keys,generation,owner,time).changes === 1,'Sync lease expired')
  }
  // Every mutation, including child inserts, is fenced in the same immediate transaction.
  const write = fn => {
    const guarded = () => { renew(); return fn() }
    return db.isTransaction ? guarded() : transaction(db,guarded)
  }
  function get(step) {
    const row = db.prepare(`SELECT * FROM external_operation_attempts WHERE tenant_id=? AND operation_id=?
      AND step=? ORDER BY attempt_id DESC LIMIT 1`).get(tenant,operationId,step)
    if (row) return { status: row.status, hash: row.payload_sha256, data: JSON.parse(row.result_json) }
  }
  function record(step,status,data = {}) {
    write(() => {
      db.prepare(`INSERT INTO external_operation_attempts
        (tenant_id,operation_id,lease_generation,step,status,payload_sha256,result_json,updated_at)
        VALUES(?,?,?,?,?,?,?,?)`).run(tenant,operationId,generation,step,status,hash,JSON.stringify(data),now())
    })
  }
  function transition(status,node) {
    write(() => {
      ensure(db.prepare(`UPDATE external_operations SET status=?,updated_at=?,node_token=coalesce(?,node_token),
        document_id=coalesce(?,document_id) WHERE ${fence}`).run(status,now(),node?.node_token ?? null,
        node?.obj_token ?? null,...keys,generation,owner,now()).changes)
      record('state',status)
    })
  }
  function reserve(title) {
    return write(() => {
      const prior = db.prepare('SELECT display_title FROM dossier_title_reservations WHERE '+scope).get(...keys)
      if (prior) return prior.display_title
      ensure(operation().status === 'INTENT_CREATED' && typeof title === 'string','Missing reserved title')
      const dest = operation().destination_id
      const used = db.prepare('SELECT 1 FROM dossier_title_reservations WHERE tenant_id=? AND destination_id=? AND display_title=?')
        .get(tenant,dest,title)
      const chosen = used ? title + '（' + video + '）' : title
      ensure(!/full|sanitized|\d{13}/i.test(chosen),'Invalid reserved title')
      db.prepare('INSERT INTO dossier_title_reservations VALUES(?,?,?,?)').run(tenant,dest,chosen,video)
      transition('TITLE_RESERVED')
      return chosen
    })
  }
  function lock(target,version = 1) {
    transaction(db, () => {
      const { destinationId,spaceId,parentNodeToken,projectionPolicy } = target
      ensure(!db.prepare(`SELECT 1 FROM external_operations WHERE space_id=? AND parent_node_token=?
        AND (tenant_id<>? OR projection_policy<>?)`).get(spaceId,parentNodeToken,tenant,projectionPolicy),'Directory scope conflict')
      const row = operation()
      const time = now()
      if (!row) db.prepare(`INSERT INTO external_operations(tenant_id,video_id,operation_id,destination_id,space_id,
        parent_node_token,projection_policy,plan_hash,status,updated_at) VALUES(?,?,?,?,?,?,?,?,'INTENT_CREATED',?)`)
        .run(...keys,randomUUID(),destinationId,spaceId,parentNodeToken,projectionPolicy,hash,time)
      else ensure(row.destination_id === destinationId && row.space_id === spaceId && row.parent_node_token === parentNodeToken
        && row.projection_policy === projectionPolicy,'Directory scope changed')
      const acquired = db.prepare(`UPDATE external_operations SET lease_generation=lease_generation+1,
        lease_owner=?,lease_expires_at=? WHERE ${scope} AND (lease_owner IS NULL OR lease_expires_at<=?)
        RETURNING operation_id,lease_generation`).get(owner,time+ttl,...keys,time)
      ensure(acquired,'Sync already running')
      generation = acquired.lease_generation
      operationId = acquired.operation_id
      if (!row) record('state','INTENT_CREATED')
      if (row?.status === 'CREATE_DISPATCHED') transition('CREATE_UNKNOWN')
      const prior = binding()
      if (prior) {
        ensure(prior.last_attempted_video_version <= version,'Version rollback')
        write(() => db.prepare('UPDATE dossier_bindings_v2 SET last_attempted_video_version=? WHERE '+scope).run(version,...keys))
      }
    })
  }
  function bind(node,target,version) {
    write(() => {
      assertWritable(db,video,node.node_token,node.obj_token)
      const op = operation()
      ensure(['REMOTE_CONFIRMED','MANUAL_REVIEW'].includes(op.status) && validId(node.node_token) && validId(node.obj_token)
        && op.node_token === node.node_token && op.document_id === node.obj_token,'Unexpected remote identity')
      const id = randomUUID()
      db.prepare(`INSERT INTO dossier_bindings_v2(tenant_id,video_id,binding_id,dossier_kind,projection_policy,
        destination_id,space_id,parent_node_token,node_token,document_id,display_title,layout_version,acl_policy_version,
        last_attempted_video_version,status,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,'partial',?)`)
        .run(...keys,id,kind,target.projectionPolicy,target.destinationId,target.spaceId,target.parentNodeToken,
          node.node_token,node.obj_token,reserve(),LAYOUT,target.aclPolicyVersion,version,now())
      ensure(db.prepare('UPDATE external_operations SET binding_id=?,plan_hash=? WHERE '+fence)
        .run(id,hash,...keys,generation,owner,now()).changes)
      transition('BOUND')
    })
  }
  function observe(revision) {
    write(() => ensure(db.prepare(`UPDATE dossier_bindings_v2 SET last_observed_revision=?
      WHERE ${scope} AND last_observed_revision<=?`).run(revision,...keys,revision).changes,'Revision rollback'))
  }
  function finish(status,data,revision,version) {
    write(() => {
      const complete = status === 'synced'
      if (binding()) {
        if (revision) observe(revision)
        if (complete) {
          ensure(!data.commentsUnknown && data.conflicts.length === 0 && version && revision)
          db.prepare(`UPDATE dossier_bindings_v2 SET last_complete_revision=?,last_complete_video_version=?,
            last_complete_plan_hash=? WHERE ${scope}`).run(revision,version,hash,...keys)
        }
        db.prepare('UPDATE dossier_bindings_v2 SET status=?,updated_at=? WHERE '+scope).run(status,now(),...keys)
        transition(complete ? 'VERIFIED' : 'FAILED')
      }
      record('sync',status,data)
      ensure(db.prepare('UPDATE external_operations SET lease_owner=NULL,lease_expires_at=NULL WHERE '+fence)
        .run(...keys,generation,owner,now()).changes)
    })
  }
  function blocks() {
    const rows = db.prepare(`SELECT * FROM dossier_blocks_v2 WHERE tenant_id=? AND binding_id=? ORDER BY ordinal`)
      .all(tenant,binding().binding_id)
    const groups = new Map()
    for (const r of rows) {
      const item = { local: r.logical_item_id,id: r.block_id,parent: r.parent_block_id,type: r.block_type,
        fingerprint: r.remote_fingerprint,source: r.last_applied_hash,completed: r.action_completed_text }
      ensure(digest([item.local,item.id,item.parent,item.type]) === r.structure_hash,'Block identity changed')
      if (!groups.has(r.anchor_id)) groups.set(r.anchor_id,[])
      groups.get(r.anchor_id).push(item)
    }
    return [...groups].map(([anchor_id,items]) => ({ anchor_id,items,protected: anchor_id === 'protected.boss_note' }))
  }
  function save(anchor,items,initial = false) {
    write(() => {
      ensure(initial || !anchor.protected)
      const id = binding().binding_id
      const insert = db.prepare('INSERT INTO dossier_blocks_v2 VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
      const patch = db.prepare(`UPDATE dossier_blocks_v2 SET remote_fingerprint=?,last_applied_hash=?,
        action_completed_text=coalesce(action_completed_text,?) WHERE tenant_id=? AND binding_id=? AND anchor_id=?
        AND logical_item_id=? AND block_id=? AND protected=0`)
      for (const [i,s] of items.entries()) {
        if (initial) insert.run(tenant,id,anchor.anchorId,s.local,s.id,s.parent,s.type,digest([s.local,s.id,s.parent,s.type]),
          s.fingerprint,s.source,Number(!anchor.protected),Number(anchor.protected),s.completed ?? null,i)
        else ensure(patch.run(s.fingerprint,s.source,s.completed ?? null,tenant,id,anchor.anchorId,s.local,s.id).changes)
      }
    })
  }
  function actions(active,done) {
    write(() => {
      const id = binding().binding_id
      db.prepare(`UPDATE dossier_blocks_v2 SET managed=(logical_item_id IN (SELECT value FROM json_each(?)))
        WHERE tenant_id=? AND binding_id=? AND block_type=17`).run(JSON.stringify(active),tenant,id)
      for (const [key,text] of done) db.prepare(`UPDATE dossier_blocks_v2 SET action_completed_text=coalesce(action_completed_text,?)
        WHERE tenant_id=? AND binding_id=? AND block_id=? AND block_type=17`).run(text,tenant,id,key)
    })
  }
  return { operation,binding,renew,lock,reserve,transition,get,record,bind,observe,finish,blocks,save,actions }
}
