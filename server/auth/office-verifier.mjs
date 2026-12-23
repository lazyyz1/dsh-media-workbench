import { paths, trustedPublicKey, identifier, verifyJws, OfficePrincipalV1,
  EmploymentRevocationEventV1, GrantChangeEventV1, SessionRevocationEventV1 } from '../../shared/contracts/office-identity-v1.mjs'

export class ServiceError extends Error {
  constructor(status, code) {
    super(code)
    this.status = status
  }
}
export const deny = (status = 401, code = 'UNAUTHORIZED') => { throw new ServiceError(status, code) }

// Compare actual key material, including aliases across key rotations.
export function createOfficeVerifier({ trustedExchangeKeys, trustedEventKeys }) {
  const seen = new Set()
  function compile(keys) {
    if (!keys || Array.isArray(keys) || !Object.keys(keys).length) throw new Error('Missing trust set')
    return Object.fromEntries(Object.entries(keys).map(([kid, value]) => {
      const key = trustedPublicKey(value)
      const der = key.export({ type: 'spki', format: 'der' }).toString('hex')
      if (!identifier(kid) || seen.has(der)) throw new Error('Invalid or overlapping trust sets')
      seen.add(der)
      return [kid, key]
    }))
  }
  const gateway = compile(trustedExchangeKeys)
  const events = compile(trustedEventKeys)
  return function verify(request, expected, now) {
    try {
      const { jws, rawBody, method, path } = request
      if (path !== expected) deny()
      const isExchange = path === paths.exchange
      const claims = verifyJws(jws, { keys: isExchange ? gateway : events, rawBody, method, path, now })
      const value = JSON.parse(new TextDecoder('utf8', { fatal: true }).decode(rawBody))
      if (isExchange) {
        OfficePrincipalV1(value)
        if (value.issuedAt > now / 1000 || value.expiresAt <= now / 1000
          || ['sessionId','sessionVersion','grantVersion'].some(k => value[k] !== claims[k])
          || JSON.stringify(value.pluginRoles) !== JSON.stringify(claims.pluginRoles)) deny()
      } else if (path === paths.revoke) EmploymentRevocationEventV1(value)
      else if (path === paths.sessionRevoke) SessionRevocationEventV1(value)
      else GrantChangeEventV1(value)
      if (claims.sub !== value.personId || claims.tenantId !== value.tenantId
        || claims.employmentEpoch !== value.employmentEpoch) deny()
      return { claims, value }
    } catch { deny() }
  }
}
