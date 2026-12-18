import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { name, pluginMeta, apply } from 'dsh-media-workbench'
import { navigation } from '../plugin/client/index.mjs'
import { manifest } from '../plugin/navigation/manifest.mjs'

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8')

test('插件包、Cordis 补丁和导航入口同源', () => {
  const pkg = JSON.parse(read('package.json'))
  assert.equal(pkg.name, 'dsh-media-workbench')
  assert.equal(pkg.version, '0.2.0')
  assert.equal(pkg.private, true)
  assert.equal(pkg.type, 'module')
  assert.equal(pkg.engines.node, '>=24.0.0')
  assert.deepEqual(pkg.exports, { '.': './index.mjs', './package.json': './package.json' })
  assert.equal(pkg.dsh.bundle.patch, './cordis.patch.yml')
  assert.match(read(pkg.dsh.bundle.patch), /- insert:\s+- id: media\s+name: dsh-media-workbench\s*$/)
  assert.equal(name, 'media-workbench-entry')
  assert.equal(pluginMeta, manifest)
  assert.equal(navigation, manifest)
  assert.equal(manifest.id, 'media')
  assert.equal(manifest.entry, '/media')
  assert.equal(manifest.runtime, 'external-web')
  assert.equal(manifest.roles, undefined)
  assert.deepEqual(manifest.accessRoles, ['member', 'access_admin', 'board_reader'])
  assert.deepEqual(manifest.domainRoles, ['boss', 'ops', 'shooter', 'editor', 'media_buyer', 'admin', 'acting_reviewer'])
  assert.deepEqual(manifest.offboard, ['revoke-session'])
  for (const roles of [manifest.accessRoles, manifest.domainRoles]) assert.throws(() => roles.push('demo'), TypeError)
  assert.equal(apply({}, {}), manifest)
  assert.equal(pkg.dependencies, undefined)
  assert.equal(pkg.devDependencies, undefined)
})

test('API 与 Worker 单独启动且均受 systemd 资源约束', () => {
  for (const [name, path] of [['api', 'server/api.mjs'], ['worker', 'worker/index.mjs']]) {
    const unit = read('deploy/linux/dsh-media-' + name + '.service').split(/\r?\n/)
    for (const line of ['Nice=15', 'CPUQuota=100%', 'MemoryHigh=1G', 'MemoryMax=1536M', 'IOWeight=20',
      'PrivateTmp=true', 'ProtectSystem=strict', 'ProtectHome=true', 'NoNewPrivileges=true', 'UMask=0077',
      'StateDirectory=dsh-media', 'StateDirectoryMode=0700', 'CacheDirectory=dsh-media', 'CacheDirectoryMode=0700',
      'ReadWritePaths=/var/lib/dsh-media /var/cache/dsh-media', 'ExecStart=/usr/bin/node /opt/dsh-media-workbench/' + path])
      assert.ok(unit.includes(line), line)
  }
})

test('公网仅经办公网关，探针和内部接口不可达，剥离身份头', () => {
  const caddy = read('deploy/caddy/media.Caddyfile.example')
  assert.match(caddy, /@mediaPrivate path \/internal\/media \/internal\/media\/\* \/healthz \/readyz\s+respond @mediaPrivate 404/)
  assert.match(caddy, /@mediaPublic path \/media \/media\/\*\s+reverse_proxy @mediaPublic 127\.0\.0\.1:3083/)
  assert.doesNotMatch(caddy, /3460/)
  for (const header of ['Forwarded','X-Forwarded-*','X-Media-*','X-Office-Identity','X-Service-Token',
    'X-User-Id','X-Role','X-Employment-Epoch']) assert.ok(caddy.includes('header_up -' + header))
})
