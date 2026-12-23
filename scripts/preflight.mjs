import { accessSync, constants, lstatSync } from 'node:fs'
import { userInfo } from 'node:os'
import { execFileSync } from 'node:child_process'
import { parseArgs } from 'node:util'
import { credentialsReady } from '../server/readiness.mjs'
import { verifyLiveAssets } from '../server/web-assets.mjs'
import { loadConfig } from '../server/config.mjs'
import { authorityReady } from '../server/auth/authorization.mjs'
import { createOfficeVerifier } from '../server/auth/office-verifier.mjs'
import { assertStorageAdapter,validateCosEndpoint } from '../server/storage/storage-contract.mjs'
import { backupOptions,checkMount,main,cli,ensure,safePath } from './ops-common.mjs'

const protectedDirs = ['/etc/dsh-sales','/var/lib/dsh-sales','/backup/dsh-sales']
const command = (bin,args) => execFileSync(bin,args,{ timeout:6000,encoding:'utf8',windowsHide:true,
  env:{ PATH:process.env.PATH,SystemRoot:process.env.SystemRoot,TMPDIR:process.env.TMPDIR },
  stdio:['ignore','pipe','ignore'] })
function accessible(path) {
  for (const mode of [constants.R_OK,constants.X_OK]) {
    try { accessSync(path,mode); return true }
    catch (error) { if (!['ENOENT','EACCES','EPERM'].includes(error.code)) throw error }
  }
  return false
}
function permissions(path,kind,linux) {
  const file = safePath(path)
  const info = lstatSync(file)
  const dir = kind==='dir' || kind==='readonly'
  ensure(dir ? info.isDirectory() : info.isFile())
  if (linux) {
    ensure(info.uid===process.getuid())
    ensure((dir ? [0o700] : [0o600,0o400]).includes(info.mode & 0o7777))
  }
  accessSync(file,constants.R_OK | (dir ? constants.X_OK : 0) | (kind==='dir' || kind==='database' ? constants.W_OK : 0))
  return true
}

export function validateEnvironment(role,env) {
  ensure(['host','api','worker','backup'].includes(role))
  ensure(!Object.keys(env).some(k => /^(?:OFFICE_|DSH_SALES_|SALES_)/i.test(k)))
  ensure(!Object.values(env).some(v => /cos-internal\./i.test(v)))
  if (role==='backup') return backupOptions(env)
  if (role==='host') {
    ensure(!Object.keys(env).some(k => k.startsWith('MEDIA_')))
    return {}
  }
  const api = role==='api'
  ensure(env.MEDIA_ENV==='production' && !Object.keys(env).some(k => /^MEDIA_BACKUP_/i.test(k)
    || (api ? /worker_?authority_?file/i : /api_?authority_?file/i).test(k)))
  const config = loadConfig(env)
  ensure(config.dbPath && config.stateDir && config.workRoot && config.authorityUrl)
  ensure(api ? config.apiAuthorityFile && config.officeOrigin : config.workerAuthorityFile)
  if (api) createOfficeVerifier(config)
  for (const path of [config.apiAuthorityFile ?? config.workerAuthorityFile,config.dbPath,config.stateDir,config.workRoot])
    ensure(!/(^|[\\/])dsh-sales([\\/]|$)/i.test(path))
  for (const [k,on] of Object.entries(config.capabilities))
    ensure(on || env['MEDIA_'+k.toUpperCase()+'_ENABLED']!=='true')
  ensure((config.requiredCapabilities ?? []).every(k => config.capabilities[k]))
  if (config.capabilities.storage) assertStorageAdapter(config.createStorage())
  return config
}

export async function verifyReady(url,request=fetch,requireCredentials=false) {
  ensure(/^http:\/\/127\.0\.0\.1:\d{1,5}\/readyz$/.test(url))
  const res = await request(url,{ redirect:'error',signal:AbortSignal.timeout(5000) })
  ensure(res.status===200)
  const body = await res.json()
  const c = body.checks
  ensure(body.service==='media-api' && body.status==='ready' && body.mode==='database' &&
    typeof c?.credentials==='boolean' && (!requireCredentials || c.credentials) && body.recoveryHold===false && c?.recoveryHold===false &&
    ['database','stateDir','verifier','authority','requiredCapabilities'].every(k => c[k]===true)
    && ['pendingOutboxJobs','pendingWorkerJobs','deadLetterJobs','unknownExternalOps','reconciliationAiJobs']
      .every(k => Number.isSafeInteger(c.queue?.[k]) && c.queue[k]>=0))
  return true
}

export async function preflight({ role,env=process.env,readyzUrl,liveCos=false,requireRsvg=false,
  linux=process.platform==='linux',probes={} }) {
  const checks = {}, optional = {}
  const run = probes.command ?? command
  const file = (path,kind) => (probes.permissions ?? permissions)(path,kind,linux)
  function check(name,fn) {
    try { checks[name] = !!fn() } catch { checks[name] = false }
  }
  check('node',() => Number(process.versions.node.split('.')[0])>=24)
  for (const bin of ['ffmpeg','ffprobe']) check(bin,() => run(bin,['-version']))
  if (linux) {
    check('account',() => (probes.account ?? userInfo().username)==='dsh-media')
    check('salesIsolation',() => checks.account && protectedDirs.every(p => (probes.accessible ?? accessible)(p)===false))
    check('fontsNotoCjk',() => /Noto (?:Sans|Serif) CJK/.test(run('fc-list',[':lang=zh','family'])))
    try { optional.rsvg = !!run('rsvg-convert',['--version']) } catch { optional.rsvg = false }
    if (requireRsvg) checks.rsvg = optional.rsvg
  }
  let config
  check('environment',() => (config=validateEnvironment(role,env)))
  if (role==='api') {
    check('webAssets', () => verifyLiveAssets().ok)
    optional.credentialsEnabled = env.MEDIA_API_CREDENTIALS_ENABLED==='true'
  }
  if (optional.credentialsEnabled)
    check('credentials',()=>checks.environment && checks.salesIsolation!==false && credentialsReady(config))
  if (checks.environment && checks.salesIsolation!==false && role!=='host') {
    if (role==='backup') {
      check('paths',() => file(config.root,'dir') && file(config.workRoot,'readonly') && file(config.source,'source'))
      check('mount',() => { (probes.mount ?? checkMount)(config.root,config.mount); return true })
    } else {
      check('paths',() => file(config.stateDir,'dir') && file(config.workRoot,'dir') && file(config.dbPath,'database')
        && file(config.apiAuthorityFile ?? config.workerAuthorityFile,'credential')
        && (!linux || file('/var/cache/dsh-media/tmp','dir')))
      check('authority',() => checks.paths && (probes.authority ?? authorityReady)(config,'media-'+role))
    }
  }
  const passed = () => Object.values(checks).every(Boolean)
  if (readyzUrl!==undefined) {
    try { checks.readyz = passed() && await verifyReady(readyzUrl,probes.request,config?.credentialsEnabled) } catch { checks.readyz=false }
  }
  if (liveCos===true) {
    try {
      ensure(passed() && config.capabilities?.storage)
      const endpoint = validateCosEndpoint({ bucket:env.MEDIA_STORAGE_BUCKET,region:env.MEDIA_STORAGE_REGION,
        endpoint:env.MEDIA_STORAGE_ENDPOINT })
      const response = await (probes.request ?? fetch)(endpoint,{ method:'HEAD',redirect:'error',signal:AbortSignal.timeout(5000) })
      // Anonymous HEAD must be refused. This alone cannot establish object ACLs.
      checks.cosPrivateEndpoint = response.status===403
    } catch { checks.cosPrivateEndpoint=false }
  }
  return { ok:passed(),role:['host','api','worker','backup'].includes(role) ? role : 'invalid',checks,optional,
    cosChecklist:['standard bucket.cos.region.myqcloud.com via same-region private route','private bucket and object ACL',
      'CORS restricted to approved origin and methods','versioning and forbid-overwrite on multipart and PUT'] }
}

if (main(import.meta.url)) await cli(() => {
  const { values:v } = parseArgs({ options:{ role:{type:'string'},'readyz-url':{type:'string'},
    'live-cos':{type:'boolean'},'require-rsvg':{type:'boolean'} } })
  return preflight({ role:v.role,readyzUrl:v['readyz-url'],liveCos:v['live-cos'],requireRsvg:v['require-rsvg'] })
})
