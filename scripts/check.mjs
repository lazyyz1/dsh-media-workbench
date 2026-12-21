import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'

let count = 0
function check(dir) {
  for (const item of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, item.name)
    if (item.isDirectory() && item.name!=='node_modules') check(path)
    else if (item.isFile() && path.endsWith('.mjs')) syntax(path)
  }
}
function syntax(file) {
  execFileSync(process.execPath, ['--check', file], { stdio: 'inherit', windowsHide: true })
  count++
}
syntax('index.mjs')
for (const dir of ['plugin', 'server', 'shared', 'scripts', 'tests', 'worker']) check(dir)
console.log('Syntax OK:', count, 'modules')
