export const SPACE_ID = '7718387669654310088'
export const APPROVED_TEST_ARCHIVE_NODE = 'NFufwaN3RiBDfEkj7hpcdZm5nsc'
export const FULL = 'company_internal_full_v1'
export const SAFE = 'employee_safe_v1'
export const LAYOUT = 'v2.4-benchmark'
export const validId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value)
export function spaceId(value) {
  if (typeof value !== 'string' || !/^[0-9]+$/.test(value)) throw new TypeError('Invalid space id')
  return value
}

function directory(destinationId,parentNodeToken,parentObjectToken) {
  return Object.freeze({ destinationId,spaceId: SPACE_ID,parentNodeToken,parentObjectToken,
    projectionPolicy: FULL,aclPolicyVersion: 'company-internal-v1' })
}

export const directories = Object.freeze({
  duanzong_b: directory('duanzong_b','YM6BwWL66iYFlvkxkQ5cNikWn6c','IIBQdRuKloHIISxm4e6cRj1InDg'),
  duanzong_c: directory('duanzong_c','G9LJwAYpOiyv4MkfGcgc7Qj0n0Q','Pkh1dvuW2o9lKkxHkRlcmXZfnLZ'),
  shanshi_b: directory('shanshi_b','Hop1woQTnibszmkEyYMcKtHLnOg','BA0adG7ouo4VR0xY7kJcJXOmnQe'),
})

function table(targetId,baseToken,tableId,fields) {
  return Object.freeze({ targetId,baseToken,tableId,fields: Object.freeze(fields.split('|')) })
}
export const tables = Object.freeze({
  '03': table('03','VRc0bL9p2aUNwks906xc85uPnoc','tbleDfMt9E1T34e2',
    '视频唯一编号|发布日期|出镜IP|业务线与账号|视频主题|流量方式|效果评级|总播放量|互动表现（关注/转发）|原视频链接|一视频一档链接|原片云盘索引|核心复用标签|复盘状态|一句话复盘结论'),
  '06': table('06','Tr7jb8D5EapL7fsGY3hcUIpXn2c','tbltlRlrrQztmFGO',
    '记录名称|投放日期|视频唯一编号|出镜IP|业务线|投放平台|投放状态|实际消耗（元）|空耗金额（元）|付费播放|组件点击人数|净客资人数|单净客资成本（元）|千次展示成本CPM（元）|完整投流档链接|投放复盘备注'),
  pacing_rules: table('08','GV7Gb6jpbanKXdsvasRcyIxOn6e','tblrMFzJNnnyj2iv',
    '规则名称|业务线|投放平台|触发条件（量化指标）|标准动作|具体执行标准|生效状态|备注'),
  banned_words: table('09','UEKobRJkYamJDhsF8YUcPX7wnJc','tblFEcfKfbZjQ2xS',
    '违禁词 / 高危表达|适用业务线|适用平台|命中位置|风险等级|合规替代表达|生效状态'),
})

export const protectedPages = Object.freeze([
  ['DZ-261211-01','EmFQwb9RJiDHiikt1vscYyKVnld','U5q8dE8ZloeuDLxeJyncMKHGnNf'],
  ['DZ-261211-02','P2nGwGpQ1ilhlXkhKk7cchztnah','MUeCdDydcoYrXhxLwlXcJD2tnOd'],
  ['DZ-261211-03','DtwNwQKtdiZRKQk1qsnc1trQnpe','Ad0mdnvaao3I2QxZqSQcAKnynrh'],
].map(Object.freeze))
export class ProtectedResourceError extends Error {
  name = 'ProtectedResourceError'
  definitelyNotSent = true
  constructor() { super('Protected Feishu resource') }
}
const reserved = new Set(protectedPages.flat())
export function assertWritable(db,...ids) {
  const lookup = db?.prepare(`SELECT 1 FROM protected_feishu_resources WHERE resource_id=?
    UNION ALL SELECT 1 FROM dossier_blocks_v2 WHERE protected=1 AND block_id=?`)
  for (const key of ids) {
    if (typeof key !== 'string' || reserved.has(key) || lookup?.get(key,key)) throw new ProtectedResourceError()
  }
}

// Writes may carry a protected video code in a title, a rich text run, or an embedded record value.
export function assertPayloadWritable(db,value) {
  const text = JSON.stringify(value)
  if (protectedPages.some(page => page.some(id => text.includes(id))) ||
    db?.prepare("SELECT 1 FROM protected_feishu_resources WHERE resource_type='video_code' AND instr(?,resource_id)>0").get(text))
    throw new ProtectedResourceError()
}

const production = new Set([
  ...Object.values(directories).flatMap(x => [x.parentNodeToken,x.parentObjectToken]),
  ...Object.values(tables).flatMap(x => [x.baseToken,x.tableId]),
])
export function validateIsolation(registration) {
  const { spaceId: space,parentNodeToken,parentObjectToken,archiveNodeToken } = registration ?? {}
  spaceId(space)
  const ids = [parentNodeToken,parentObjectToken,archiveNodeToken]
  assertWritable(null,...ids)
  if (!ids.every(id => validId(id) && !production.has(id)) || new Set(ids).size !== 3)
    throw new ProtectedResourceError()
  return { spaceId: space,parentNodeToken,parentObjectToken,archiveNodeToken,
    destinationId: 'isolated',aclPolicyVersion: 'isolated-v1',projectionPolicy: registration.projectionPolicy ?? FULL }
}

export function resolveTableTarget(targetId,isolation) {
  if (!['03','06'].includes(targetId)) throw new ProtectedResourceError()
  const base = tables[targetId]
  const override = isolation?.tables?.[targetId]
  if (override) {
    const { baseToken,tableId } = override
    assertWritable(null,baseToken,tableId)
    if (!validId(baseToken) || !validId(tableId) || production.has(baseToken) || production.has(tableId))
      throw new ProtectedResourceError()
    return Object.freeze({ targetId,baseToken,tableId,fields: base.fields,isolated: true })
  }
  if (isolation?.strictTables === true) throw new ProtectedResourceError()
  return base
}

export function validateTarget(db,target,videoId,policy,isolation) {
  spaceId(target.spaceId)
  assertWritable(db,videoId,target.parentNodeToken,target.parentObjectToken)
  const expected = isolation && /^TEST-/.test(videoId) ? validateIsolation(isolation)
    : Object.hasOwn(directories,target.destinationId) && directories[target.destinationId]
  if (!expected || ![FULL,SAFE].includes(policy) || policy !== expected.projectionPolicy
      || Object.keys(expected).some(key => target[key] !== expected[key])) throw new Error('Directory scope mismatch')
}

export function businessDay(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(value) ||
    !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0,10) !== value)
    throw new Error('Expected approved UTC+8 business date')
  return value
}
