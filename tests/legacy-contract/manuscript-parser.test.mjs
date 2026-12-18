import test from 'node:test'
import assert from 'node:assert/strict'
import { readManuscripts, duplicateKey, normalizeText } from '../../shared/parsers/manuscript.mjs'
import { buildExternalWritingBrief } from '../../shared/contracts/dossier-v2.mjs'

test('按篇识别外部返稿，标题、出镜、发布文案和口播互不串场', () => {
  const cards = readManuscripts('\uFEFF# 第一篇：示范\r\n出镜人：A\r\n**参考案例：** TEST-DEMO-001\r\n口播：先说结果。\r\n发布文案：试一次。\r\n\r\n# 第二篇：课堂\r\n参考案例：TEST-DEMO-002\r\n口播：第二篇是课堂演示。')
  assert.equal(cards.length, 2)
  assert.deepEqual(cards.map(c => c.ref), ['TEST-DEMO-001', 'TEST-DEMO-002'])
  assert.deepEqual(cards.map(c => c.title), ['示范', '课堂'])
  assert.deepEqual(cards.map(c => c.script), ['先说结果。', '第二篇是课堂演示。'])
  assert.deepEqual(cards.map(c => c.ip), ['A', ''])
  assert.equal(cards[0].caption, '试一次。')
  assert.equal(cards[1].caption, '')
  assert.ok(cards.every(c => !/参考案例|TEST-DEMO/.test(c.script)))
})

test('编号在口播或分镜中重复出现仍只用作引用，外部参考可追溯', () => {
  const brief = buildExternalWritingBrief({ videoId: 'TEST-DEMO-001', skeleton: ['example'], spendFen: 32000 })
  const [card] = readManuscripts('标题：示范\n口播：参考案例：' + brief.referenceId +
    ' 从问题开始。\n分镜：\n|时间|画面|台词|\n|---|---|---|\n|3s|近景|TEST-DEMO-001 看这里|')
  assert.equal(card.ref, brief.referenceId)
  assert.equal(card.script, '从问题开始。')
  assert.deepEqual(card.shots, [{ duration: '3s', visual: '近景', speech: '看这里' }])
  assert.doesNotMatch(JSON.stringify(brief), /32000|https:|¥/)
})

test('母片注释不能使编号混入口播，分享密码不进入稿件备注和链接', () => {
  const [card] = readManuscripts('标题：题\n参考案例：TEST-DEMO-001（母片）\n口播：TEST-DEMO-001 开场\n备注：提取码：a3b8\n原片链接：https://example.invalid/s/raw?pwd=a3b8')
  assert.equal(card.ref, 'TEST-DEMO-001')
  assert.equal(card.script, '开场')
  assert.equal(card.driveUrl, 'https://example.invalid/s/raw')
  assert.doesNotMatch(JSON.stringify(card), /a3b8/)
})

test('横表、连续独立文档、空稿和归一化', () => {
  const rows = readManuscripts('|标题|出镜人|口播|参考案例|\n|---|---|---|---|\n|A|P|one|TEST-DEMO-001|\n|B|Q|two||')
  assert.deepEqual(rows.map(x => [x.title, x.ip, x.script, x.ref]), [['A','P','one','TEST-DEMO-001'], ['B','Q','two','']])
  const docs = readManuscripts('---\ntitle: A\nref: TEST-DEMO-001\n---\nscript: one\n---\ntitle: B\n---\nscript: two')
  assert.deepEqual(docs.map(x => [x.title, x.ref]), [['A', 'TEST-DEMO-001'], ['B', '']])
  assert.deepEqual(readManuscripts('  '), [])
  assert.equal(duplicateKey('Ａ！ B'), 'ab')
  assert.equal(normalizeText('a\u200b\rb'), 'a\nb')
})
