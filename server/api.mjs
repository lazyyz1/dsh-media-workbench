import { createServer } from 'node:http'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { loadConfig } from './config.mjs'

export function createMediaApiServer(config = loadConfig()) {
  const { host, port } = loadConfig({ MEDIA_HOST: config.host, MEDIA_PORT: config.port })
  const capabilities = Object.fromEntries(['storage', 'asr', 'ai', 'feishu']
    .map(key => [key, config.capabilities?.[key] === true]))
  const server = createServer((req, res) => {
    const path = req.url.split('?')[0]
    function send(status, data) {
      res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
      res.end(JSON.stringify(data))
    }
    if (req.method === 'GET' && (path === '/healthz' || path === '/readyz'))
      return send(200, { service: 'media-api', status: path === '/healthz' ? 'ok' : 'ready',
        mode: 'skeleton', capabilities })
    // No session verifier or service credential verifier exists in Batch 0.
    if (/^\/media\/api\/v1(?:\/|$)/.test(path)) return send(401, { error: 'verified_session_required' })
    if (/^\/internal\/media\/v1(?:\/|$)/.test(path)) return send(401, { error: 'service_auth_required' })
    return send(404, { error: 'not_found' })
  })
  server.start = () => server.listen(port, host)
  return server
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const server = createMediaApiServer()
  server.start().once('listening', () => console.log('Media API listening on loopback', server.address().port))
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => server.close())
}
