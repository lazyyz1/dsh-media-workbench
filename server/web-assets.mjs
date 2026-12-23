import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

// Production exposes ONLY the single official workbench shell and its 4 built assets.
export const REQUIRED_LIVE_ASSETS = Object.freeze(['workbench.js', 'production.css', 'ops.css', 'common.css'])
const assets = new Map()
for (const asset of REQUIRED_LIVE_ASSETS) {
  assets.set('/media/assets/original/' + asset, '../frontend/dist/live/' + asset)
}

export function verifyLiveAssets() {
  try {
    const html = readFileSync(new URL('../frontend/index.html', import.meta.url))
    if (!html.length) return { ok: false, reason: 'EMPTY_INDEX_HTML' }
    const manifest = JSON.parse(readFileSync(new URL('../frontend/dist/live/release-manifest.json', import.meta.url), 'utf8'))
    if (!manifest || typeof manifest.version !== 'string' || !manifest.assets) {
      return { ok: false, reason: 'INVALID_MANIFEST' }
    }
    for (const name of REQUIRED_LIVE_ASSETS) {
      const entry = manifest.assets[name]
      if (!entry || !Number.isSafeInteger(entry.bytes) || entry.bytes <= 0 || !/^[0-9a-f]{64}$/.test(entry.sha256)) {
        return { ok: false, reason: 'MANIFEST_ENTRY_INVALID:' + name }
      }
      const data = readFileSync(new URL('../frontend/dist/live/' + name, import.meta.url))
      const actual = createHash('sha256').update(data).digest('hex')
      if (data.length !== entry.bytes || actual !== entry.sha256) {
        return { ok: false, reason: 'ASSET_DIGEST_MISMATCH:' + name }
      }
    }
    return { ok: true, version: manifest.version, commit: manifest.commit }
  } catch (err) {
    return { ok: false, reason: err?.code || 'ASSETS_MISSING' }
  }
}

export function webAsset(path) {
  if (assets.has(path)) return assets.get(path)
  if (/^\/media(?:\/[a-zA-Z0-9_-]+)*\/?$/.test(path) &&
      !/^\/media\/(?:api|assets|internal|healthz|readyz)(?:\/|$)/i.test(path)) return '../frontend/index.html'
}

export function serveAsset(res, file, { csrf, officeOrigin } = {}) {
  let body = readFileSync(new URL(file, import.meta.url))
  const type = file.endsWith('.html') ? 'text/html' : file.endsWith('.css') ? 'text/css' : 'text/javascript'
  if (file.endsWith('.html') && csrf) {
    let html = body.toString('utf8').replace('__MEDIA_CSRF_TOKEN__', csrf)
    if (officeOrigin) {
      html = html.replace('</head>', `<meta name="office-origin" content="${officeOrigin}"></head>`)
    }
    body = Buffer.from(html, 'utf8')
  }
  res.writeHead(200, {
    'content-type': type + '; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    'x-dns-prefetch-control': 'off',
    ...(csrf ? { 'x-csrf-token': csrf } : {}),
    'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; media-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  })
  res.end(body)
}
