import { confirmUnknownDossier } from '../server/feishu/dossier-sync.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { writeFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { isolation, dossierContext, png, mockClient, rasterizer } from './support/feishu.mjs'
import { renderDossierFunnelSvg } from '../server/feishu/funnel-chart.mjs'
import { buildDossierV2Plan } from '../server/feishu/dossier-renderer.mjs'
import { rasterizeSvgToPng, DossierRenderError } from '../server/feishu/rasterizer.mjs'
import { createFeishuOpenApiClient, createLarkCliFeishuClient } from '../server/feishu/feishu-client.mjs'
import { textContent } from '../server/feishu/block-builder.mjs'
import { verifyLive } from '../scripts/verify-feishu-v2-live.mjs'
import { protectedPages, ProtectedResourceError } from '../server/feishu/kb-targets.mjs'

test('测试片号或正文含受保护编号时，在建飞书空页之前拦截', async t => {
  const {db,client,sync,dossier}=dossierContext(t)
  const protectedId=protectedPages[0][0]
  const videoId='TEST-'+protectedId
  db.prepare("INSERT INTO videos VALUES(?,?,'project','line','account',1,0)").run(dossier.tenantId,videoId)
  for (const revision of [{...dossier,videoId},{...dossier,manuscript:'引用 '+protectedId}]) {
    await assert.rejects(sync({dossier:revision}),ProtectedResourceError)
    assert.equal(client.nodes.length,0)
    assert.equal(client.writes.length,0)
    assert.equal(db.prepare('SELECT count(*) n FROM external_operations').get().n,0)
  }
})

test('20 锚点、8 张满宽表、双四宫格、5 图、6 章与稳定内容哈希', t => {
  const { dossier } = dossierContext(t)
  const plan = buildDossierV2Plan(dossier,{ visibilityTier: 'full' })
  const type = n => plan.descendants.filter(b => b.block_type === n)
  assert.deepEqual([plan.anchors.length,type(31).length,type(24).length,type(27).length,type(3).length],[20,8,2,5,6])
  assert.ok(type(31).every(b => b.table.property.column_width.reduce((a,b) => a+b) === 800))
  assert.ok(type(24).every(b => b.grid.column_size === 4))
  assert.ok(type(19).length && type(17).length)
  assert.equal(plan.anchors.at(-1).protected,true)
  assert.equal(plan.hash,buildDossierV2Plan(dossier,{ visibilityTier: 'full' }).hash)
  assert.match(plan.chartSvg,/width="1600" height="920"/)
  assert.match(plan.chartSvg,/¥7890\.12/)
  assert.doesNotMatch(JSON.stringify(plan),/test-private/)
  const bossPlan = buildDossierV2Plan({ ...dossier, verdict: '前3秒痛点明确，单客资成本可控' }, { visibilityTier: 'full' })
  assert.match(bossPlan.chartSvg, /单客资成本可控/)
  const cleanSanitized = buildDossierV2Plan({ ...dossier, verdict: '前3秒抛痛点，第15秒演示步骤' }, { visibilityTier: 'sanitized' })
  assert.match(cleanSanitized.chartSvg, /前3秒抛痛点，第15秒演示步骤/)
  for (const [mode,visibilityTier] of [['organic','full'],['paid','sanitized']]) {
    const safe = buildDossierV2Plan({ ...dossier,mode,verdict: '消耗7890.12', transcript: '提取码 xyz9', passcode: 'xyz9',
      manuscript: '单价 456元', costPerAddedFen: 87668 },{ visibilityTier })
    assert.equal(safe.anchors.length,20)
    assert.doesNotMatch(JSON.stringify(safe),/消耗|预算|成本|空耗|单价|提取码|xyz9|7890\.12|¥|test-private|targeting|spend|cpm|costPer/i)
  }
})

test('渲染器按顺序回退、校验 PNG、拒绝空输出或危险 SVG', async t => {
  const svg = renderDossierFunnelSvg(dossierContext(t).dossier)
  const calls = []
  const execFileImpl = async (file,args) => {
    calls.push(file)
    if (file === 'resvg') {
      const bytes = Buffer.from(png)
      bytes.writeUInt32BE(1600,16)
      bytes.writeUInt32BE(920,20)
      writeFileSync(args.at(-1),bytes)
    }
  }
  const data = await rasterizeSvgToPng(svg,{ execFileImpl, tempRoot: process.cwd() })
  assert.equal(data.readUInt32BE(16),1600)
  assert.deepEqual(calls,['rsvg-convert','resvg'])
  for (const input of [svg,'<svg><script/></svg>'])
    await assert.rejects(rasterizeSvgToPng(input,{ tempRoot: process.cwd(), execFileImpl: async () => {} }),DossierRenderError)
})

test('首次建档与多次无差异重放，块 ID 逐一回读且老板区只建一次', async t => {
  const { db,sync,client } = dossierContext(t)
  const first = await sync()
  assert.equal(first.status,'synced')
  const writes = client.writes.length
  assert.equal(client.writes.filter(w => w.type === 'upload').length,5)
  assert.equal(db.prepare('SELECT count(DISTINCT anchor_id) n FROM dossier_blocks_v2').get().n,20)
  assert.equal(db.prepare('SELECT anchor_id FROM dossier_blocks_v2 WHERE protected=1').get().anchor_id,'protected.boss_note')
  assert.deepEqual(await sync(),first)
  assert.equal(client.writes.length,writes)
  assert.equal(client.nodes.length,1)
})

test('增量更新保留手工批注、评论所在整张表及勾选，只替换发生变化的图片', async t => {
  const { sync,client,dossier,rows } = dossierContext(t)
  await sync()
  const table = rows('sec1.funnel')
  await client.addComment('test-doc',table.find(row => row.type === 2).id)
  const done = rows('sec4.actions').find(s => s.type === 17).id
  client.blocks.get(done).todo.style.done = true
  const manual = { block_id: 'test-manual', block_type: 2, text: { elements: [{ text_run: { content: '人工补充' } }] } }
  client.blocks.set(manual.block_id,manual)
  client.root.children.push(manual.block_id)
  const boss = rows('protected.boss_note').at(-1).id
  client.blocks.get(boss).text.elements[0].text_run.content = '老板批注'
  const before = client.writes.length
  dossier.metrics.addPeople = 42
  dossier.actions[0].action = '补充近景'
  dossier.frames[2] = Buffer.concat([png,Buffer.from('test')])
  const second = await sync()
  assert.deepEqual(second.conflicts,[{ anchorId: 'sec1.funnel',reason: 'human_comment_preserved' },
    { anchorId: 'sec4.actions',reason: 'completed_todo_preserved' }])
  assert.equal(client.blocks.get(done).todo.style.done,true)
  assert.match(textContent(client.blocks.get(done)),/剪短开场/)
  assert.doesNotMatch(textContent(client.blocks.get(done)),/补充近景/)
  assert.equal(textContent(client.blocks.get(boss)),'老板批注')
  assert.equal(client.blocks.get(manual.block_id),manual)
  const changes = client.writes.slice(before)
  assert.equal(changes.filter(w => w.type === 'replace').length,2)
  assert.ok(changes.every(w => w.ids.every(id => id !== boss && !table.some(r => r.id === id))))
  assert.deepEqual(await sync(),second)
  assert.equal(client.writes.length,before + changes.length)
})

test('评论服务异常、未知位置、人工修改时不重写受管内容', async t => {
  const { sync,client,dossier,rows } = dossierContext(t)
  await sync()
  const n = client.writes.length
  dossier.verdict = '更新'
  for (const comments of [async () => { throw new Error() },async () => [{ quote: '结论' }]]) {
    client.comments = comments
    const result = await sync()
    assert.equal(result.commentsUnknown,true)
    assert.equal(result.conflicts[0].reason,'comments_unknown')
    assert.equal(client.writes.length,n)
  }
  client.comments = async () => []
  client.blocks.get(rows('top.verdict')[1].id).text.elements[0].text_run.content = '人工编辑'
  assert.equal((await sync()).conflicts[0].reason,'human_edit_preserved')
  assert.equal(textContent(client.blocks.get(rows('top.verdict')[1].id)),'人工编辑')
  assert.deepEqual(client.writes.slice(n).map(w => w.type),['upload','replace'])
  assert.ok(client.writes.slice(n).every(w => w.ids[0] === rows('sec1.chart').find(r => r.type === 27).id))
})

test('未授权、跨租户、目录或层级切换、ACL 异常、修订倒退与缺失块均停止', async t => {
  const { sync,client,target,db } = dossierContext(t)
  for (const opts of [{ assertAuthorized: () => false }, { actor: { tenantId: 'test-b' } },
    { target: { ...target,spaceId: '../' } },{ visibilityTier: 'sanitized' }]) await assert.rejects(sync(opts))
  client.canEdit = async () => false
  await assert.rejects(sync())
  assert.equal(client.writes.length,0)
  client.canEdit = async () => true
  await sync()
  const n = client.writes.length
  await assert.rejects(sync({ target: { ...target,parentNodeToken: 'other' } }))
  client.nodes[0].obj_token = 'other'
  await assert.rejects(sync())
  client.nodes[0].obj_token = 'test-doc'
  db.exec('UPDATE dossier_bindings_v2 SET last_observed_revision=1000')
  await assert.rejects(sync())
  db.exec('UPDATE dossier_bindings_v2 SET last_observed_revision=1')
  client.blocks.delete(client.root.children[0])
  await assert.rejects(sync())
  assert.equal(client.writes.length,n)
})

test('渲染、上传或替换失败必须留失败回执，恢复不重复建页或插块', async t => {
  for (const type of ['render','upload','replace','insert','create']) {
    const { sync,client,db } = dossierContext(t)
    client.failed.add(type)
    await assert.rejects(sync(type === 'render' ? { rasterizer: () => Buffer.from('invalid') } : {}))
    assert.equal(db.prepare("SELECT status FROM external_operation_attempts WHERE step='sync' ORDER BY attempt_id DESC").get().status,
      type === 'create' ? 'failed' : 'partial')
    client.failed.clear()
    assert.equal((await sync()).status,'synced')
    assert.equal(client.nodes.length,1)
    assert.equal(client.writes.filter(w => w.type === 'upload').length,5)
  }
})

test('未知结果先核对，丢失建页、插入、改文和换图响应时没有重复写', async t => {
  const ctx = dossierContext(t)
  const { sync,client,dossier,db } = ctx
  for (const type of ['create','insert','replace','edit']) client.unknown.add(type)
  await assert.rejects(sync())
  await assert.rejects(sync())
  const review = { operationId: db.prepare('SELECT operation_id FROM external_operations').get().operation_id,
    nodeToken: 'test-node',documentId: 'test-doc',verify: () => false }
  await assert.rejects(confirmUnknownDossier(ctx,review))
  await confirmUnknownDossier(ctx,{ ...review,verify: () => true })
  dossier.verdict = '新结论'
  await sync()
  assert.equal(client.unknown.size,0)
  assert.equal(client.nodes.length,1)
  assert.equal(client.writes.filter(w => w.type === 'edit').length,1)
  assert.equal(client.writes.filter(w => w.type === 'replace').length,6)
})

test('未确认的节点或上传不盲重发，写入前再次检查授权', async t => {
  const first = dossierContext(t)
  let attempts = 0
  first.client.create = async () => { attempts++; throw new Error('timeout') }
  await assert.rejects(first.sync())
  await assert.rejects(first.sync())
  assert.equal(attempts,1)
  const second = dossierContext(t)
  second.client.unknown.add('upload')
  await assert.rejects(second.sync())
  await assert.rejects(second.sync())
  assert.equal(second.client.writes.filter(w => w.type === 'upload').length,1)
  const third = dossierContext(t)
  await assert.rejects(third.sync({ assertAuthorized: () => !third.client.nodes.length }))
  assert.equal(third.client.writes.length,1)
})

test('独立脚本无确认或缺目标不调用客户端，模拟四轮验收', async () => {
  const client = mockClient()
  const args = ['--confirm-live-feishu','--space-id',isolation.spaceId,'--parent-node-token','test-parent']
  for (const invalid of [[],args.slice(1),args.slice(0,3),args.concat('--other')])
    await assert.rejects(verifyLive(invalid,{ client,rasterizer,isolation }))
  assert.equal(client.writes.length,0)
  await assert.rejects(verifyLive(args,{ client,rasterizer,isolation: null }))
  assert.equal(await verifyLive(args,{ client,rasterizer,isolation }),'https://example.invalid/test')
})

test('OpenAPI 传输层逐页回读、修订锁和媒体 multipart，连接拒绝与未知结果分开', async () => {
  const calls = []
  const response = data => Response.json({ code: 0, data })
  let fault
  const client = createFeishuOpenApiClient({ appId: 'test-app', appSecret: 'test-secret', origin: 'https://example.invalid',
    async fetchImpl(raw,options) {
      const url = new URL(raw)
      assert.equal(url.hostname,'example.invalid')
      calls.push({ url,...options })
      if (url.pathname.endsWith('/internal')) return Response.json({ code: 0, tenant_access_token: 'test-only', expire: 3600 })
      assert.equal(options.headers.authorization,'Bearer test-only')
      if (fault === 'gateway') return new Response('',{ status: 502 })
      if (fault) throw Object.assign(new Error('test-secret'),{ code: fault })
      if (url.pathname.endsWith('/blocks')) return response({ has_more: false,items: [
        { block_id: 'test-doc',block_type: 1,children: ['test-image'] },{ block_id: 'test-image',block_type: 27,image: {} }] })
      if (url.pathname.endsWith('/test-doc')) return response({ document: { document_id: 'test-doc',revision_id: 6 } })
      if (url.pathname.endsWith('/comments')) {
        assert.equal(url.searchParams.get('need_relation'),'true')
        assert.equal(url.searchParams.get('file_type'),'docx')
        return response(url.searchParams.get('page_token') ? { has_more: false, items: [{ block_id: 'b' }] }
          : { has_more: true, items: [{ block_id: 'a' }], page_token: 'next' })
      }
      if (url.pathname.endsWith('/upload_all')) {
        assert.equal(options.body.get('parent_type'),'docx_image')
        assert.equal(options.body.get('parent_node'),'test-image')
        assert.equal(options.body.get('file').size,png.length)
        return response({ file_token: 'test-image-file' })
      }
      return response({})
    } })
  assert.equal((await client.comments('test-doc')).length,2)
  await client.appendRich('test-doc',4,'test-key',{ childrenId: ['a'], descendants: [], index: 0 })
  assert.ok(calls.at(-1).url.pathname.endsWith('/blocks/test-doc/descendant'))
  assert.equal(calls.at(-1).url.searchParams.get('document_revision_id'),'4')
  await client.batchUpdate('test-doc',5,'test-key',[])
  assert.ok(calls.at(-1).url.pathname.endsWith('/blocks/batch_update'))
  await client.readDoc('test-doc')
  const fileToken = await client.uploadImage('test-image',png,'test-doc')
  await client.replaceImage('test-doc','test-image',6,'test-key',{ fileToken, width: 800, height: 460 })
  assert.equal(JSON.parse(calls.at(-1).body).replace_image.token,fileToken)
  assert.equal(calls.at(-1).method,'PATCH')
  assert.equal(calls.filter(call => call.url.pathname.endsWith('/internal')).length,1)
  for (const code of ['gateway','ETIMEDOUT','ECONNRESET','ECONNREFUSED']) {
    fault = code
    await assert.rejects(client.create(isolation.spaceId,'test-parent','test'),error => {
      assert.doesNotMatch(error.message,/test-secret/)
      return error.definitelyNotSent === (code === 'ECONNREFUSED')
    })
  }
})

test('CLI 传输层只传受控参数，正文和媒体经独立相对文件传递', async () => {
  const client = createLarkCliFeishuClient({ cliPath: 'lark-cli.cmd', identity: 'user', tempRoot: process.cwd(),
    async execFileImpl(file,args,{ cwd }) {
      const command = args.join(' ')
      if (command.includes('api GET')) {
        const data = command.includes('/blocks') ? { has_more: false,items: [
          { block_id: 'test-doc',block_type: 1,children: ['test-block'] },{ block_id: 'test-block',block_type: 27,image: {} }] }
          : { document: { document_id: 'test-doc',revision_id: 1 } }
        return { stdout: JSON.stringify({ code: 0,data }) }
      }
      assert.match(command,/api POST \/open-apis\//)
      assert.doesNotMatch(command,/unsafe|test-block/)
      const data = JSON.parse(readFileSync(join(cwd,'data.json'),'utf8'))
      if (command.includes('upload_all')) {
        assert.ok(readFileSync(join(cwd,'dossier.png')).equals(png))
        assert.equal(data.parent_node,'test-block')
        return { stdout: JSON.stringify({ ok: true, data: { file_token: 'test-file' } }) }
      }
      assert.equal(data.anchor.block_id,'test-block')
      assert.equal(data.reply_elements[0].text,'unsafe & %PATH%')
      return { stdout: JSON.stringify({ code: 0, data: { comment_id: 'test' } }) }
    } })
  await client.readDoc('test-doc')
  assert.equal(await client.uploadImage('test-block',png,'test-doc'),'test-file')
  await client.addComment('test-doc','test-block','unsafe & %PATH%')
  await assert.rejects(client.node('../bad'),{ definitelyNotSent: true })
})

test('同租户同片同层并发互斥，失败可从批次回执恢复', async t => {
  const { sync,client } = dossierContext(t)
  const result = await Promise.allSettled([sync(),sync()])
  assert.deepEqual(result.map(r => r.status).sort(),['fulfilled','rejected'])
  assert.equal(client.nodes.length,1)
  const second = dossierContext(t)
  const append = second.client.appendRich
  let count = 0
  second.client.appendRich = async (...args) => {
    await append(...args)
    if (++count === 1) {
      const read = second.client.readDoc
      second.client.readDoc = async (...args) => {
        second.client.readDoc = read
        throw new Error('offline')
      }
      throw new Error('timeout')
    }
  }
  await assert.rejects(second.sync())
  assert.equal((await second.sync()).status,'synced')
  assert.equal(second.client.writes.filter(w => w.type === 'insert').length,client.writes.filter(w => w.type === 'insert').length)
})

test('远端改文或换图已生效且首次回读断线，二次同步确认原操作', async t => {
  for (const method of ['batchUpdate','replaceImage']) {
    const { sync,client,dossier } = dossierContext(t)
    await sync()
    const original = client[method]
    let writes = 0
    client[method] = async (...args) => {
      writes++
      await original(...args)
      const read = client.readDoc
      client.readDoc = async () => {
        client.readDoc = read
        throw new Error('offline')
      }
      throw new Error('timeout')
    }
    if (method === 'batchUpdate') dossier.transcript = '听写内容'
    else dossier.frames[0] = Buffer.concat([png,Buffer.from('updated')])
    await assert.rejects(sync())
    assert.equal((await sync()).status,'synced')
    assert.equal(writes,1)
  }
})

test('不同可见档位不能继承同一目录的阅读范围', async t => {
  const { sync, target, client } = dossierContext(t)
  await sync()
  await assert.rejects(sync({ visibilityTier: 'sanitized',target: { ...target, visibilityTier: 'sanitized' } }),/scope/)
  assert.equal(client.nodes.length,1)
})

test('增量渲染期间新增的图片评论保留原块', async t => {
  const { sync,client,dossier,rows } = dossierContext(t)
  const first = await sync()
  const chart = rows('sec1.chart').find(r => r.type === 27).id
  const old = client.blocks.get(chart).image.token
  dossier.metrics.addPeople++
  const result = await sync({ rasterizer: async () => {
    await client.addComment(first.documentId,chart)
    return png
  } })
  assert.equal(client.blocks.get(chart).image.token,old)
  assert.deepEqual(result.conflicts,[{ anchorId: 'sec1.chart',reason: 'human_comment_preserved' }])
  assert.equal(result.status,'partial')
})
