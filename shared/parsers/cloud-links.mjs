const codeKey = /^(?:pwd|pass(?:word|code)?|code|access_code|提取码|取件码|访问码|密码)$/i
const label = /(?:提取码|取件码|访问码|密码|口令|\b(?:pwd|password|passcode|access_code|code)\b)\s*[:：=]?\s*([a-z0-9_-]+)/gi
const cloudHosts = new Set([
  'pan.baidu.com', 'pan.quark.cn', 'drive.google.com', 'www.alipan.com',
  'www.aliyundrive.com', 'pan.xunlei.com', 'www.123pan.com', 'www.123pan.cn',
  'drive.weixin.qq.com', 'cloud.189.cn', 'example.invalid',
])

export function classifyLink(host, path) {
  if (['weixin.qq.com', 'channels.weixin.qq.com', 'www.weixin.qq.com'].includes(host)
      && /^\/sph\/[\w~-]+\/?$/.test(path)) return { platform: 'wechat_channels', kind: 'post' }
  if ((host === 'v.douyin.com' && /^\/[\w~-]+\/?$/.test(path))
      || (['douyin.com', 'www.douyin.com', 'www.iesdouyin.com', 'm.douyin.com'].includes(host)
        && /^\/(?:share\/)?(?:video|note)\/\d+\/?$/.test(path))) return { platform: 'douyin', kind: 'post' }
  if (cloudHosts.has(host) && path !== '/') return { platform: 'cloud', kind: 'share' }
  return { platform: 'unknown', kind: 'unknown' }
}

// Only parse. Never dereference, preview or log an incoming URL.
export function parseCloudLink(text) {
  if (typeof text !== 'string' || text.length > 8192 || text.match(/[a-z][\w+.-]*:\/\//gi)?.length !== 1)
    throw new Error('Expected one HTTPS link')
  const raw = text.match(/https:\/\/[^\s<>"'“”《》【】。，、！？；（）|]+/i)?.[0]
    .split(/(?<![?&])(?=提取码|取件码|访问码|密码|口令)/)[0].replace(/[),.!\]：;]+$/, '')
  const url = raw && URL.parse(raw)
  if (!url || /[\x00-\x20\x7f\\]/.test(raw) || /^https:\/\/\//i.test(raw)
      || url.username || url.password || url.port || !url.hostname.includes('.')) throw new Error('Unsafe link')
  const result = classifyLink(url.hostname, url.pathname)
  const codes = new Set()
  if (result.kind === 'post') {
    url.search = ''
    url.hash = ''
  } else {
    for (const match of text.replace(raw, ' ').matchAll(label)) codes.add(match[1])
    for (const [key, value] of [...url.searchParams]) {
      if (codeKey.test(key)) {
        codes.add(value)
        url.searchParams.delete(key)
      }
    }
    if (url.hash) {
      const hash = decodeURIComponent(url.hash.slice(1))
      const explicit = [...hash.matchAll(label)]
      if (explicit.length) for (const m of explicit) codes.add(m[1])
      else if (/^[\w-]{3,12}$/.test(hash)) codes.add(hash)
      else throw new Error('Unsupported link fragment')
      url.hash = ''
    }
  }
  const [passcode = null] = codes
  if (codes.size > 1 || (passcode !== null && !/^[a-z0-9_-]{3,12}$/i.test(passcode)))
    throw new Error('Invalid or conflicting passcode')
  return { cleanUrl: url.href, passcode, ...result }
}

export function redactPasscodeText(text) {
  return text.normalize('NFKC').replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/https?:\/\/[^\s，。；]+/gi, '[link]')
    .replace(label, '[redacted]')
    .replace(/(?:提取码|取件码|访问码|密码|口令)\s*[:=]?\s*\S*/gi, '[redacted]')
}
