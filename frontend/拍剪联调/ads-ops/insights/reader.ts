import { type Film, type Field, type Values, names } from './insights'
type Word = { text: string; score: number; x: number; y: number; w: number; h: number }
declare global {
  interface Window {
    enableOfflineOcr?: () => void
    xsjReader?: { read: (p: ImageData) => Promise<Word[]>; dispose: () => void }
  }
}
function loadReader() {
  window.enableOfflineOcr?.()
  if (window.xsjReader) return Promise.resolve()
  throw Error('本次构建未包含 OCR 识别模型。可粘贴文字，或运行 npm run build:ocr 后重新打开。')
}
export async function scan(file: File) {
  const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer())))
    .map((n) => n.toString(16).padStart(2, '0'))
    .join('')
  const bmp = await createImageBitmap(file)
  const scale = Math.min(1800 / Math.max(bmp.width, bmp.height), 1.6, Math.max(1, 940 / bmp.width))
  const c = document.createElement('canvas')
  c.width = Math.round(bmp.width * scale)
  c.height = Math.round(bmp.height * scale)
  const ctx = c.getContext('2d')!
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, c.width, c.height)
  ctx.drawImage(bmp, 0, 0, c.width, c.height)
  bmp.close()
  await loadReader()
  const words = await window.xsjReader!.read(ctx.getImageData(0, 0, c.width, c.height))
  return { words, hash }
}
const keys: Record<Field, string[]> = {
  plays: ['视频播放量', '总播放量', '播放次数', '播放量', '播放数', '浏览量', '浏览数', '播放'],
  finishRate: ['视频完播率', '完播率', '完播比例'],
  hold3s: ['3秒留存率', '3s留存率', '3秒播放率', '3秒留存', '3s留存'],
  avgWatchSec: ['平均观看时长', '平均播放时长', '平均播放时间', '均播时长', '平均时长'],
  likes: ['点赞次数', '点赞量', '点赞数', '爱心赞数', '点赞', '喜欢', '获赞'],
  comments: ['评论次数', '评论数', '评论量', '评论'],
  shares: ['转发次数', '转发量', '转发数', '转发', '分享次数', '分享量', '分享数', '分享'],
  saves: ['收藏数', '收藏量', '收藏次数', '收藏'],
  newFollows: ['新增关注人数', '新增粉丝数', '新增关注', '新增粉丝', '涨粉量', '涨粉数', '涨粉', '关注数'],
}
const norm = (s: string) =>
  s
    .normalize('NFKC')
    .replace(/[\s:：,，]/g, '')
    .toLowerCase()
export function textWords(raw: string) {
  const list = Object.values(keys)
    .flat()
    .sort((a, b) => b.length - a.length)
  const lines = raw
    .replace(new RegExp('(' + list.join('|') + ')(?![a-z])', 'gi'), '\n$1')
    .split(/[\r\n]+/)
    .filter(Boolean)
  return lines.map((text, i) => ({ text, score: 1, x: 0, y: i * 40, w: 70, h: 24 }))
}
function label(text: string) {
  const t = norm(text)
  for (const field of names) {
    const name = keys[field].find((k) => t.startsWith(k))
    if (name) return { field, tail: t.slice(name.length).replace(/^\(.*?\)/, '') }
  }
}
function number(s: string, f: Field) {
  const v = norm(s)
  if (f === 'avgWatchSec' && /^\d+分\d+秒/.test(v))
    return +v.split('分')[0] * 60 + parseFloat(v.split('分')[1])
  if (f === 'avgWatchSec' && /^\d+:\d+/.test(s.trim())) {
    const a = s.trim().split(':')
    return Number(a[0]) * 60 + parseFloat(a[1])
  }
  const parts = v.match(/^(\d+\.?\d*)(万|亿|w|k)?(%|次|个|人|s|秒)?$/)
  if (!parts) return
  const n = parseFloat(parts[1]) * (parts[2] === '亿' ? 1e8 : parts[2] === 'k' ? 1000 : parts[2] ? 10000 : 1)
  if (f === 'hold3s' || f === 'finishRate') return n <= 100 ? n : undefined
  if (parts[3] === '%') return
  if (f !== 'avgWatchSec' && n % 1 !== 0 && !parts[2]) return
  return f === 'avgWatchSec' ? n : Math.round(n)
}
export function parse(words: Word[], films: Film[]) {
  const clean = words.filter((w) => w.text?.trim()).sort((a, b) => a.y - b.y || a.x - b.x)
  const tags = clean.flatMap((w) => {
    const tag = label(w.text)
    return tag ? [{ ...w, ...tag }] : []
  })
  const fields: Values = {},
    weak: Field[] = []
  const used = new Set<Word>()
  const numeric = clean.filter((w) => !label(w.text) && /^\d/.test(norm(w.text)))
  const candidates = tags.map((t) =>
    numeric
      .map((w) => {
        const h = Math.max(t.h, w.h, 12),
          dx = Math.min(Math.abs(w.x - t.x), Math.abs(w.x - w.w / 2 - t.x + t.w / 2)),
          dy = w.y - t.y
        const near = dx < Math.max(h * 2.4, t.w * 0.7) && Math.abs(dy) < h * 3.7 && Math.abs(dy) > h * 0.46
        const side = w.x > t.x && Math.abs(dy) < h * 0.5 && w.x - t.x < Math.max(t.w * 3, h * 14)
        const value = number(w.text, t.field)
        const unit = (t.field === 'hold3s' || t.field === 'finishRate') && !w.text.includes('%') ? 1 : 0
        return {
          w,
          value,
          score:
            value == null || (!near && !side)
              ? Infinity
              : near
                ? (dx * 1.5 + Math.abs(dy)) / h + unit
                : ((w.x - t.x) / h) * 0.35 + unit,
          dir: near ? (dy > 0 ? 'down' : 'up') : 'right',
        }
      })
      .filter((a) => isFinite(a.score))
      .sort((a, b) => a.score - b.score),
  )
  const dirs = candidates.flatMap((c) => (c[0] ? [c[0].dir] : []))
  const common = dirs.sort(
    (a, b) => dirs.filter((x) => x === b).length - dirs.filter((x) => x === a).length,
  )[0]
  tags.forEach((t, i) => {
    const v = number(t.tail, t.field)
    const c = candidates[i]
      .filter((q) => !used.has(q.w))
      .sort((a, b) => a.score + (a.dir === common ? 0 : 1.5) - b.score - (b.dir === common ? 0 : 1.5))[0]
    if (fields[t.field] != null) {
      if (!weak.includes(t.field)) weak.push(t.field)
      return
    }
    if (v != null) fields[t.field] = v
    else if (c) {
      fields[t.field] = c.value
      used.add(c.w)
    }
    if ((v != null || c) && (t.score < 0.84 || (v == null && (c.w.score < 0.84 || c.score > 3))))
      weak.push(t.field)
  })
  const text = clean.map((w) => w.text).join('\n')
  const noMark = (s: string) => norm(s).replace(/[^\p{L}\d]/gu, '')
  const all = noMark(text)
  const scored = films
    .map((v) => {
      const names = [v.title, v.release.actualTitle || '', v.release.title].filter(Boolean)
      const matched = names.some((str) => {
        const s = noMark(str)
        return s.length >= 3 && all.includes(s)
      })
      const score =
        (matched
          ? 10
          : names.some((s) => noMark(s).length >= 7 && all.includes(noMark(s).slice(0, 7)))
            ? 5
            : 0) +
        (all.includes(noMark(v.release.name)) ? 2 : 0) +
        (text.includes(v.channel) ? 1 : 0)
      return { v, score }
    })
    .sort((a, b) => b.score - a.score)
  const probable = scored[0]?.score >= 5 && scored[0]?.score !== scored[1]?.score ? scored[0]?.v.id : ''
  return { fields, weak, text, probable }
}
