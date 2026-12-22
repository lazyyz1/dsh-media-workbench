// A password input may remove line breaks. Recognize only an entire known
// share footer after a complete code, never truncate an arbitrary suffix.
const baiduFooter = /([a-z0-9]{4})\s*--来自百度网盘(?:客户端|(?:超级会员[vV][1-9]\d?)?的分享)\s*$/iu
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
    const surrounding = text.replace(raw, ' ')
    const prose = url.hostname==='pan.baidu.com' ? surrounding.replace(baiduFooter,'$1') : surrounding
    for (const match of prose.matchAll(label)) codes.add(match[1])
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
    .replace(/\bpass\s*[:=]\s*\S+/gi, '[redacted]')
    .replace(/(?:提取码|取件码|访问码|密码|口令)\s*[:=]?\s*\S*/gi, '[redacted]')
}

// Handoffs are a narrower protocol than manuscript/legacy link recognition.
// Check the original ASCII authority/path before URL can erase a port or dot segment.
const handoffLabel = /(?:提取码|取件码|访问码|密码|口令|\b(?:pwd|password|passcode|access_code|code)\b)/i
const tracking = {from:/^[a-z0-9]{1,32}$/i,shfl:/^shareset$/}
export function parseHandoffLink(text,{offline=false}={}) {
  function requireValid(ok) {
    if (!ok) throw new Error('INVALID_SHARE')
  }
  requireValid(typeof text==='string' && text.length<=8192 && text.isWellFormed() &&
    !/[\p{Cf}\p{Zl}\p{Zp}\x00-\x09\x0b\x0c\x0e-\x1f\x7f-\x9f\\]/u.test(text) &&
    text.match(/:\/\//g)?.length===1)
  const parts = /^(.*?)(https:\/\/)(.*)$/is.exec(text.trim())
  requireValid(parts && !/[\w+.:/-]$/.test(parts[1]) && !handoffLabel.test(parts[1]))
  const tail = parts[3].split(/(?=[\s，。；、！？）】》”]|提取码|取件码|访问码|密码|口令)/u,1)[0]
  const match = /^([a-z0-9.]+)(\/[a-z0-9_/-]+)(?:\?([^#]+))?(?:#([^#]+))?$/i.exec(tail)
  requireValid(match)
  const [,authority,path,query,fragment] = match
  const host = authority.toLowerCase()
  const baidu = host==='pan.baidu.com'
  const fixture = offline===true && host==='example.invalid'
  const wap = baidu && path==='/wap/init'
  requireValid((baidu || fixture || ['www.alipan.com','www.aliyundrive.com'].includes(host)) &&
    (wap || /^\/s\/[\w-]{1,256}$/.test(path) || fixture && /^\/[\w-]{1,256}$/.test(path)))
  const codes = new Set()
  function add(code) {
    requireValid((baidu ? /^[a-z0-9]{4}$/i : /^[a-z0-9_-]{3,12}$/i).test(code))
    codes.add(code)
    requireValid(codes.size===1)
  }
  let surl
  const keys = new Set()
  for (const pair of query?.split('&') ?? []) {
    const param = /^([a-z_]+)=([\w-]+)$/i.exec(pair)
    requireValid(param)
    const [,name,value] = param
    const key = codeKey.test(name) ? 'pwd' : name
    requireValid(!keys.has(key))
    keys.add(key)
    if (key==='pwd') add(value)
    else if (key==='surl' && wap && value.length<=256) surl=value
    else requireValid(baidu && Object.hasOwn(tracking,key) && tracking[key].test(value))
  }
  requireValid(wap===!!surl)
  if (fragment) {
    const m = /^(?:([a-z_]+)=)?([\w-]+)$/i.exec(fragment)
    requireValid(m && (!m[1] || codeKey.test(m[1])))
    add(m[2])
  }
  let suffix = parts[3].slice(tail.length).replace(/^[\s，。；、！？）】》”]+/u,'')
  if (suffix) {
    const tag = handoffLabel.exec(suffix)
    requireValid(tag?.index===0)
    suffix = suffix.slice(tag[0].length).replace(/^\s*[:：=]?\s*/,'')
    if (baidu) suffix = suffix.replace(baiduFooter,'$1')
    add(suffix.replace(/[，。；）】》”]$/u,'').trim())
  }
  const cleanUrl = 'https://'+host+path+(wap ? '?surl='+surl : '')
  const [passcode=null] = codes
  requireValid(new URL(cleanUrl).href===cleanUrl && (!passcode || !cleanUrl.includes(passcode)))
  return {cleanUrl,passcode}
}
