import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { webAsset } from '../server/web-assets.mjs'

let count = 0
const forbidden = /localStorage|sessionStorage|indexedDB|getDisplayMedia|\bonnx|\bocr\b|tesseract|html2canvas|captureStream|innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\s*\(|(?:mock|switch|demo|simulate|fake)[_-]?(?:role|identity|user)|role[_-]?(?:switch|selector)|角色切换|模拟身份|Bearer\s|authorization|private[_-]?key|ed25519|secret[_-]?key|api[_-]?key|q-ak=/i
function inspect(path) {
  const source = readFileSync(path, 'utf8')
  const hit = forbidden.exec(source)
  if (hit) throw Error('Unsafe browser source in ' + path + ' at offset ' + hit.index)
}
function check(dir, browserSafe = false) {
  if (!existsSync(dir)) return
  for (const item of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, item.name)
    if (browserSafe && item.isSymbolicLink()) throw Error('Unexpected link: ' + path)
    if (item.isDirectory() && item.name !== 'node_modules' && item.name !== 'dist') check(path, browserSafe)
    else if (item.isFile()) {
      if (browserSafe && /\.(?:mjs|js|css)$/.test(path)) inspect(path)
      if (path.endsWith('.mjs') || path.endsWith('.cjs') || browserSafe && path.endsWith('.js')) syntax(path)
    }
  }
}
function syntax(file) {
  execFileSync(process.execPath, ['--check', file], { stdio: 'inherit', windowsHide: true })
  count++
}
syntax('index.mjs')
for (const dir of ['plugin', 'server', 'shared', 'scripts', 'tests', 'worker', 'desktop']) check(dir, false)
if (existsSync('browser-helper/reader.js')) syntax('browser-helper/reader.js')
check('frontend/lib', true)

// Build single official frontend and verify zero legacy web/ dependencies.
execFileSync(process.execPath, ['frontend/build.mjs', '--inputs'], { stdio: 'inherit', windowsHide: true })
const inputs = JSON.parse(readFileSync('frontend/dist/live/inputs.json', 'utf8'))
if (inputs.some(entry => /^\.\.\/web\//.test(entry))) throw Error('Legacy web/ dependency leaked into build')

const original = readFileSync('frontend/index.html', 'utf8')
if (/<script(?![^>]+src=)|unsafe-inline|unsafe-eval|\bon\w+=/i.test(original)) throw Error('Unsafe workbench shell')
const live = ['workbench.js', 'production.css', 'common.css', 'ops.css']
for (const file of live) {
  const path = '/media/assets/original/' + file
  const target = webAsset(path)
  if (!target || !original.includes(path) || !statSync(new URL(target, import.meta.url)).isFile()) {
    throw Error('Missing original asset ' + path)
  }
  const src = readFileSync(new URL(target, import.meta.url), 'utf8')
  if (/getDisplayMedia|indexedDB|localStorage|sessionStorage|enableOfflineOcr|onnxruntime|xsjReader|模拟身份|恢复演示数据/i.test(src)) {
    throw Error('Unsafe original asset ' + file)
  }
}
if (webAsset('/media/assets/app.mjs')) throw Error('Legacy web asset must not be exposed')
console.log('Syntax OK:', count, 'modules. Verified live assets:', live.length, 'Build inputs:', inputs.length)
