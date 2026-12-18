// 整屏截图里海豚详情以右侧白色抽屉显示，左侧列表有半透明深色遮罩。
// 只在出现清晰的连续明暗边界时缩小识别区域，避免把列表汇总看成这条素材。
export function detailEdge(data, width, height) {
  let best = 0,
    score = 0.66
  const col = (x) => {
    let hits = 0,
      tested = 0
    for (let y = Math.floor(height * 0.13); y < height * 0.92; y += 2) {
      const i = (y * width + x) * 4
      const lum = (data[i] + data[i + 1] + data[i + 2]) / 3
      if (lum > 219) hits++
      tested++
    }
    return hits / tested
  }
  const cols = Array.from({ length: width }, (_, x) => col(x))
  for (let x = Math.floor(width * 0.24); x < width * 0.84; x++) {
    let diff = 0
    for (let d = 2; d <= 12; d++) diff += cols[x + d] - cols[x - d]
    diff /= 11
    if (diff > score && cols.slice(x + 14, x + 60).filter((n) => n > 0.63).length > 30) {
      score = diff
      best = x
    }
  }
  return best
}
export async function scanCapture(f, paid) {
  if (!paid) return reader.scan(f)
  const bitmap = await createImageBitmap(f)
  try {
    const w = bitmap.width,
      h = bitmap.height
    if (w * h > 48000000) throw Error('图片尺寸过大')
    const c = document.createElement('canvas'),
      ctx = c.getContext('2d', { willReadFrequently: true })
    let edge = 0
    if (w >= 1100 && w > h) {
      c.width = 500
      c.height = Math.round((h * 500) / w)
      ctx.drawImage(bitmap, 0, 0, c.width, c.height)
      edge = detailEdge(ctx.getImageData(0, 0, c.width, c.height).data, c.width, c.height)
    }
    if (!edge && w < 1100 && w / h < 0.58) return reader.scan(f)
    const x = Math.max(0, Math.floor((w * edge) / 500) - 2)
    const scale = Math.min(2, Math.max(1.15, 1330 / (w - x)), 2260 / Math.max(w - x, h))
    c.width = Math.round((w - x) * scale)
    c.height = Math.round(h * scale)
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(bitmap, x, 0, w - x, h, 0, 0, c.width, c.height)
    window.enableOfflineOcr()
    const words = await window.xsjReader.read(ctx.getImageData(0, 0, c.width, c.height))
    const sha = await crypto.subtle.digest('SHA-256', await f.arrayBuffer())
    return {
      words,
      hash: Array.from(new Uint8Array(sha), (n) => n.toString(16).padStart(2, '0')).join(''),
      edge,
    }
  } finally {
    bitmap.close()
  }
}
