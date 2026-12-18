import { randomUUID } from 'node:crypto'
import { transaction } from '../db/connection.mjs'
import { ensure } from './document-state.mjs'
import { digest } from './block-builder.mjs'

const where = 'tenant_id=? AND video_id=? AND visibility_tier=?'
export function createLedger(db, scope, hash) {
  const lease = randomUUID()
  const get = operation => {
    const row = db.prepare('SELECT * FROM external_receipts WHERE ' + where + ' AND operation_id=?').get(...scope, operation)
    if (row) return { status: row.status, hash: row.payload_sha256, data: JSON.parse(row.result_json), time: row.updated_at }
  }
  function record(operation, status, data = {}) {
    db.prepare(`INSERT INTO external_receipts VALUES (?,?,?,?,?,?,?,?)
      ON CONFLICT(tenant_id,video_id,visibility_tier,operation_id) DO UPDATE SET
      status=excluded.status,payload_sha256=excluded.payload_sha256,result_json=excluded.result_json,updated_at=excluded.updated_at`)
      .run(...scope,operation,status,hash,JSON.stringify(data),Date.now())
  }
  const binding = () => db.prepare('SELECT * FROM dossier_bindings WHERE ' + where).get(...scope)
  function renew() {
    ensure(db.prepare(`UPDATE external_receipts SET updated_at=? WHERE ${where} AND operation_id='lease'
      AND status='running' AND json_extract(result_json,'$.lease')=?`).run(Date.now(),...scope,lease).changes,
    'Sync lease expired')
  }
  return {
    get, record, binding, renew,
    lock(target) {
      transaction(db, () => {
        const parent = digest([target.spaceId,target.parentNodeToken])
        ensure(!db.prepare(`SELECT 1 FROM external_receipts WHERE operation_id='directory'
          AND json_extract(result_json,'$.parent')=? AND (tenant_id<>? OR visibility_tier<>?)`)
          .get(parent,scope[0],scope[2]), 'Directory scope conflict')
        const directory = get('directory')
        ensure(!directory || directory.data.parent === parent, 'Directory scope changed')
        const row = get('lease')
        ensure(!row || row.status !== 'running' || Date.now() - row.time > 180000, 'Sync already running')
        if (!directory) record('directory','reserved',{ parent })
        record('lease','running',{ lease })
      })
    },
    finish(status, data, revision, version) {
      transaction(db, () => {
        renew()
        db.prepare(`UPDATE dossier_bindings SET status=?,revision=coalesce(?,revision),
          video_version=coalesce(?,video_version),plan_hash=coalesce(?,plan_hash) WHERE ${where}`)
          .run(status,revision ?? null,version ?? null,revision ? hash : null,...scope)
        record('sync:' + lease,status,data)
        record('lease','released')
      })
    },
    bind(node, target, version) {
      transaction(db, () => {
        renew()
        db.prepare(`INSERT INTO dossier_bindings(tenant_id,video_id,visibility_tier,space_id,parent_node_token,
          node_token,document_id,status,plan_hash,video_version) VALUES(?,?,?,?,?, ?,?,'partial',?,?)`)
          .run(...scope,target.spaceId,target.parentNodeToken,node.node_token,node.obj_token,hash,version)
        record('node','bound',{ node: node.node_token, document: node.obj_token })
      })
    },
    blocks: () => db.prepare('SELECT * FROM dossier_blocks WHERE ' + where).all(...scope),
    save(anchor, structure, revision, initial = false) {
      const block = structure.find(r => !structure.some(p => p.id === r.parent))
      ensure(block && (initial || !anchor.protected))
      const complete = structure.every((s,i) => s.source && s.source === (s.type === 27
        ? anchor.images.find(image => image.id === s.local)?.hash : digest(anchor.blocks[i])))
      const args = [block.id,revision,complete ? anchor.contentHash : digest(structure),JSON.stringify(structure)]
      if (initial) db.prepare(`INSERT INTO dossier_blocks(tenant_id,video_id,visibility_tier,anchor_id,protected,
        block_id,revision,content_hash,structure_json) VALUES(?,?,?,?,?,?,?,?,?)`)
        .run(...scope,anchor.anchorId,Number(anchor.protected),...args)
      else ensure(db.prepare(`UPDATE dossier_blocks SET block_id=?,revision=?,content_hash=?,structure_json=?
        WHERE ${where} AND anchor_id=? AND protected=0`).run(...args,...scope,anchor.anchorId).changes)
    },
  }
}
