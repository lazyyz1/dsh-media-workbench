import { readFileSync } from 'node:fs'

const assets = new Map(['app.mjs','api-client.mjs','ui.mjs','uploader.mjs','player.mjs','styles.css',
  'pages/schedule.mjs','pages/studio.mjs','pages/ads.mjs','pages/rules.mjs']
  .map(name => ['/media/assets/'+name,'../web/'+name]))
assets.set('/media/assets/shared/transcript.mjs','../shared/parsers/transcript-text.mjs')

export function webAsset(path) {
  if (assets.has(path)) return assets.get(path)
  if (/^\/media(?:\/[a-zA-Z0-9_-]+)*\/?$/.test(path) &&
      !/^\/media\/(?:api|assets|internal|healthz|readyz)(?:\/|$)/i.test(path)) return '../web/index.html'
}

export function serveAsset(res,file) {
  const body = readFileSync(new URL(file,import.meta.url))
  const type = file.endsWith('.html') ? 'text/html' : file.endsWith('.css') ? 'text/css' : 'text/javascript'
  res.writeHead(200,{'content-type':type+'; charset=utf-8','cache-control':'no-store',
    'x-content-type-options':'nosniff','referrer-policy':'no-referrer','x-dns-prefetch-control':'off',
    'content-security-policy':"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; media-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"})
  res.end(body)
}
