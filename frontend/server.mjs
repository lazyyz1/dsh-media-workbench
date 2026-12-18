import { createServer } from 'node:http'
import { createReadStream, mkdirSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { randomBytes } from 'node:crypto'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { dirname } from 'node:path'
const home = fileURLToPath(new URL('.', import.meta.url))
const filepath = home + '新媒体工作台-分岗与创作版.html'
const bad = (code, message) => {
  throw Object.assign(new Error(message), { status: code })
}
const requireValue = (b) => {
  if (!b) bad(422, '作品、指标或依据不完整，请刷新后核对。')
}
const plain = (s, max = 800, allowEmpty = false) => {
  requireValue(typeof s === 'string' && s.length <= max && (allowEmpty || s.trim()))
  if (/(?:1[3-9]\d{9}|https?:|@|微信号|手机号|电话号|身份证|data:|\u0000)/i.test(s))
    bad(422, '请去除联系方式、链接及身份信息，只保存匿名结论。')
  return s.trim()
}
const metrics = {
  natural: ['naturalFinish', 'organicHold', 'organicShare', 'organicFollow'],
  paid: ['addRate', 'quality', 'cost', 'hold3s', 'finishRate'],
}
const number = (x) => (x == null ? null : (requireValue(Number.isFinite(x) && x >= 0 && x <= 1e13), x))
function normalize(raw, scope) {
  requireValue(raw && typeof raw === 'object' && ['paid', 'natural'].includes(raw.goal))
  requireValue(raw.demo === (scope === 'demo') && Number.isSafeInteger(raw.source) && raw.source > 0)
  requireValue(metrics[raw.goal].includes(raw.metric))
  requireValue(['待验证', '初步支持', '需要修正', '证据不足'].includes(raw.verdict))
  requireValue(typeof raw.key === 'string' && /^[\w-]{1,148}$/.test(raw.key))
  requireValue(typeof raw.published === 'string' && Number.isFinite(Date.parse(raw.published)))
  const isVerification = raw.key.startsWith('verify-')
  requireValue(isVerification === (raw.verdict !== '待验证'))
  const evidence = raw.proof
  requireValue(evidence && typeof evidence === 'object' && evidence.metrics)
  const values = Object.fromEntries(metrics[raw.goal].map((k) => [k, number(evidence.metrics[k])]))
  const proof = {
    metrics: values,
    observed: plain(evidence.observed || '', 40, true),
    channel: plain(evidence.channel || '视频号', 30),
    source: plain(evidence.source || '作品后台', 44),
  }
  if (evidence.details) {
    const d = evidence.details
    requireValue(Array.isArray(d.points) && d.points.length <= 15)
    proof.details = {
      line: plain(d.line, 640),
      script: plain(d.script || '', 1800, true),
      sourceNote: plain(d.sourceNote || '', 200, true),
      points: d.points.map((m) => ({ at: plain(m.at, 32, true), text: plain(m.text, 220, true) })),
    }
  }
  requireValue(number(raw.baseline) === values[raw.metric])
  if (raw.goal === 'paid') {
    for (const k of ['spend', 'visitors', 'adds', 'views']) proof[k] = number(evidence[k])
    if (evidence.m1) {
      const s = evidence.m1
      requireValue(
        ['total', 'valid', 'pending', 'invalid'].every((k) => Number.isSafeInteger(s[k]) && s[k] >= 0) &&
          s.valid + s.pending + s.invalid === s.total &&
          (s.won == null || (Number.isSafeInteger(s.won) && s.won >= 0 && s.won <= s.valid)),
      )
      proof.m1 = {
        direct: s.direct === true,
        total: s.total,
        valid: s.valid,
        invalid: s.invalid,
        pending: s.pending,
        won: s.won,
        tag: plain(s.tag || '', 40, true),
        feedback: plain(s.feedback || '', 360, true),
      }
      requireValue(proof.m1.direct || (values.quality == null && values.cost == null))
    } else requireValue(values.quality == null && values.cost == null)
  }
  const sampleSize = number(raw.sampleSize)
  const enough =
    raw.enough === true &&
    values[raw.metric] != null &&
    sampleSize >= (['quality', 'cost'].includes(raw.metric) ? 5 : raw.metric === 'addRate' ? 15 : 100)
  const priorValue = number(raw.priorValue)
  if (['初步支持', '需要修正'].includes(raw.verdict)) {
    requireValue(enough && priorValue != null && raw.comparable === true)
    requireValue(
      (raw.metric === 'cost' ? raw.baseline < priorValue : raw.baseline > priorValue) ===
        (raw.verdict === '初步支持'),
    )
  }
  const trace = Array.isArray(raw.trace) ? raw.trace.slice(0, 3).map((k) => plain(k, 150)) : []
  return {
    key: raw.key,
    source: raw.source,
    demo: raw.demo,
    goal: raw.goal,
    owner: plain(raw.owner, 128),
    title: plain(raw.title, 300),
    published: plain(raw.published, 32),
    round: Math.min(100000, Math.max(1, Math.floor(number(raw.round) || 1))),
    fact: plain(raw.fact, 1200),
    action: plain(raw.action, 1200),
    comment: plain(raw.comment || '', 600, true),
    metric: raw.metric,
    verdict: raw.verdict,
    baseline: number(raw.baseline),
    priorValue,
    sampleSize,
    enough,
    trace,
    proof,
    comparable: raw.comparable === true,
  }
}
export function start({ dbPath = home + 'data/media.sqlite', port = 0 } = {}) {
  if (dbPath !== ':memory:') mkdirSync(dirname(dbPath), { recursive: true })
  const db = new DatabaseSync(dbPath)
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=3000;
 CREATE TABLE IF NOT EXISTS knowledge(scope TEXT NOT NULL,entry TEXT NOT NULL,revision INTEGER NOT NULL,body TEXT NOT NULL,changed TEXT NOT NULL,PRIMARY KEY(scope,entry,revision));
 CREATE INDEX IF NOT EXISTS recent ON knowledge(scope,changed);`)
  const latest = db.prepare(
    'SELECT * FROM knowledge WHERE scope=? AND entry=? ORDER BY revision DESC LIMIT 1',
  )
  const list = db.prepare(
    'SELECT body,revision,changed FROM knowledge a WHERE scope=? AND revision=(SELECT max(revision) FROM knowledge b WHERE a.scope=b.scope AND a.entry=b.entry) ORDER BY changed DESC,rowid DESC',
  )
  const insert = db.prepare('INSERT INTO knowledge VALUES(?,?,?,?,?)')
  const record = (r) => ({ ...JSON.parse(r.body), revision: r.revision, created: r.changed })
  const save = (scope, raw) => {
    const r = normalize(raw, scope),
      body = JSON.stringify(r)
    db.exec('BEGIN IMMEDIATE')
    try {
      const old = latest.get(scope, r.key)
      if (old?.body === body) {
        db.exec('COMMIT')
        return record(old)
      }
      if ((old?.revision || 0) !== (raw.revision || 0)) bad(409, '这条经验已有新版本，请刷新后再保存。')
      if (old) {
        const prior = record(old)
        requireValue(
          prior.source === r.source &&
            prior.goal === r.goal &&
            prior.published === r.published &&
            prior.owner === r.owner,
        )
      }
      const changed = new Date().toISOString(),
        revision = (old?.revision || 0) + 1
      insert.run(scope, r.key, revision, body, changed)
      db.exec('COMMIT')
      return record({ body, revision, changed })
    } catch (e) {
      db.exec('ROLLBACK')
      throw e
    }
  }
  const root = '/view/' + randomBytes(16).toString('hex')
  const server = createServer(async (req, res) => {
    const host = '127.0.0.1:' + server.address().port
    res.setHeader('Cache-Control', 'private,no-store')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('X-Frame-Options', 'DENY')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
    const json = (status, body) => {
      res.writeHead(status, { 'Content-Type': 'application/json;charset=utf-8' })
      res.end(JSON.stringify(body))
    }
    try {
      if (
        req.headers.host !== host ||
        (req.headers.origin && req.headers.origin !== 'http://' + host) ||
        (req.headers['sec-fetch-site'] === 'cross-site' && req.url !== root)
      )
        return json(403, { error: '本机访问限定' })
      if (req.url === root && ['HEAD', 'GET'].includes(req.method)) {
        res.setHeader('Content-Type', 'text/html;charset=utf-8')
        if (req.method === 'HEAD') return res.end()
        return createReadStream(filepath)
          .on('error', () => res.destroy())
          .pipe(res)
      }
      const scope = ['real', 'demo'].find((x) => req.url === root + '/knowledge/' + x)
      if (!scope) return json(404, { error: '无此页面' })
      if (req.headers['x-media-app'] !== 'studio') return json(403, { error: '仅限本应用' })
      if (req.method === 'GET') return json(200, { items: list.all(scope).map(record) })
      if (req.method !== 'POST') return json(405, { error: '方法不支持' })
      if (req.headers.origin !== 'http://' + host || req.headers['content-type'] !== 'application/json')
        return json(403, { error: '请求来源不符' })
      const chunks = []
      let size = 0
      for await (const chunk of req) {
        size += chunk.length
        if (size > 24576) bad(413, '记录过长。')
        chunks.push(chunk)
      }
      const data = JSON.parse(Buffer.concat(chunks).toString())
      return json(200, save(scope, data))
    } catch (e) {
      json(e.status || (e instanceof SyntaxError ? 400 : 500), {
        error: e.status ? e.message : '暂时无法保存，请保留本页并重试。',
      })
    }
  })
  server.on('close', () => db.close())
  return new Promise((resolve, reject) =>
    server
      .on('error', reject)
      .listen(port, '127.0.0.1', () =>
        resolve({ server, url: 'http://127.0.0.1:' + server.address().port + root }),
      ),
  )
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const { url } = await start({ port: Number(process.env.MEDIA_PORT || 0) })
  console.log(url)
}
