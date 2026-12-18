import { start } from './server.mjs'
import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { tmpdir } from 'node:os'
import { mkdtempSync, unlinkSync, rmdirSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { readAd } from './ad-reader.mjs'
test('新媒体知识库 · 本地重启、版本、分库和写入条件', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'media-store-test-')),
    dbPath = join(dir, 'example.sqlite')
  let node = await start({ dbPath })
  const stop = async () => {
    await new Promise((resolve) => {
      node.server.close(resolve)
      node.server.closeAllConnections()
    })
  }
  const request = (data, scope = 'real', origin = new URL(node.url).origin) =>
    fetch(node.url + '/knowledge/' + scope, {
      method: data ? 'POST' : 'GET',
      headers: { 'x-media-app': 'studio', 'Content-Type': 'application/json', Origin: origin },
      body: data ? JSON.stringify(data) : undefined,
    })
  const read = async (scope = 'real') => (await (await request(null, scope)).json()).items
  const body = {
    key: 'review-natural-11',
    demo: false,
    source: 11,
    title: '示例课堂',
    published: '2026-12-10 10:20:40',
    owner: '教学',
    goal: 'natural',
    metric: 'organicHold',
    fact: '留存较低',
    action: '先讲结论',
    sampleSize: 210,
    enough: true,
    baseline: 42,
    proof: { metrics: { organicHold: 42 }, channel: '视频号', source: '作品截图' },
    verdict: '待验证',
  }
  try {
    assert.equal((await request(body, 'real', 'https://example.invalid')).status, 403)
    assert.equal((await request({ ...body, action: '12345678901 微信号' })).status, 422)
    assert.equal((await request(body, 'demo')).status, 422)
    assert.equal((await request({ ...body, metric: 'quality' })).status, 422)
    assert.equal((await request({ ...body, baseline: 10 })).status, 422)
    assert.equal(
      (await request({ ...body, key: 'verify-11', priorValue: 30, verdict: '初步支持' })).status,
      422,
    )
    assert.equal((await request({ ...body, rawPicture: 'sensitive-ignored' })).status, 200)
    assert.equal((await request(body)).status, 200)
    assert.equal((await request({ ...body, action: 'stale' })).status, 409)
    const updated = await request({ ...body, revision: 1, action: '先给结果再示范' })
    assert.equal((await updated.json()).revision, 2)
    assert.equal((await read('demo')).length, 0)
    assert.equal((await request({ ...body, demo: true }, 'demo')).status, 200)
    await stop()
    node = await start({ dbPath })
    const rows = await read()
    assert.equal(rows.length, 1)
    assert.equal(rows[0].action, '先给结果再示范')
    assert.equal(rows[0].revision, 2)
    assert(!JSON.stringify(rows).includes('sensitive-ignored'))
    assert.equal((await read('demo'))[0].action, '先讲结论')
  } finally {
    await stop()
    for (const suffix of ['', '-wal', '-shm']) if (existsSync(dbPath + suffix)) unlinkSync(dbPath + suffix)
    rmdirSync(dir)
  }
})
test('海豚字段区分消耗、投放额度、人数和次数', () => {
  assert.deepEqual(
    readAd(
      [],
      '投放金额 ¥500 消耗金额 ¥465.60 组件点击次数60 组件点击人数57 组件点击成本 7.76 成功添加通讯录人数6 浏览67,687',
    ).fields,
    { spend: 465.6, visitors: 57, adds: 6, views: 67687, clicks: 60 },
  )
  assert.deepEqual(readAd([], '投放金额500 组件点击次数9 成功添加通讯录次数3 关注成本6.2').fields, {
    clicks: 9,
  })
  assert(!('spend' in readAd([], '消耗金额¥3 消耗金额¥7').fields))
})

test('销售和付费指标只接收明确标注的数字', async () => {
  const { readSales } = await import('./ad-reader.mjs')
  assert.deepEqual(readSales([], '新增6，有效2，非目标3，待核实1，成交1。反馈：校长在问试听'), {
    total: 6,
    valid: 2,
    invalid: 3,
    pending: 1,
    won: 1,
  })
  assert.equal(readAd([], '浏览67687').fields.paidViews, undefined)
  assert.equal(readAd([], '付费播放量 40500').fields.paidViews, 40500)
  assert.equal(readSales([], '新增5，有效2，非目标2，待核实1').won, undefined)
})
