import test from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { sections, anchors, templates, validateAiAnalysisOutput, buildExternalWritingBrief } from '../shared/contracts/dossier-v2.mjs'

const fixtures = fileURLToPath(new URL('./fixtures/', import.meta.url))
const sample = JSON.parse(readFileSync(join(fixtures, 'dossier-v2-sample.json'), 'utf8'))
const validate = value => validateAiAnalysisOutput(value, sample.evidenceIds)
const { analysis } = sample

test('六章节、二十锚点、不可变老板备注与双模板写入白名单', () => {
  assert.equal(sections.length, 6)
  assert.deepEqual(anchors.map(a => a.id), [
    'top.verdict', 'top.kpi.slot1', 'top.kpi.slot2', 'top.kpi.slot3', 'top.kpi.slot4', 'top.identity',
    'sec1.chart', 'sec1.funnel', 'sec1.profile', 'sec2.frames', 'sec2.story', 'sec3.craft',
    'sec4.formula', 'sec4.actions', 'sec5.sales', 'sec5.derivatives', 'sec6.transcript',
    'sec6.evidence', 'sec6.workflow', 'protected.boss_note',
  ])
  assert.equal(anchors.at(-1).immutable, true)
  assert.throws(() => { anchors.at(-1).immutable = false }, TypeError)
  for (const mode of ['organic', 'paid']) {
    const spec = templates[mode]
    assert.equal(spec.sections, sections)
    assert.equal(spec.mode, mode)
    assert.equal(spec.writable.includes('protected.boss_note'), false)
    assert.throws(() => spec.writable.push('protected.boss_note'), TypeError)
    assert.equal(spec.metrics.includes('spendFen'), mode === 'paid')
    assert.equal(spec.writable.includes('top.kpi.spend'), false)
    assert.equal(spec.writable.filter(k => k.startsWith('top.kpi.slot')).length,4)
    assert.equal(spec.writable.length,19)
  }
})

test('V4.1 Flash 仅可引用本片证据，不可输出核实事实或未声明字段', () => {
  assert.equal(validate(analysis), true)
  assert.throws(() => validate({ ...analysis, schema: 'xsj.video-analysis.v1' }))
  assert.throws(() => validate({ ...analysis, verified_facts: [] }))
  assert.throws(() => validate({ ...analysis, verdict: { ...analysis.verdict, verified_facts: {} } }))
  for (const key of ['verdict', 'hypotheses', 'recommendations']) {
    const bad = structuredClone(analysis)
    const item = key === 'verdict' ? bad[key] : bad[key][0]
    item.evidence_id = 'test-unknown'
    assert.throws(() => validate(bad), /evidence/)
  }
})

test('拒绝缺失岗位、空动作及敏感信息', () => {
  const rec = analysis.recommendations[0]
  for (const patch of [{ role: '' }, { role: 'unknown' }, { action: ' ' }, { action: undefined }, { evidence_id: null }])
    assert.throws(() => validate({ ...analysis, recommendations: [{ ...rec, ...patch }] }))
  assert.throws(() => validate({ ...analysis, recommendations: [] }))
  for (const text of ['联系方式', '微信号 test', '加微：test_wx99', '提取码：a3b8', 'pwd=t3st', 'test@example.invalid',
    '138-0000-0000', '１３８ ００００ ００００', '010-8888-9999', 'https://example.invalid/internal']) {
    assert.throws(() => validate({ ...analysis, recommendations: [{ ...rec, action: text }] }), /Sensitive/)
    assert.throws(() => validate({ ...analysis, verdict: { ...analysis.verdict, text } }), /Sensitive/)
  }
  const businessText = '2026-12-18 微信视频号投流复盘：结尾保留引导加微领取资料动作，单条播放达 1200000 次'
  assert.equal(validate({ ...analysis, verdict: { ...analysis.verdict, text: businessText } }), true)
  assert.equal(validateAiAnalysisOutput(
    { ...analysis, verdict: { text: businessText, evidence_id: 'ev-2026-12-18-01' } },
    [...sample.evidenceIds, 'ev-2026-12-18-01'],
  ), true)
})

test('外部写稿仅保留母片、受控内容骨架和创作提醒，拒绝字段内夹带信息', () => {
  const privateText = 'test-customer 138 0000 0000 ¥500 单价50元 https://example.invalid/internal 提取码 a3b8'
  const brief = buildExternalWritingBrief({ ...sample, customer: privateText, notes: privateText,
    skeleton: [...sample.skeleton, privateText, { text: privateText }, 'constructor'] })
  assert.deepEqual(Object.keys(brief), ['referenceId', 'skeleton', 'reminders'])
  assert.equal(brief.referenceId, 'TEST-DEMO-001')
  assert.deepEqual(brief.skeleton, ['用一个问题开场', '展示具体步骤', '给出一个可执行的下一步'])
  assert.match(brief.reminders.join(''), /口播/)
  assert.doesNotMatch(JSON.stringify(brief), /500|50元|¥|单价|金额|test-customer|138|https|internal|提取码|a3b8|spendFen|costPer/)
  assert.throws(() => buildExternalWritingBrief({ ...sample, videoId: privateText }))
})

test('递归检查全部夹具，仅隔离片号，禁用业务编号、飞书地址或密钥', () => {
  const files = readdirSync(fixtures, { recursive: true, withFileTypes: true }).filter(f => f.isFile())
  assert.ok(files.length)
  for (const file of files) {
    const text = readFileSync(join(file.parentPath, file.name), 'utf8')
    assert.doesNotMatch(file.name + text, /\b[A-Z]{2}-\d{6}-\d{2}\b|feishu|larksuite|(?:cli_|t-|u-)[a-z0-9]{12,}|token|app_secret|https?:\/\/(?!example\.invalid\/)/i)
    if (file.name.endsWith('.json')) assert.equal(JSON.parse(text).videoId, 'TEST-DEMO-001')
  }
})
