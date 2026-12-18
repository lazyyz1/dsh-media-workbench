import type { Channel } from './model'
// Only explicit user actions may navigate to a shared folder. Never fetch it to generate previews.
export function safeCloudUrl(raw?: string): string {
  const s = raw?.trim() || ''
  if (!/^https:\/\/[^/]/i.test(s) || /[\x00-\x20\x7f\\]/.test(s)) return ''
  try {
    const u = new URL(s)
    return u.protocol === 'https:' && !u.username && !u.password && u.hostname ? u.href : ''
  } catch {
    return ''
  }
}
export function demoCloudUrl(url?: string): boolean {
  const link = safeCloudUrl(url)
  return !!link && /(^|\.)(invalid|example|example\.(com|net|org))\.?$/i.test(new URL(link).hostname)
}
export function cloudExample(type: 'raw' | 'review' | 'boss', token: string) {
  return 'https://drive.example.invalid/' + type + '/' + encodeURIComponent(token)
}
export function playableUrl(raw?: string, share?: string) {
  const link = safeCloudUrl(raw)
  if (!link || demoCloudUrl(link)) return ''
  const u = new URL(link)
  if (safeCloudUrl(share).split('#')[0] === link.split('#')[0]) return ''
  if (
    /^(pan\.baidu\.com|pan\.quark\.cn|drive\.google\.com|www\.alipan\.com|www\.aliyundrive\.com|pan\.xunlei\.com|www\.123pan\.com)$/i.test(
      u.hostname,
    ) ||
    /\.(feishu\.cn|larksuite\.com)$/i.test(u.hostname) ||
    (/^\/(?:s|share|sharing|folder|folders)\/[^/]+\/?$/i.test(u.pathname) &&
      !/\.(mp4|webm|mov|m4v)$/i.test(u.pathname)) ||
    /\.(html?|pdf|docx?|xlsx?)$/i.test(u.pathname)
  )
    return ''
  return link
}

export function extract(raw: string) {
  if ((raw.match(/[a-z][\w+.-]*:\/\//gi) || []).length !== 1) return ''
  return safeCloudUrl(
    raw.match(/https:\/\/[^\s<>"'“”《》【】。，、！？；（）|]+/i)?.[0].replace(/[),.!\]：;]+$/, ''),
  )
}
export function parsePost(s: string) {
  const links = s.match(/https?:\/\//gi)
  if (!links || links.length !== 1) return
  const url = extract(s)
  if (!url) return
  const u = new URL(url),
    h = u.hostname
  if (u.port) return
  let key = '',
    platform: Channel
  const parts = u.pathname.split('/').filter(Boolean)
  if (h === 'weixin.qq.com' || h === 'channels.weixin.qq.com' || h === 'www.weixin.qq.com') {
    if (parts.length !== 2 || parts[0] !== 'sph' || !parts[1]) return
    platform = '视频号'
    key = parts[1]
  } else if (h === 'v.douyin.com' && parts.length === 1) {
    platform = '抖音'
    key = 'short-' + parts[0]
  } else if (['douyin.com', 'www.douyin.com', 'www.iesdouyin.com', 'm.douyin.com'].includes(h)) {
    const id = u.pathname.match(/^\/(?:share\/)?(?:video|note)\/(\d+)\/?$/)?.[1]
    if (!id) return
    platform = '抖音'
    key = id
  } else return
  if (!/^[A-Za-z0-9_~-]+$/.test(key)) return
  const title =
    s.match(/[《「“]([^》」”]{1,128})[》」”]/)?.[1] ||
    s.match(/【[^】]+的作品】\s*([^#\n]{2,128}?)(?:https?:|#|$)/)?.[1]?.trim() ||
    ''
  return { platform, key: platform + ':' + key, title, url: u.origin + u.pathname }
}

export function parseRawShare(text: string) {
  const url = extract(text)
  if (!url || !new URL(url).hostname.includes('.')) return
  const code = text.match(/(?:提取码|取件码|访问码|密码)[：: ]*([a-zA-Z0-9]{3,10})/)?.[1]
  return { url, code }
}
