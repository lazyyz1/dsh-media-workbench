import { validateIsolation,protectedPages,ProtectedResourceError,spaceId as requireSpace } from '../server/feishu/kb-targets.mjs'
import { randomUUID } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { openDatabase } from '../server/db/connection.mjs'
import { migrateDatabase } from '../server/db/migrate.mjs'
import { createLarkCliFeishuClient } from '../server/feishu/feishu-client.mjs'
import { rasterizeSvgToPng } from '../server/feishu/rasterizer.mjs'
import { syncDossierToFeishu } from '../server/feishu/dossier-sync.mjs'
import { ensure, commentBlocks } from '../server/feishu/document-state.mjs'
import { textContent, digest } from '../server/feishu/block-builder.mjs'

export function parseLiveArgs(args) {
  const { values } = parseArgs({ args, strict: true, allowPositionals: false,
    options: { 'confirm-live-feishu': { type: 'boolean' }, 'space-id': { type: 'string' },
      'parent-node-token': { type: 'string' } } })
  const spaceId = values['space-id'], parentNodeToken = values['parent-node-token']
  ensure(args.length === 5 && values['confirm-live-feishu'] === true &&
    [spaceId,parentNodeToken].every(v => typeof v === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(v)))
  return { spaceId: requireSpace(spaceId), parentNodeToken }
}

function frame(i) {
  const color = ['#164877','#00685d','#403983','#794622'][i]
  return `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360">
    <rect width="640" height="360" fill="${color}"/><circle cx="${105+135*i}" cy="122" r="62" fill="#91dec8"/>
    <text x="45" y="288" font-size="42" fill="white" font-family="Microsoft YaHei,sans-serif">测试镜头  0${i+1}</text></svg>`
}

export async function verifyLive(args, { client, isolation, rasterizer = rasterizeSvgToPng } = {}) {
  const { spaceId, parentNodeToken } = parseLiveArgs(args)
  isolation = validateIsolation(isolation)
  ensure(isolation.spaceId === spaceId && isolation.parentNodeToken === parentNodeToken,'Unregistered test target')

  const db = openDatabase(':memory:')
  try {
    migrateDatabase(db)
    client ??= createLarkCliFeishuClient({ cliPath: 'lark-cli.cmd',identity: 'user',db })
    const archive = await client.node(isolation.archiveNodeToken)
    ensure(archive?.node_token === isolation.archiveNodeToken && archive.space_id === spaceId
      && archive.title === '99_历史归档' && !archive.parent_node_token,'Invalid archive root')
    const folder = await client.node(parentNodeToken)
    ensure(folder?.parent_node_token === archive.node_token && folder.obj_token === isolation.parentObjectToken
      && folder.space_id === spaceId && folder.node_token === parentNodeToken,'Invalid isolated child')
    ensure((await client.children(spaceId,parentNodeToken)).length === 0,'Test child must be empty')
    const tenantId = 'test-live', videoId = 'TEST-LIVE-001'
    const testStamp = String(Date.now())
    const target = { tenantId,...isolation }
    const actor = { tenantId, personId: 'test-reviewer', canViewFunds: true }
    const dossier = { tenantId, videoId, version: 1,
      businessDate: new Date(Date.now()+28800000).toISOString().slice(0,10),approvedTopic: '隔离验收',mode: 'paid', platform: '隔离测试', verdict: '测试开场展示动作',
      metrics: { paidPlays: 18000, clickPeople: 270, clickCount: 320, spendFen: 21400, idleSpendFen: 1200, addPeople: 19 },
      sales: { total: 17, valid: 9, invalid: 6, pending: 2, won: 2 },
      craft: { durationSec: 30, fps: 30, lufs: -15, peakDb: -2, cuts: 12, silenceSec: 0.8 },
      story: [0,3,9,17,25].map((startSec,i) => ({ startSec,visual: '演示画面 ' + (i+1),purpose: '测试节奏' })),
      actions: [{ action_id: 'test-review',role: 'editor', action: '核实开场节奏' }], frames: [],
      evidenceIds: ['test-frame'], formula: { hook: '先看结果', proof: '展示步骤', cta: '提示复练' },
      manuscript: '这是测试原稿', editorTranscript: '这是测试听写', planId: 'test-plan', targeting: '仅测试' }
    for (let i=0;i<4;i++) dossier.frames.push({ timeSec: i*7,
      png: await rasterizer(frame(i),{ width: 640, height: 360 }) })
    db.prepare("INSERT INTO videos VALUES(?,?,'test','test','test',1,0)").run(tenantId,videoId)
    const sync = () => syncDossierToFeishu({ db, client, dossier, target, actor, isolation, rasterizer,
      assertAuthorized: context => context.videoId === videoId && context.target.spaceId === spaceId
        && context.target.parentNodeToken === parentNodeToken && context.actor === actor })
    const first = await sync()
    ensure(first.status === 'synced')
    const id = first.documentId
    const structures = key => db.prepare('SELECT block_id id,block_type type FROM dossier_blocks_v2 WHERE anchor_id=? ORDER BY ordinal').all(key)
    const todo = structures('sec4.actions').find(row => row.type === 17).id
    const comment = structures('top.verdict').filter(row => row.type === 2).at(-1).id
    const boss = structures('protected.boss_note')
    const before = await client.readDoc(id)
    const byType = type => before.blocks.filter(b => b.block_type === type)
    ensure(byType(3).length === 6 && byType(31).length === 8 && byType(24).length === 2 && byType(27).length === 5)
    const note = '模拟老板批注 ' + testStamp
    await client.appendRich(id,before.revision,randomUUID(),{ index: before.blocks.find(b => b.block_id === id).children.length,
      childrenId: ['test_note'], descendants: [{ block_id: 'test_note', block_type: 2,
        text: { elements: [{ text_run: { content: note, text_element_style: {} } }], style: {} } }] })
    await client.batchUpdate(id,await client.readRevision(id),randomUUID(),[
      { block_id: todo, update_text_style: { style: { done: true }, fields: [2] } }])
    await client.addComment(id,comment,'模拟人工划词批注')
    const baseline = await client.readDoc(id)
    const extra = baseline.blocks.find(b => textContent(b) === note)
    ensure(extra && baseline.blocks.find(b => b.block_id === todo)?.todo?.style?.done === true)
    const protectedIds = [todo,...boss.map(row => row.id),extra.block_id,comment]
    const original = doc => digest(protectedIds.map(key => doc.blocks.find(b => b.block_id === key)))
    const prior = original(baseline)
    const testComment = (await client.comments(id)).find(c => commentBlocks(c).includes(comment))
    ensure(testComment?.comment_id)
    dossier.metrics.addPeople = 37
    dossier.verdict = '测试变更后的结论'
    dossier.actions[0].action = '复查开场镜头'
    dossier.version++
    db.exec('UPDATE videos SET version=2')
    const second = await sync()
    const third = await sync()
    for (const result of [second,third]) ensure(result.documentId === id && result.nodeToken === first.nodeToken
      && !result.commentsUnknown && result.conflicts.length === 2
      && result.conflicts[1].reason === 'completed_todo_preserved'
      && result.conflicts[0].anchorId === 'top.verdict' && result.conflicts[0].reason === 'human_comment_preserved')
    ensure(third.revision === second.revision)
    const final = await client.readDoc(id)
    ensure(original(final) === prior && final.blocks.length === baseline.blocks.length)
    ensure(final.blocks.find(b => b.block_id === todo)?.todo?.style?.done === true)
    ensure((await client.comments(id)).some(c => c.comment_id === testComment.comment_id && commentBlocks(c).includes(comment)))
    const leads = structures('top.kpi.slot2').map(row => final.blocks.find(b => b.block_id === row.id))
    ensure(leads.some(b => textContent(b) === '37'))
    const images = final.blocks.filter(b => b.image?.token)
    ensure(images.length === 5 && byType(27).every(b => images.some(img => img.block_id === b.block_id)))
    const nodes = await client.children(spaceId,parentNodeToken)
    ensure(nodes.length === 1 && nodes[0].node_token === first.nodeToken)
    // Fourth round is local. Even a guard regression must never send a write to the benchmark.
    let denied = false
    try {
      await syncDossierToFeishu({ db,client,dossier: { ...dossier,videoId: protectedPages[0][0] },target,
        actor,isolation,rasterizer,assertAuthorized: () => true })
    } catch (error) { denied = error instanceof ProtectedResourceError }
    ensure(denied && await client.readRevision(id) === third.revision,'Benchmark protection failed')
    return await client.documentUrl(id)
  } finally { db.close() }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = process.argv.slice(2)
  try { parseLiveArgs(args) } catch {
    console.error('Usage: node scripts/verify-feishu-v2-live.mjs --confirm-live-feishu --space-id <id> --parent-node-token <token>')
    process.exitCode = 2
  }
  if (!process.exitCode) {
    try { console.log(await verifyLive(args,{ isolation: JSON.parse(process.env.MEDIA_FEISHU_TEST_REGISTRATION) })) }
    catch { console.error('Live verification failed. Inspect the isolated test page before retrying.'); process.exitCode = 1 }
  }
}
