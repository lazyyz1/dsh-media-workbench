import { lstatSync, realpathSync } from 'node:fs'
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { execFileSync } from 'node:child_process'

export const main = url => process.argv[1] && pathToFileURL(resolve(process.argv[1])).href===url

export function ensure(ok,code='INVALID_INPUT') {
  if (!ok) throw new Error(code)
}

export function inside(root,path) {
  const part = relative(root,path)
  return part!=='' && part!=='..' && !part.startsWith('..'+sep) && !isAbsolute(part)
}

// Reject protected names before stat, then check each ancestor before descending.
export function safePath(path) {
  ensure(typeof path==='string' && path.trim() && !/(^|[\\/])dsh-sales(?:[\\/]|$)/i.test(path)
    && !/^(?:\\\\|\/\/)/.test(path),'UNSAFE_PATH')
  const result = resolve(path)
  ensure(result!==dirname(result) && !/(^|[\\/])dsh-sales(?:[\\/]|$)/i.test(result),'UNSAFE_PATH')
  const ancestors = []
  for (let p=result; p!==dirname(p); p=dirname(p)) ancestors.unshift(p)
  for (const p of ancestors) {
    const info = lstatSync(p,{throwIfNoEntry:false})
    if (!info) break
    ensure(!info.isSymbolicLink() && (info.isDirectory() || info.isFile() && info.nlink===1),'UNSAFE_PATH')
  }
  return result
}

export function checkMount(root,mount) {
  if (!mount) return
  ensure(process.platform==='linux' && inside(safePath(mount),safePath(root)),'INVALID_MOUNT')
  execFileSync('/usr/bin/mountpoint',['-q','--',realpathSync(mount)],{timeout:3000,stdio:'ignore',env:{}})
}

const backupKeys = ['SOURCE','WORK_ROOT','ROOT','KEEP_DAYS','REQUIRE_MOUNT'].map(k => 'MEDIA_BACKUP_'+k)
export function backupOptions(env) {
  ensure(Object.keys(env).every(k => backupKeys.includes(k) ||
    !/^(MEDIA_|OFFICE_|COS_|DSH_)|SECRET|TOKEN|PASSW(?:OR)?D|CREDENTIAL|KEY|DECRYPT/i.test(k)),'BACKUP_ENV_MIXED')
  const [source,workRoot,root,days,mount] = backupKeys.map(k => env[k])
  ensure(source && workRoot && root && days && mount && /^\d+$/.test(days) && Number.isSafeInteger(+days) && +days>=1)
  return { source,workRoot,root,keepDays:+days,mount }
}

export async function cli(run) {
  try {
    const result = await run()
    console.log(JSON.stringify(result,null,2))
    if (result.ok===false) process.exitCode = 1
  } catch (error) {
    // Never echo argv, exceptions, file names, URLs or environment values.
    console.error(JSON.stringify({ ok:false,error:error.message==='PROTECTION_WINDOW' ? 'PROTECTION_WINDOW' : 'OPS_FAILED' }))
    process.exitCode = 1
  }
}
