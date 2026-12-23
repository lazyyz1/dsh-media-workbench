import { readFileSync } from 'node:fs'

// Production exposes ONLY the single official workbench shell and its 4 built assets.
const assets = new Map()
for (const asset of ['workbench.js', 'production.css', 'ops.css', 'common.css']) {
  assets.set('/media/assets/original/' + asset, '../frontend/dist/live/' + asset)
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
