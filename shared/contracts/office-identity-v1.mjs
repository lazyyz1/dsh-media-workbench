import { createHash, createPublicKey, sign, verify, KeyObject } from 'node:crypto'

export const paths = Object.freeze({
  exchange: '/internal/media/v1/session-exchange',
  revoke: '/internal/media/v1/employment-revocations',
  grant: '/internal/media/v1/grant-changes',
  sessionRevoke: '/internal/media/v1/session-revocations',
})
export const exchangeAudience = 'dsh-media-api'
export const eventAudience = 'dsh-media-events'
export const sha256 = data => createHash('sha256').update(data).digest('hex')
export const identifier = s => typeof s === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/.test(s)
const natural = n => Number.isSafeInteger(n) && n >= 0
const literal = value => input => value === input
const platformRoles = list => Array.isArray(list) && new Set(list).size === list.length
  && list.every(r => ['member','access_admin','board_reader'].includes(r))
const timestamp = s => typeof s === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(s)
  && Number.isFinite(Date.parse(s))
function ensure(ok) {
  if (!ok) throw new TypeError('Invalid office identity')
}
function shape(fields) {
  return value => {
    ensure(value && Object.getPrototypeOf(value) === Object.prototype
      && Object.keys(value).length === Object.keys(fields).length
      && Object.entries(fields).every(([key, check]) => Object.hasOwn(value, key) && check(value[key])))
    return value
  }
}

const employee = { tenantId: identifier, personId: identifier, employmentEpoch: natural }
const plugin = { pluginId: literal('media'), grantVersion: natural }
const session = { sessionId: identifier, sessionVersion: natural, pluginRoles: platformRoles }
const hex64 = s => typeof s === 'string' && /^[0-9a-f]{64}$/.test(s)
const principal = shape({ schemaVersion: literal(1), ...employee, employmentStatus: literal('active'),
  ...plugin, ...session, issuedAt: natural, expiresAt: natural, requestId: identifier })
export function OfficePrincipalV1(value) {
  principal(value)
  ensure(value.issuedAt < value.expiresAt && value.pluginRoles.includes('member'))
  return value
}

const event = { schemaVersion: literal(1), eventId: identifier, ...employee, occurredAt: timestamp }
export const EmploymentRevocationEventV1 = shape({ ...event, eventType: literal('office.employment-revoked'),
  detectedAt: timestamp, reason: identifier })
export const SessionRevocationEventV1 = shape({ ...event, eventType: literal('office.session-revoked'),
  pluginId: literal('media'), sessionId: hex64, sessionVersion: natural })
const grant = shape({ ...event, ...plugin, roles: platformRoles,
  eventType: s => ['office.plugin-grant-revoked','office.plugin-grant-changed'].includes(s) })
export function GrantChangeEventV1(value) {
  grant(value)
  ensure(value.eventType !== 'office.plugin-grant-revoked' || !value.roles.includes('member'))
  return value
}
export const AuthorityCheckRequestV1 = shape({ ...employee, ...plugin, action: identifier })
export const AuthorityCheckResultV1 = shape({ status: s => ['VALID','INVALID','UNAVAILABLE'].includes(s) })
export const SessionCheckRequestV1 = shape({ ...employee, grantVersion: natural, sessionId: hex64, sessionVersion: natural })
const sessionNavShape = shape({ sales: v => typeof v === 'boolean', boss: v => typeof v === 'boolean' })
export function SessionCheckResultV1(value) {
  ensure(value && Object.getPrototypeOf(value) === Object.prototype)
  if (value.status === 'VALID') {
    ensure(Object.keys(value).length === 2 && Object.hasOwn(value, 'navigation'))
    sessionNavShape(value.navigation)
    return value
  }
  ensure(Object.keys(value).length === 1 && ['INVALID', 'UNAVAILABLE'].includes(value.status))
  return value
}

const proof = {
  iss: literal('dsh-office-platform'), sub: identifier, tenantId: identifier, employmentEpoch: natural,
  pluginId: literal('media'), iat: natural, exp: natural, jti: identifier, method: literal('POST'),
  bodySha256: s => typeof s === 'string' && /^[0-9a-f]{64}$/.test(s),
}
const exchange = shape({ ...proof, ...plugin, ...session, aud: literal(exchangeAudience), path: literal(paths.exchange) })
export function SessionExchangeAssertionV1(value) {
  exchange(value)
  ensure(value.pluginRoles.includes('member') && value.exp > value.iat && value.exp - value.iat <= 30)
  return value
}
const eventProof = shape({ ...proof, aud: literal(eventAudience), path: s => [paths.grant, paths.revoke, paths.sessionRevoke].includes(s) })
const header = shape({ alg: literal('EdDSA'), kid: identifier })
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url')
function decode(value) {
  ensure(/^[a-zA-Z0-9_-]+$/.test(value))
  const bytes = Buffer.from(value, 'base64url')
  ensure(bytes.toString('base64url') === value)
  return bytes
}
export function signJws(payload, { kid, privateKey }) {
  const input = encode(header({ alg: 'EdDSA', kid })) + '.' + encode(payload)
  ensure(privateKey?.asymmetricKeyType === 'ed25519')
  return input + '.' + sign(null, Buffer.from(input), privateKey).toString('base64url')
}

export function trustedPublicKey(value) {
  const key = value instanceof KeyObject ? value : createPublicKey(value)
  ensure(key.type === 'public' && key.asymmetricKeyType === 'ed25519'
    && (typeof value !== 'string' || value.startsWith('-----BEGIN PUBLIC KEY-----')))
  return key
}

export function verifyJws(jws, { keys, method, path, rawBody, now = Date.now() }) {
  ensure(typeof jws === 'string' && jws.length <= 8192 && Buffer.isBuffer(rawBody))
  const parts = jws.split('.')
  ensure(parts.length === 3)
  const [head, body, signature] = parts
  const { kid } = header(JSON.parse(decode(head)))
  ensure(Object.hasOwn(keys, kid))
  ensure(verify(null, Buffer.from(head + '.' + body), trustedPublicKey(keys[kid]), decode(signature)))
  const claims = JSON.parse(decode(body))
  if (path === paths.exchange) SessionExchangeAssertionV1(claims)
  else eventProof(claims)
  ensure(claims.method === method && claims.path === path && claims.bodySha256 === sha256(rawBody)
    && claims.iat <= now / 1000 && claims.exp > now / 1000 && claims.exp - claims.iat <= 30)
  return claims
}
