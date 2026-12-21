import test from 'node:test'
import assert from 'node:assert/strict'
import { createFeishuOpenApiClient,createWriteScheduler } from '../server/feishu/feishu-client.mjs'
import { protectedPages,ProtectedResourceError,SPACE_ID,spaceId,tables,directories,validateIsolation } from '../server/feishu/kb-targets.mjs'
import { displayTitle } from '../server/feishu/projection.mjs'
import { dossierContext,png,isolation,mockClient } from './support/feishu.mjs'
import { syncDossierToFeishu } from '../server/feishu/dossier-sync.mjs'

const clientFor = (fetchImpl,db) => createFeishuOpenApiClient({ appId: 'test-app',appSecret: 'test-secret',db,fetchImpl,
  origin: 'https://example.invalid',scheduler: createWriteScheduler({ interval: 0,appInterval: 0 }) })

test('空间精度、隔离登记、生产目录与历史归档根拒写', () => {
  assert.equal(spaceId(SPACE_ID),'7718387669654310088')
  for (const bad of [7718387669654310088,'12a','',{},null]) assert.throws(() => spaceId(bad))
  for (const parentNodeToken of [isolation.archiveNodeToken,...Object.values(directories).map(x => x.parentNodeToken),
    ...Object.values(tables).map(x => x.baseToken)])
    assert.throws(() => validateIsolation({ ...isolation,parentNodeToken }),ProtectedResourceError)
})

test('受保护片号、节点、文档、图片归属和数据库扩展在发送前拒绝', async t => {
  const { db } = dossierContext(t)
  let calls = 0
  const client = clientFor(() => { calls++; throw new Error() },db)
  db.exec("INSERT INTO protected_feishu_resources VALUES('docx','test-frozen','test')")
  for (const [code,node,doc] of [...protectedPages,['test-frozen','test-frozen','test-frozen']]) {
    for (const call of [() => client.create(isolation.spaceId,node,'test'),() => client.rename(isolation.spaceId,node,'test'),
      () => client.batchUpdate(doc,1,'test',[]),() => client.appendRich(doc,1,'test',{ childrenId: [],descendants: [],index: 0 }),
      () => client.uploadImage('test-image',png,doc),() => client.replaceImage(doc,'test-image',1,'test',{}),
      () => client.addComment(doc,'test-block','test'),() => client.createRecord(tables['03'],{ '视频唯一编号': code },'test'),
      () => client.updateRecord(tables['06'],'test',{ '视频唯一编号': code })])
      await assert.rejects(async () => call(),ProtectedResourceError)
  }
  await assert.rejects(client.uploadImage('test-image',png,'test-unverified'),ProtectedResourceError)
  assert.equal(calls,0)
})

test('错误分类与传输脱敏', async () => {
  for (const [http,code,kind] of [[200,123,'business'],[400,99991400,'rate_limit'],[429,1,'rate_limit'],
    [200,1254291,'write_conflict'],[502,1,'server'],[403,1,'access_denied'],[0,0,'network_unknown']]) {
    const client = clientFor(url => {
      if (url.endsWith('/internal')) return Response.json({ code: 0,tenant_access_token: 'test' })
      if (!http) throw new Error('test-secret')
      return Response.json({ code,msg: 'test-secret' },{ status: http })
    })
    await assert.rejects(client.node('test'),error => error.kind === kind && !error.message.includes('test-secret'))
  }
})

test('同表或同文档互斥，应用和文档分别节流', async () => {
  let time = 0
  const queue = createWriteScheduler({ now: () => time,sleep: async ms => { time += ms } })
  const starts = []
  let busy = false
  await Promise.all([1,2,3].map(() => queue('doc:test',async () => {
    assert.equal(busy,false)
    busy = true
    starts.push(time)
    await Promise.resolve()
    busy = false
  })))
  assert.ok(starts[1]-starts[0] >= 334 && starts[2]-starts[1] >= 334)
  await queue('table:test',async () => starts.push(time))
  assert.ok(starts[3]>starts[2])
})

test('同日主题并发预留、字素截断与人工改名保留', async t => {
  const ctx = dossierContext(t)
  const { dossier,db,client } = ctx
  assert.equal(displayTitle({ ...dossier,approvedTopic: 'a\u0301\u200b\n' }),'12-21｜á')
  const topic = '题'.repeat(47) + '👨‍👩‍👧‍👦尾'
  assert.ok(displayTitle({ ...dossier,approvedTopic: topic }).endsWith('👨‍👩‍👧‍👦'))
  for (const approvedTopic of ['full','sanitized','1234567890123','提取码 xyz9'])
    assert.throws(() => displayTitle({ ...dossier,approvedTopic }))
  const other = mockClient()
  other.create = async (space,parent,title) => {
    other.nodes.push({ title })
    throw new Error('timeout')
  }
  db.exec("INSERT INTO videos VALUES('test-a','TEST-DEMO-002','p','line','account',1,0)")
  const second = () => syncDossierToFeishu({ ...ctx,client: other,dossier: { ...dossier,videoId: 'TEST-DEMO-002' } })
  await Promise.all([ctx.sync(),assert.rejects(second())])
  assert.equal(client.nodes[0].title,'12-21｜测试主题')
  assert.equal(other.nodes[0].title,'12-21｜测试主题（TEST-DEMO-002）')
  client.nodes[0].title = '人工标题'
  await ctx.sync()
  assert.equal(client.nodes[0].title,'人工标题')
  await assert.rejects(second())
  assert.equal(other.nodes.length,1)
})

test('从标杆回读到的图片块不能借别的文档传图或替换，嵌入片号的写入在本地拒绝',async () => {
  const [code,,doc] = protectedPages[0]
  let writes = 0
  const client = clientFor((url,opts) => {
    if (url.endsWith('/internal')) return Response.json({ code: 0,tenant_access_token: 'test' })
    if (opts.method !== 'GET') writes++
    const data = url.includes('/blocks') ? { has_more: false,items: [
      { block_id: doc,block_type: 1,children: ['test-photo'] },{ block_id: 'test-photo',block_type: 27,image: {} }] }
      : { document: { document_id: doc,revision_id: 1 } }
    return Response.json({ code: 0,data })
  })
  await client.readDoc(doc)
  await assert.rejects(client.uploadImage('test-photo',png,'test-other'),ProtectedResourceError)
  await assert.rejects(client.replaceImage('test-other','test-photo',1,'test',{ fileToken: 'test' }),ProtectedResourceError)
  await assert.rejects(client.create(isolation.spaceId,'test-parent','测试（'+code+'）'),ProtectedResourceError)
  await assert.rejects(client.batchUpdate('test-other',1,'test',[{ block_id: 'test-block',update_text_elements: {
    elements: [{ text_run: { content: '测试 '+code } }] } }]),ProtectedResourceError)
  assert.equal(writes,0)
})

test('显式隔离验收拒绝归档根及登记对象被调换，零写入',async () => {
  const { verifyLive } = await import('../scripts/verify-feishu-v2-live.mjs')
  const client = mockClient()
  const args = ['--confirm-live-feishu','--space-id',isolation.spaceId,'--parent-node-token',isolation.parentNodeToken]
  await assert.rejects(verifyLive([...args.slice(0,4),isolation.archiveNodeToken],{ client,isolation }))
  await assert.rejects(verifyLive(args,{ client,isolation: { ...isolation,parentObjectToken: 'test-wrong' } }))
  assert.equal(client.writes.length,0)
})
