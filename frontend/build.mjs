import * as fs from 'node:fs'
import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'
import * as es from 'esbuild'
import {generateMedia,makeData,markup} from './demo.mjs'
const here=fileURLToPath(new URL('.',import.meta.url))
const deps=here+'node_modules'
generateMedia()
const data=makeData()
const scanner=fs.readFileSync(here+'拍剪联调/ads-ops/insights/reader.ts','utf8').replaceAll('\r','')
const library=fs.existsSync(here+'dist/assets/screen-reader.js')?fs.readFileSync(here+'dist/assets/screen-reader.js','utf8'):''
const localReader = scanner.replace(/^import .*?\n/, '')
assert(!localReader.includes('s.src ='))
const compiled = es.buildSync({
  entryPoints: [here + 'main.jsx'],
  bundle: true,
  platform: 'browser',
  nodePaths: [deps],
  outfile: here + 'combined.js',
  write: false,
  jsx: 'automatic',
  minify: true,
  charset: 'utf8',
  define: { 'process.env.NODE_ENV': '"production"' },
  format: 'iife',
  alias: {},
}).outputFiles
const appJS = compiled.find((x) => x.path.endsWith('.js')).text
const prodCSS = compiled.find((x) => x.path.endsWith('.css')).text
assert(!/@import|url\(\s*['"]?(?!data:)/i.test(prodCSS))
const embeds=markup()
const rec = es.transformSync(
  "const names=['plays','finishRate','hold3s','avgWatchSec','likes','comments','shares','saves','newFollows'];\n" +
    localReader,
  { loader: 'ts', format: 'iife', globalName: 'reader', minify: true },
).code
const readOwn = (n) => fs.readFileSync(here + n, 'utf8')
const safe = (s) => s.replace(/<\/script/gi, '<\\/script')
import {frameSet,writeDossier} from './单片档案/export.mjs'
data.dzImages=frameSet()
writeDossier(es,deps)
const html = readOwn('index.html')
  .replace(
    '/*CSS*/',
    () =>
      readOwn('style.css') +
      '\n' +
      readOwn('journey.css') +
      '\n' +
      readOwn('purpose.css') +
      '\n' +
      readOwn('operations.css'),
  )
  .replace('/*PROD*/', () => prodCSS)
  .replace('/*COMMON*/', () => readOwn('media-ui.css') + '\n' + readOwn('studio.css') + '\n' + readOwn('role-flow.css') + '\n' + readOwn('shared-plan.css') + '\n' + readOwn('creative-lab.css') + '\n' + readOwn('单片档案/dossier.css'))
  .replace('<!--MEDIA-->', () => embeds)
  .replace('/*APP*/', () =>
    [
      'const DATA=' + JSON.stringify(data).replaceAll('<', '\\u003c') + ';',
      'window.enableOfflineOcr=()=>{if(window.xsjReader)return;' + safe(library) + '};',
      safe(rec),
      safe(appJS),
    ].join('\n'),
  )
assert(!/<script\s+src=/.test(html))
fs.writeFileSync(here + '新媒体工作台-分岗与创作版.html', html)
console.log({ bytes: Buffer.byteLength(html), items: data.lib.length, adItems: data.stats.daily.paid, control: data.stats.daily })
