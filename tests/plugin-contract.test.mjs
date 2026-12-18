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
  assert.deepEqual(manifest.roles, ['boss', 'ops', 'shooter', 'editor', 'media_buyer', 'admin'])
  assert.deepEqual(manifest.offboard, ['revoke-session'])
  assert.throws(() => manifest.roles.push('demo'), TypeError)
  assert.equal(apply({}, {}), manifest)
  assert.equal(pkg.dependencies, undefined)
  assert.equal(pkg.devDependencies, undefined)
})

test('API 与 Worker 单独启动且均受 systemd 资源约束', () => {
  for (const [name, path] of [['api', 'server/api.mjs'], ['worker', 'worker/index.mjs']]) {
    const unit = read('deploy/linux/dsh-media-' + name + '.service').split(/\r?\n/)
    for (const line of ['Nice=15', 'CPUQuota=100%', 'MemoryHigh=1G', 'MemoryMax=1536M', 'IOWeight=20',
      'PrivateTmp=true', 'ProtectSystem=strict', 'ExecStart=/usr/bin/node /opt/dsh-media-workbench/' + path])
      assert.ok(unit.includes(line), line)
  }
})
