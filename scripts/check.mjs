import { readdirSync,readFileSync,statSync } from 'node:fs'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { webAsset } from '../server/web-assets.mjs'

let count = 0
const forbidden = /localStorage|sessionStorage|indexedDB|getDisplayMedia|\bonnx|\bocr\b|tesseract|html2canvas|captureStream|innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\s*\(|(?:mock|switch|demo|simulate|fake)[_-]?(?:role|identity|user)|role[_-]?(?:switch|selector)|角色切换|模拟身份|Bearer\s|authorization|private[_-]?key|ed25519|secret[_-]?key|api[_-]?key|q-ak=/i
function inspect(path) {
  const source = readFileSync(path,'utf8')
  const hit = forbidden.exec(source)
  if (hit) throw Error('Unsafe browser source in '+path+' at offset '+hit.index)
}
function check(dir,web=false) {
  for (const item of readdirSync(dir,{withFileTypes:true})) {
    const path = join(dir,item.name)
    if (web && item.isSymbolicLink()) throw Error('Unexpected link: '+path)
    if (item.isDirectory() && item.name!=='node_modules') check(path,web)
    else if (item.isFile()) {
      if (web) inspect(path)
      if (path.endsWith('.mjs') || web && path.endsWith('.js')) syntax(path)
    }
  }
}
function syntax(file) {
  execFileSync(process.execPath,['--check',file],{stdio:'inherit',windowsHide:true})
  count++
}
syntax('index.mjs')
for (const dir of ['plugin','server','shared','scripts','tests','worker','web']) check(dir,dir==='web')
const seen = new Set()
function checkAsset(path) {
  if (seen.has(path)) return
  seen.add(path)
  const file = webAsset(path)
  if (!file || !path.startsWith('/media/assets/')) throw Error('Unexpected asset: '+path)
  const url = new URL(file,import.meta.url)
  if (!statSync(url).isFile()) throw Error('Missing asset: '+path)
  inspect(url)
  for (const [,name] of readFileSync(url,'utf8').matchAll(/\b(?:from|import)\s*['"]([^'"]+)['"]/g)) {
    if (!name.startsWith('.')) throw Error('Unexpected import: '+name)
    checkAsset(new URL(name,'https://example.invalid'+path).pathname)
  }
}
for (const [path] of readFileSync('web/index.html','utf8').matchAll(/\/media\/assets\/[^"'\s<>]+/g)) checkAsset(path)
if (!seen.has('/media/assets/app.mjs') || !seen.has('/media/assets/styles.css')) throw Error('Missing entry assets')
console.log('Syntax OK:',count,'modules. Checked web assets:',seen.size)
