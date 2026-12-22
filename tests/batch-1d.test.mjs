import test from 'node:test'
import assert from 'node:assert/strict'
import { openDatabase } from '../server/db/connection.mjs'
import { initialSchema } from '../server/db/migrations/001_init.mjs'
import { migrateDatabase } from '../server/db/migrate.mjs'
import { dossierContext } from './support/feishu.mjs'
import { buildDossierV2Plan } from '../server/feishu/dossier-renderer.mjs'
import { textContent } from '../server/feishu/block-builder.mjs'
import { insertionBatches } from '../server/feishu/document-state.mjs'
import { createLedger } from '../server/feishu/sync-ledger.mjs'

test('真实 v1 升级保留历史双档、只读审计、逐版本回滚与幂等', t => {
  const db = openDatabase(':memory:')
  t.after(() => db.close())
  db.exec(initialSchema)
  db.exec("INSERT INTO schema_migrations VALUES(1,123); INSERT INTO videos VALUES('a','TEST-DEMO-001','p','l','x',1,0)")
  for (const tier of ['full','sanitized'])
    db.prepare("INSERT INTO dossier_bindings VALUES('a','TEST-DEMO-001',?,'123','parent',?,?,1,'synced','hash',1)").run(tier,tier,tier)
  db.exec("CREATE TRIGGER fail BEFORE INSERT ON schema_migrations BEGIN SELECT RAISE(ABORT,'test failure'); END")
  assert.throws(() => migrateDatabase(db), /test failure/)
  assert.equal(db.prepare("SELECT count(*) n FROM sqlite_schema WHERE name='dossier_bindings_v2'").get().n,0)
  db.exec('DROP TRIGGER fail')
  for (let i=0;i<2;i++) assert.equal(migrateDatabase(db),5)
  assert.equal(db.prepare('SELECT applied_at FROM schema_migrations WHERE version=1').get().applied_at,123)
  assert.equal(db.prepare('SELECT count(*) n FROM dossier_bindings').get().n,2)
  assert.equal(db.prepare('SELECT count(*) n FROM dossier_bindings_v2').get().n,0)
  assert.throws(() => db.exec('DELETE FROM dossier_bindings'),/read.only/i)
  assert.ok(db.prepare('PRAGMA table_list').all().filter(x => !x.name.startsWith('sqlite')).every(x => x.strict))
  db.exec('DROP TABLE kb_rule_snapshots')
  assert.throws(() => migrateDatabase(db))
})

test('自然转投流、行动数 1→12→2，永久标识不串改', async t => {
  const { sync,dossier,rows,client,db } = dossierContext(t)
  dossier.mode = 'organic'
  const first = await sync()
  const original = rows('sec4.actions').find(x => x.type === 17).id
  client.blocks.get(original).todo.style.done = true
  dossier.mode = 'paid'
  const extra = Array.from({ length: 11 },(_,i) => ({ action_id: 'test-' + i,role: 'ops',action: '验证 ' + i }))
  dossier.actions.push(...extra)
  assert.equal((await sync()).status,'synced')
  dossier.actions = [extra[2],dossier.actions[0]]
  assert.equal((await sync()).documentId,first.documentId)
  const n = client.writes.length
  assert.equal((await sync()).status,'synced')
  assert.equal(client.writes.length,n)
  assert.equal(db.prepare('SELECT count(*) n FROM dossier_blocks_v2 WHERE block_type=17 AND managed=1').get().n,2)
  assert.equal(db.prepare('SELECT count(*) n FROM dossier_blocks_v2 WHERE block_type=17').get().n,12)
  assert.match(textContent(client.blocks.get(original)),/剪短开场/)
  assert.equal(client.blocks.get(original).todo.style.done,true)
})

test('已完成行动改义阻断且 partial 不推进完整同步水位', async t => {
  const { sync,dossier,rows,client,db } = dossierContext(t)
  await sync()
  const read = () => db.prepare('SELECT * FROM dossier_bindings_v2').get()
  const id = rows('sec4.actions').find(x => x.type === 17).id
  client.blocks.get(id).todo.style.done = true
  const before = read()
  dossier.version++
  db.exec('UPDATE videos SET version=2')
  dossier.actions[0].action = '另一件事'
  const result = await sync()
  assert.equal(result.status,'partial')
  assert.ok(result.conflicts.some(x => x.reason === 'completed_todo_preserved'))
  assert.match(textContent(client.blocks.get(id)),/剪短开场/)
  const after = read()
  assert.equal(after.last_attempted_video_version,2)
  assert.equal(after.last_observed_revision,result.revision)
  for (const key of ['last_complete_revision','last_complete_video_version','last_complete_plan_hash'])
    assert.equal(after[key],before[key])
  db.exec("UPDATE dossier_bindings_v2 SET layout_version='old'")
  const n = client.writes.length
  assert.equal((await sync()).status,'layout_migration_required')
  assert.equal(client.writes.length,n)
})

test('未知建页结果不按同名认领，重复运行只发一次', async t => {
  const { sync,client,db } = dossierContext(t)
  client.unknown.add('create')
  let scans = 0
  client.children = async () => { scans++; return client.nodes }
  await assert.rejects(sync())
  await assert.rejects(sync())
  assert.equal(scans,0)
  assert.equal(client.writes.length,1)
  assert.equal(db.prepare('SELECT status FROM external_operations').get().status,'CREATE_UNKNOWN')
  assert.equal(db.prepare('SELECT count(*) n FROM dossier_bindings_v2').get().n,0)
})

test('租约到期后旧代 record、绑定和 finish 原子拒绝', t => {
  const { db,target,dossier } = dossierContext(t)
  let now = 100
  const make = () => createLedger(db,[dossier.tenantId,dossier.videoId,'canonical'],'hash',{ now: () => now })
  const a = make(), b = make()
  a.lock(target)
  now += 200000
  b.lock(target)
  b.record('test','current')
  assert.throws(() => a.record('test','old'),/lease/)
  assert.throws(() => a.bind({},target,1),/lease/)
  assert.throws(() => a.finish('failed',{}),/lease/)
  assert.equal(b.get('test').status,'current')
  assert.equal(db.prepare('SELECT lease_generation FROM external_operations').get().lease_generation,2)
})

test('四个独立槽位、紧凑插入、剪辑稿优先、双投影敏感文字拦截', t => {
  const { dossier } = dossierContext(t)
  dossier.verdict = '这条花了五百块'
  dossier.transcript = '人工备用'
  dossier.editorTranscript = '前3秒点题'
  dossier.manuscript = '提取码 xyz9'
  dossier.targeting = '密码 secret'
  dossier.formula = { hook: '138-0000-0000', proof: '微信号 test-x', cta: 'https://example.invalid/x' }
  for (const projectionPolicy of ['company_internal_full_v1','employee_safe_v1']) {
    const plan = buildDossierV2Plan(dossier,{ projectionPolicy })
    assert.equal(plan.layoutVersion,'v2.4-benchmark')
    assert.deepEqual(plan.anchors.slice(1,5).map(x => x.anchorId),[1,2,3,4].map(n => 'top.kpi.slot'+n))
    assert.ok(insertionBatches(plan).every(x => x.descendants.length <= 100))
    const raw = JSON.stringify(plan)
    assert.match(raw,/剪辑上传稿.*前3秒点题/)
    assert.doesNotMatch(raw,/人工备用|xyz9|secret|138-0000|test-x|example.invalid|FFmpeg/)
    if (projectionPolicy === 'employee_safe_v1') assert.doesNotMatch(raw,/五百块|7890|¥|成本|消耗/)
    else assert.match(plan.chartSvg,/¥7890\.12/)
  }
})

test('回读前断线保留明确的节点身份，恢复后只建一次',async t => {
  const { sync,client,db } = dossierContext(t)
  const read = client.node
  client.node = async token => {
    if (token === 'test-node') throw new Error('offline')
    return read(token)
  }
  await assert.rejects(sync())
  assert.equal(db.prepare('SELECT status FROM external_operations').get().status,'REMOTE_CONFIRMED')
  client.node = read
  assert.equal((await sync()).status,'synced')
  assert.equal(client.nodes.length,1)
})

test('同步过程中新增的勾选不允许稍后改义，取消勾选也不能复用已完成身份',async t => {
  const { sync,dossier,rows,client } = dossierContext(t)
  await sync()
  const item = client.blocks.get(rows('sec4.actions').find(x => x.type === 17).id)
  dossier.metrics.addPeople++
  dossier.actions[0].action = '改义'
  const result = await sync({ rasterizer: async () => {
    item.todo.style.done = true
    return dossier.frames[0]
  } })
  assert.equal(result.conflicts.at(-1).reason,'completed_todo_preserved')
  item.todo.style.done = false
  assert.equal((await sync()).conflicts.at(-1).reason,'completed_todo_preserved')
  assert.match(textContent(item),/剪短开场/)
})

test('评论未知但无差异也不推进完整版本，老板区和旧表不写',async t => {
  const { sync,db,client } = dossierContext(t)
  await sync()
  const n = client.writes.length
  client.comments = async () => { throw new Error('offline') }
  assert.equal((await sync()).status,'partial')
  assert.equal(client.writes.length,n)
  for (const table of ['external_receipts','dossier_blocks','dossier_bindings'])
    assert.equal(db.prepare('SELECT count(*) n FROM '+table).get().n,0)
})

test('数据库内建受保护资源，绕过客户端修改绑定也失败',async t => {
  const { sync,db } = dossierContext(t)
  await sync()
  assert.equal(db.prepare('SELECT count(*) n FROM protected_feishu_resources').get().n,9)
  assert.throws(() => db.exec("UPDATE dossier_bindings_v2 SET document_id=(SELECT resource_id FROM protected_feishu_resources WHERE resource_type='docx' LIMIT 1)"),/Protected/)
})

test('逐字稿来源、长稿换版、超额与重复行动、脱敏中文大写金额和密钥',async t => {
  const { sync,client,dossier,rows } = dossierContext(t)
  dossier.doubaoTranscript = '备用文字稿'
  await sync()
  const transcript = () => textContent(client.blocks.get(rows('sec6.transcript').at(-1).id))
  assert.match(transcript(),/豆包转写.*备用文字稿/)
  dossier.editorTranscript = '剪辑校对'.repeat(800)
  await sync()
  assert.ok(transcript().endsWith(dossier.editorTranscript))
  for (const verdict of ['前3秒花了伍佰圆','金额三十','🔑 API_KEY：test','微信号：test','提 取 码 xyz9','密钥 abc']) {
    const plan = buildDossierV2Plan({ ...dossier,verdict },{ projectionPolicy: 'employee_safe_v1' })
    assert.ok(plan.chartSvg.includes('结论待核实'))
  }
  const original = dossier.actions[0]
  for (const actions of [[original,original],Array.from({ length: 13 },(_,i) => ({ ...original,action_id: String(i) }))])
    assert.throws(() => buildDossierV2Plan({ ...dossier,actions }))
})

test('视频卡片只接受本租户同片同版本指定剪辑上传稿，链接仅准许预先批准的来源',async t => {
  const { sync,dossier,client,rows } = dossierContext(t)
  const videoCard = { tenantId: dossier.tenantId,videoId: dossier.videoId,version: 1,assignedEditorId: 'test-editor',
    transcript: { uploadedBy: 'test-editor',text: '随片上传的文字稿' } }
  for (const patch of [{ tenantId: 'test-other' },{ videoId: 'TEST-DEMO-002' },{ version: 2 },{ assignedEditorId: 'test-other' }])
    await assert.rejects(sync({ dossier: { ...dossier,videoCard: { ...videoCard,...patch } } }))
  assert.equal(client.writes.length,0)
  Object.assign(dossier,{ videoCard,doubaoTranscript: '转写备用',videoUrl: 'https://example.invalid/video' })
  const approvedOrigins = ['https://example.invalid']
  await sync({ approvedOrigins })
  assert.match(textContent(client.blocks.get(rows('sec6.transcript').at(-1).id)),/剪辑上传稿.*随片上传的文字稿/)
  const entry = () => rows('top.identity').some(x => textContent(client.blocks.get(x.id)) === dossier.videoUrl)
  assert.ok(entry())
  dossier.videoUrl += '?pwd=test'
  const next = buildDossierV2Plan(dossier,{ approvedOrigins })
  assert.doesNotMatch(JSON.stringify(next),/example.invalid|转写备用/)
})

test('六节中文顺序、基础信息行、显式零和来源隔离，固定业务日期',t => {
  const { dossier } = dossierContext(t)
  dossier.metrics.totalPlays = 0
  const plan = buildDossierV2Plan({ ...dossier, publishDate: '2026-12-21 14:30', reason: '联系 010-12345678' })
  const labels = id => plan.anchors.find(a => a.anchorId === id).blocks.filter(b => b.block_type === 2).map(textContent)
  assert.ok(labels('top.identity').includes('2026-12-21 14:30'))
  assert.ok(!JSON.stringify(plan).includes('010-12345678'))
  assert.deepEqual(plan.descendants.filter(b => b.block_type === 3).map(textContent),[
    '01 效果漏斗与投流画像','02 关键帧与五幕叙事','03 拍剪质量体检','04 爆款公式与下条迭代清单',
    '05 匿名销售质量与衍生追踪','06 原稿、口播逐字稿与同步记录'])
  assert.deepEqual(labels('top.identity').filter((_,i) => i%2 === 0),[
    '视频编号 / 评级','出镜IP与账号','流量方式','业务线与推广产品','发布日期','成片规格','声画硬体检','原视频入口','可复用标签','复盘状态'])
  assert.deepEqual(labels('sec1.funnel').slice(0,5),['漏斗环节','真实数据','进度 / 转化率可视化','核心效率 / 单价','信号诊断'])
  assert.ok(labels('sec1.funnel').includes('总播放量 0\n自然播放 待核'))
  assert.deepEqual(labels('sec3.craft').slice(0,4),['环节维度','评估状态','实测表现','下一条复刻 / 精剪优化动作'])
})
