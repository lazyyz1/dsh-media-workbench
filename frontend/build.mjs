// The three style sheets keep the exact order of frontend-2026-12-18.
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import { build } from 'esbuild'

const here = fileURLToPath(new URL('.', import.meta.url))
const target = here + 'dist/live/'
mkdirSync(target, { recursive: true })
const read = file => readFileSync(resolve(here, file), 'utf8')
const compiled = await build({
  absWorkingDir: here,
  entryPoints: ['main.jsx'],
  bundle: true,
  jsx: 'automatic',
  minify: true,
  charset: 'utf8',
  write: false,
  metafile: true,
  platform: 'browser',
  format: 'esm',
  target: 'es2022',
  outfile: 'live.js',
  define: { 'process.env.NODE_ENV': '"production"' },
})
const sources = Object.keys(compiled.metafile.inputs).filter(entry => !entry.includes('node_modules'))
for (const entry of sources) {
  if (/^\.\.\/web\//.test(entry)) throw Error('Forbidden legacy web/ import in bundle: ' + entry)
  const bad = /(?:localStorage|sessionStorage|indexedDB|getDisplayMedia|onnxruntime|innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\s*\(|dangerouslySetInnerHTML|document\.cookie|[a-z]+_secret)/i.exec(read(entry))
  if (bad) throw Error(entry + ' uses forbidden API ' + bad[0])
}
const emitted = {}
const emit = (name, data) => {
  const buf = Buffer.from(data, 'utf8')
  writeFileSync(target + name, buf)
  if (['workbench.js', 'production.css', 'ops.css', 'common.css'].includes(name)) {
    emitted[name] = { bytes: buf.length, sha256: createHash('sha256').update(buf).digest('hex') }
  }
}
for (const asset of compiled.outputFiles) emit(asset.path.endsWith('.js') ? 'workbench.js' : 'production.css', asset.text)
emit('ops.css', ['style.css', 'journey.css', 'purpose.css', 'operations.css'].map(read).join('\n'))
emit('common.css', ['media-ui.css', 'studio.css', 'role-flow.css', 'shared-plan.css', 'creative-lab.css', 'dossier/dossier.css', 'dossier/relaunch.css', 'connection.css'].map(read).join('\n'))
const rootPkg = JSON.parse(readFileSync(resolve(here, '../package.json'), 'utf8'))
let commit = 'unknown'
try { commit = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: resolve(here, '..'), encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() } catch {}
writeFileSync(target + 'release-manifest.json', JSON.stringify({
  version: rootPkg.version,
  commit,
  builtAt: new Date().toISOString(),
  assets: emitted,
}, null, 2) + '\n')
if (process.argv.includes('--inputs')) emit('inputs.json', JSON.stringify(sources, null, 2))
console.log('Original workbench', compiled.outputFiles.map(f => f.contents.length), 'bytes')
