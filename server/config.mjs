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
  return Object.freeze({ host, port, capabilities })
}
