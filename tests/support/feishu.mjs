import { validateIsolation } from '../../server/feishu/kb-targets.mjs'
export const isolation = { spaceId: '1000000000000000001',parentNodeToken: 'test-parent',
  parentObjectToken: 'test-parent-doc',archiveNodeToken: 'test-archive' }
import assert from 'node:assert/strict'
import { FeishuClientError } from '../../server/feishu/feishu-client.mjs'
import { textField } from '../../server/feishu/block-builder.mjs'
import { requirePng } from '../../server/feishu/rasterizer.mjs'
import { openDatabase } from '../../server/db/connection.mjs'
import { migrateDatabase } from '../../server/db/migrate.mjs'
import { syncDossierToFeishu } from '../../server/feishu/dossier-sync.mjs'

export const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/w8AAwMCAO+jRZkAAAAASUVORK5CYII=','base64')
export const rasterizer = async () => png
export function mockClient() {
  const space_id = isolation.spaceId, parent_node_token = 'test-parent', doc = 'test-doc'
  const nodes = [], writes = [], comments = []
  const root = { block_id: doc, block_type: 1, children: [] }
  const blocks = new Map([[doc,root]])
  let revision = 1
  const unknown = new Set(), failed = new Set()
  function commit(type, change, ids = []) {
    if (failed.has(type)) throw new FeishuClientError('not sent',true)
    writes.push({ type,ids })
    change()
    revision++
    if (unknown.delete(type)) throw new FeishuClientError('lost response')
  }
  const client = {
    nodes, blocks, writes, unknown, failed, root,
    async canEdit() { return true },
    async node(token) {
      if (token === isolation.archiveNodeToken) return { space_id,node_token: token,title: '99_历史归档' }
      if (token === parent_node_token) return { space_id,node_token: token,obj_token: 'test-parent-doc',obj_type: 'docx',parent_node_token: isolation.archiveNodeToken }
      return structuredClone(nodes.find(n => n.node_token === token))
    },
    async children() { return structuredClone(nodes) },
    async create(space,parent,title) {
      assert.equal(space,space_id)
      assert.equal(parent,parent_node_token)
      const node = { title,space_id,parent_node_token,node_token: 'test-node',obj_token: doc,obj_type: 'docx' }
      commit('create',() => nodes.push(node))
      return structuredClone(node)
    },
    async readRevision() { return revision },
    async readDoc(key) {
      assert.equal(key,doc)
      return { revision,blocks: structuredClone([...blocks.values()]) }
    },
    async appendRich(key,rev,token,{ childrenId,descendants,index }) {
      assert.equal(rev,revision)
      assert.ok(descendants.length <= 100 && token)
      commit('insert',() => {
        const mapped = new Map(descendants.map((b,i) => [b.block_id,'test-block-' + (i+blocks.size)]))
        for (const block of structuredClone(descendants)) {
          block.block_id = mapped.get(block.block_id)
          if (block.children) block.children = block.children.map(child => mapped.get(child))
          blocks.set(block.block_id,block)
        }
        root.children.splice(index,0,...childrenId.map(k => mapped.get(k)))
      })
    },
    async uploadImage(block,bytes) {
      requirePng(bytes)
      assert.ok(blocks.get(block).image)
      if (failed.has('upload')) throw new FeishuClientError('not sent',true)
      writes.push({ type: 'upload', ids: [block] })
      if (unknown.delete('upload')) throw new FeishuClientError('lost response')
      return 'test-file-' + writes.length
    },
    async replaceImage(key,block,rev,token,{ fileToken }) {
      assert.equal(rev,revision)
      commit('replace',() => { blocks.get(block).image.token = fileToken },[block])
    },
    async batchUpdate(key,rev,token,requests) {
      assert.equal(rev,revision)
      commit('edit',() => {
        for (const r of requests) {
          const block = blocks.get(r.block_id)
          if (r.update_callout) block.callout = structuredClone(r.update_callout)
          else if (r.update_text_style) {
            assert.deepEqual(r.update_text_style.fields,[2])
            block.todo.style.done = r.update_text_style.style.done
          } else block[textField(block)].elements = structuredClone(r.update_text_elements.elements)
        }
      },requests.map(r => r.block_id))
    },
    async addComment(key,block) {
      comments.push({ comment_id: 'test-comment', relation: { relation: JSON.stringify({ doc: { positionInfo: { blockID: block } } }) } })
    },
    async comments() { return structuredClone(comments) },
    async documentUrl() { return 'https://example.invalid/test' },
  }
  return client
}

export function dossierContext(t) {
  const db = openDatabase(':memory:')
  t.after(() => db.close())
  migrateDatabase(db)
  const client = mockClient()
  const tenantId = 'test-a', videoId = 'TEST-DEMO-001', visibilityTier = 'full'
  db.prepare("INSERT INTO videos VALUES(?,?,'project','line','account',1,0)").run(tenantId,videoId)
  const target = { tenantId,...validateIsolation(isolation) }
  const dossier = { tenantId,videoId,version: 1,businessDate: '2026-12-21',approvedTopic: '测试主题',mode: 'paid',verdict: '先说结论',frames: [png,png,png,png],
    metrics: { spendFen: 789012, paidPlays: 1000, clickPeople: 90, addPeople: 9, idleSpendFen: 348 },
    sales: { total: 7, valid: 3, won: 1, customer: 'test-private' }, actions: [{ action_id: 'test-original',role: 'editor', action: '剪短开场' }] }
  const ctx = { db,isolation,client,rasterizer,dossier,target,actor: { tenantId,personId: 'P-test',canViewFunds: true },
    assertAuthorized: () => true,visibilityTier }
  return { ...ctx, sync: options => syncDossierToFeishu({ ...ctx,...options }),
    rows: id => db.prepare('SELECT block_id id,block_type type FROM dossier_blocks_v2 WHERE anchor_id=? ORDER BY ordinal').all(id) }
}
