import { closeSync,constants,fstatSync,lstatSync,openSync,readFileSync,realpathSync } from 'node:fs'
import { isAbsolute,resolve } from 'node:path'
import { identifier } from '../shared/contracts/office-identity-v1.mjs'
import { spaceId } from './feishu/kb-targets.mjs'
import { validateCosEndpoint } from './storage/storage-contract.mjs'
import { createTencentCosAdapter } from './storage/tencent-cos.mjs'
import { createDeepSeekClient } from './ai/deepseek-client.mjs'
import { createDoubaoAsr } from './ai/doubao-asr.mjs'

function portNumber(raw) {
  if (!['string', 'number'].includes(typeof raw) || !/^(0|[1-9]\d{0,4})$/.test(raw) || Number(raw) > 65535)
    throw new Error('Invalid MEDIA_PORT')
  return Number(raw)
}
export function loadConfig(env = process.env) {
  const host = env.MEDIA_HOST ?? '127.0.0.1'
  if (host !== '127.0.0.1') throw new Error('MEDIA_HOST must be IPv4 loopback')
  const port = portNumber(env.MEDIA_PORT ?? 3460)
  function configured(name, ...keys) {
    const flag = env['MEDIA_' + name + '_ENABLED'] ?? 'false'
    if (!['true', 'false'].includes(flag)) throw new Error('Invalid enable flag: ' + name)
    return flag === 'true' && keys.every(key => {
      const value = env['MEDIA_' + key]
      return typeof value === 'string' && /^[\x21-\x7e]{8,4096}$/.test(value)
    })
  }
  const bucket = env.MEDIA_STORAGE_BUCKET, region = env.MEDIA_STORAGE_REGION
  const storage = configured('STORAGE', 'STORAGE_ACCESS_KEY', 'STORAGE_SECRET_KEY') && !!bucket && !!region
  const capabilities = Object.freeze({
    storage,
    asr: configured('ASR', 'ASR_API_KEY'),
    ai: configured('AI', 'AI_API_KEY'),
    feishu: configured('FEISHU', 'FEISHU_APP_ID', 'FEISHU_APP_SECRET'),
  })
  const config = { host, port, capabilities }
  if (env.MEDIA_ENV !== undefined) {
    if (!['production','development','test'].includes(env.MEDIA_ENV)) throw new Error('Invalid MEDIA_ENV')
    config.production = env.MEDIA_ENV === 'production'
  }
  if (env.MEDIA_REQUIRED_CAPABILITIES !== undefined) {
    const required = env.MEDIA_REQUIRED_CAPABILITIES.split(',').map(s => s.trim()).filter(Boolean)
    if (required.some(key => !Object.hasOwn(capabilities,key))) throw new Error('Invalid MEDIA_REQUIRED_CAPABILITIES')
    config.requiredCapabilities = Object.freeze([...new Set(required)])
  }
  if (env.MEDIA_RECOVERY_HOLD !== undefined) {
    if (!['true','false'].includes(env.MEDIA_RECOVERY_HOLD)) throw new Error('Invalid MEDIA_RECOVERY_HOLD')
    config.recoveryHold = env.MEDIA_RECOVERY_HOLD === 'true'
  }
  for (const [name,service,factory] of [['createAI','AI',createDeepSeekClient],['createASR','ASR',createDoubaoAsr]]) {
    if (!capabilities[service.toLowerCase()]) continue
    const isolated = { ['MEDIA_'+service+'_API_KEY']:env['MEDIA_'+service+'_API_KEY'],['MEDIA_'+service+'_ENABLED']:'true' }
    Object.defineProperty(config,name,{ value:options => factory({ ...options,env:isolated }) })
  }
  if (storage) {
    const endpoint = validateCosEndpoint({ bucket,region,endpoint:env.MEDIA_STORAGE_ENDPOINT })
    const secretId = env.MEDIA_STORAGE_ACCESS_KEY, secretKey = env.MEDIA_STORAGE_SECRET_KEY
    Object.defineProperty(config,'createStorage',{ value:() =>
      createTencentCosAdapter({ enabled:true,bucket,region,endpoint,secretId,secretKey }) })
  }
  for (const [key, suffix] of Object.entries({ dbPath: 'DB_PATH', stateDir: 'STATE_DIR', workRoot: 'WORK_ROOT',
    feishuSpaceId: 'FEISHU_SPACE_ID', feishuParentNodeToken: 'FEISHU_PARENT_NODE_TOKEN',
    apiAuthorityFile: 'API_AUTHORITY_FILE', workerAuthorityFile: 'WORKER_AUTHORITY_FILE',
    authorityUrl: 'AUTHORITY_URL', sessionCheckUrl: 'SESSION_CHECK_URL', officeOrigin: 'OFFICE_ORIGIN', publicOrigin: 'PUBLIC_ORIGIN' })) {
    const value = env['MEDIA_' + suffix]
    if (!value) continue
    if (key === 'authorityUrl' || key === 'sessionCheckUrl' || key === 'officeOrigin' || key === 'publicOrigin') {
      const url = URL.parse(value)
      if (!url || url.username || url.password || url.hash || url.search
        || !(url.protocol === 'https:' || url.protocol === 'http:' && url.hostname === '127.0.0.1')
        || (key === 'officeOrigin' || key === 'publicOrigin') && url.origin !== value) throw new Error('Invalid MEDIA_' + suffix)
    }
    config[key] = key === 'feishuSpaceId' ? spaceId(value) : value
  }
  if (env.MEDIA_AUTO_PROVISION_DEFAULTS !== undefined) {
    if (!['true', 'false'].includes(env.MEDIA_AUTO_PROVISION_DEFAULTS)) throw new Error('Invalid MEDIA_AUTO_PROVISION_DEFAULTS')
    config.autoProvisionDefaults = env.MEDIA_AUTO_PROVISION_DEFAULTS === 'true'
  }
  if (env.MEDIA_DEFAULT_PROJECT_ID) config.defaultProjectId = env.MEDIA_DEFAULT_PROJECT_ID
  if (env.MEDIA_DEFAULT_BUSINESS_LINE) config.defaultBusinessLine = env.MEDIA_DEFAULT_BUSINESS_LINE
  if (env.MEDIA_DEFAULT_ACCOUNT_ID) config.defaultAccountId = env.MEDIA_DEFAULT_ACCOUNT_ID
  if (env.MEDIA_SESSION_TTL_MS !== undefined) {
    const ttl = Number(env.MEDIA_SESSION_TTL_MS)
    if (!Number.isSafeInteger(ttl) || ttl < 60_000 || ttl > 24 * 60 * 60 * 1000) throw new Error('Invalid MEDIA_SESSION_TTL_MS')
    config.sessionTtlMs = ttl
  }
  for (const [key, suffix] of [['trustedExchangeKeys','EXCHANGE'], ['trustedEventKeys','EVENT']]) {
    const raw = env['MEDIA_TRUSTED_' + suffix + '_KEYS_JSON']
    if (raw) {
      try {
        const keys = JSON.parse(raw)
        if (!keys || Array.isArray(keys) || typeof keys !== 'object'
          || Object.values(keys).some(k => typeof k !== 'string')) throw new Error()
        config[key] = Object.freeze(keys)
      } catch { throw new Error('Invalid trusted keys') }
    }
  }
  if (config.apiAuthorityFile && config.workerAuthorityFile) throw new Error('Configure only this service identity')
  const enabled = env.MEDIA_API_CREDENTIALS_ENABLED ?? 'false'
  if (!['true','false'].includes(enabled) || config.workerAuthorityFile &&
      Object.keys(env).some(k=>k.startsWith('MEDIA_API_CREDENTIAL'))) throw new Error('Invalid credential configuration')
  if (enabled==='true') {
    const version = env.MEDIA_API_CREDENTIAL_KEY_VERSION,file = env.MEDIA_API_CREDENTIAL_KEY_FILE
    const history = env.MEDIA_API_CREDENTIAL_HISTORY_JSON || '[]'
    config.credentialsEnabled = true
    Object.defineProperty(config,'readCredentialKeys',{value:()=>loadKeys({version,file},history,config.apiAuthorityFile)})
  }
  return Object.freeze(config)
}

// Files contain exactly 32 binary bytes. Only the API can open this key ring.
// No file names, versions or OS errors cross the configuration boundary.
function loadKeys(primary,history,authority) {
  const keys = new Map()
  function ensure(ok) { if (!ok) throw Error() }
  try {
    const prior = JSON.parse(history)
    ensure(Array.isArray(prior) && prior.length<=16)
    for (const entry of [primary,...prior]) {
      const {version,file} = entry
      ensure(Object.keys(entry).length===2 && identifier(version) && !keys.has(version) &&
        isAbsolute(file) && realpathSync(file)===resolve(file) && file!==authority &&
        !/(^|[\\/])dsh-sales([\\/]|$)|\.auth$/i.test(file) && lstatSync(file).isFile())
      const fd = openSync(file,constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
      try {
        const info = fstatSync(fd)
        ensure(info.isFile() && info.nlink===1 && info.size===32 && (process.platform==='win32' ||
          info.uid===process.getuid() && [0o400,0o600].includes(info.mode & 0o7777)))
        const bytes = readFileSync(fd)
        ensure(bytes.length===32 && bytes.some(b=>b!==0) && ![...keys.values()].some(key=>key.equals(bytes)))
        keys.set(version,bytes)
      } finally { closeSync(fd) }
    }
    return {credentialKeys:keys,credentialKeyVersion:primary.version}
  } catch {
    for (const key of keys.values()) key.fill(0)
    throw new Error('CREDENTIAL_UNAVAILABLE')
  }
}
