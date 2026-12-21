import { spaceId } from './feishu/kb-targets.mjs'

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
  const capabilities = Object.freeze({
    storage: configured('STORAGE', 'STORAGE_ACCESS_KEY', 'STORAGE_SECRET_KEY'),
    asr: configured('ASR', 'ASR_API_KEY'),
    ai: configured('AI', 'AI_API_KEY'),
    feishu: configured('FEISHU', 'FEISHU_APP_ID', 'FEISHU_APP_SECRET'),
  })
  const config = { host, port, capabilities }
  for (const [key, suffix] of Object.entries({ dbPath: 'DB_PATH', stateDir: 'STATE_DIR',
    feishuSpaceId: 'FEISHU_SPACE_ID', feishuParentNodeToken: 'FEISHU_PARENT_NODE_TOKEN',
    apiAuthorityFile: 'API_AUTHORITY_FILE', workerAuthorityFile: 'WORKER_AUTHORITY_FILE',
    authorityUrl: 'AUTHORITY_URL', officeOrigin: 'OFFICE_ORIGIN' })) {
    const value = env['MEDIA_' + suffix]
    if (!value) continue
    if (key === 'authorityUrl' || key === 'officeOrigin') {
      const url = URL.parse(value)
      if (!url || url.username || url.password || url.hash || url.search
        || !(url.protocol === 'https:' || url.protocol === 'http:' && url.hostname === '127.0.0.1')
        || key === 'officeOrigin' && url.origin !== value) throw new Error('Invalid MEDIA_' + suffix)
    }
    config[key] = key === 'feishuSpaceId' ? spaceId(value) : value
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
  return Object.freeze(config)
}
