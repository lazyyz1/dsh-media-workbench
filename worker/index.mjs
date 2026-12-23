import { resolve } from 'node:path'
import { accessSync,constants,statSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { setTimeout as sleep } from 'node:timers/promises'
import { loadConfig } from '../server/config.mjs'
import { recoveryHeld } from '../server/readiness.mjs'
import { readRuntimeControl } from '../server/runtime/runtime-control.mjs'
import { writeWorkerHeartbeat } from '../server/runtime/worker-heartbeat.mjs'
import { authorityReady,createAuthorityClient } from '../server/auth/authorization.mjs'
import { openDatabase } from '../server/db/connection.mjs'
import { checkSchema } from '../server/db/migrate.mjs'
import { createMediaProcessingHandler } from './ffmpeg-pipeline.mjs'
import { createDossierPipeline } from './dossier-pipeline.mjs'
import { runOnce } from './consumer.mjs'

// Only a trusted composition root can provide the billing reconciler, ACL
// verifier, approved schemas and clients. Environment flags alone never start it.
function dossierHandlers({db,config,dossier,authorityClient}) {
  const {ai,client,readCharge,assertAcl,schemas,storage,workRoot,asr,ffmpegBin,ffprobeBin,approvedOrigins} = dossier
  const methods = ['canEdit','node','children','create','readDoc','readRevision','comments','appendRich',
    'batchUpdate','uploadImage','replaceImage','documentUrl','listFields','listRecords','createRecord','updateRecord']
  if (config.capabilities?.ai!==true || config.capabilities?.feishu!==true ||
    config.production && config.capabilities?.storage!==true ||
    ai?.enabled!==true || typeof ai.complete!=='function' || typeof readCharge!=='function' ||
    typeof assertAcl!=='function' || !['03','06'].every(k=>Array.isArray(schemas?.[k]) && schemas[k].length) ||
    !methods.every(name=>typeof client?.[name]==='function') || !workRoot ||
    !Array.isArray(approvedOrigins) || !approvedOrigins.length ||
    !approvedOrigins.every(origin=>origin?.startsWith('https://') && URL.parse(origin)?.origin===origin) ||
    !authorityClient && !createAuthorityClient(config,'media-worker') ||
    authorityClient && typeof authorityClient.checkAuthorization!=='function')
    throw new Error('DOSSIER_CONFIGURATION_REQUIRED')
  try {
    if (!statSync(workRoot).isDirectory()) throw new Error()
    accessSync(workRoot,constants.W_OK | constants.R_OK)
  } catch { throw new Error('DOSSIER_CONFIGURATION_REQUIRED') }
  return {
    'media.process':createMediaProcessingHandler({db,storage,workRoot,ffmpegBin,ffprobeBin,dossierFrames:true,
      audio64k:config.capabilities.asr===true && asr?.enabled===true}),
    'dossier.sync':createDossierPipeline({...dossier,db,config,authorityClient,requireDispatch:true}),
  }
}

export function createMediaWorker(config = loadConfig(), dependencies = {}) {
  const options = { ...config,...dependencies,config }
  const blocked = () => {
    const ctrl = readRuntimeControl()
    return !ctrl.MEDIA_MASTER_ENABLED || recoveryHeld(config) || !!dependencies.dossier && recoveryHeld(dependencies.dossier) ||
      config.production===true && (!options.db?.isOpen || !authorityReady(config,'media-worker'))
  }
  const enabled = options.consumerEnabled===true && !!options.db && !blocked()
  const linked = enabled && !!dependencies.dossier
  if (linked) {
    options.handlers = {...options.handlers,...dossierHandlers(options)}
    options.requireDispatch = true
  }
  if (enabled && !Object.keys(options.handlers ?? {}).length) throw new Error('MISSING_HANDLERS')
  let running = false
  let activeJobs = 0, loop, controller, lastBeat = 0
  const emitHeartbeat = (force = false) => {
    if (!config.stateDir || (!config.production && options.writeHeartbeat !== true)) return
    const now = Date.now()
    if (!force && now - lastBeat < 5000) return
    lastBeat = now
    const ctrl = readRuntimeControl()
    const frozen = blocked()
    try {
      writeWorkerHeartbeat(config.stateDir, {
        updatedAt: now,
        registeredHandlers: running && !frozen ? Object.keys(options.handlers ?? {}) : [],
        workerVersion: '0.2.0',
        adapters: {
          cos: config.capabilities?.storage === true,
          ai: config.capabilities?.ai === true && dependencies.dossier?.ai?.enabled === true && ctrl.MEDIA_AI_ENABLED,
          feishu: config.capabilities?.feishu === true && !!dependencies.dossier?.client && ctrl.MEDIA_FEISHU_WRITE_ENABLED,
          asr: config.capabilities?.asr === true && dependencies.dossier?.asr?.enabled === true,
        },
        billingReady: typeof dependencies.dossier?.readCharge === 'function',
        recoveryHold: recoveryHeld(config) || !ctrl.MEDIA_MASTER_ENABLED,
      })
    } catch { /* ignore transient filesystem errors during shutdown */ }
  }
  function status() {
    const frozen = blocked()
    return { running,state:running ? frozen ? 'blocked' : activeJobs ? 'busy' : 'idle' : 'stopped',
      activeJobs,consumers:running && enabled && !frozen ? 1 : 0,
      ...((config.production || frozen) && { blocked:frozen,recoveryHold:recoveryHeld(config) }) }
  }
  async function poll(signal) {
    while (!signal.aborted) {
      emitHeartbeat()
      try {
        if (!blocked()) await runOnce({ ...options,blocked,onClaim:() => { activeJobs = 1 } })
      } catch {
        options.onError?.('CONSUMER_UNAVAILABLE')
      } finally { activeJobs = 0 }
      emitHeartbeat()
      if (!signal.aborted) await sleep(Math.max(10,options.pollMs ?? 1000),undefined,{ signal })
        .catch(error => { if (error.name!=='AbortError') throw error })
    }
  }
  return Object.freeze({
    status,
    dossierAvailable:() => {
      const ctrl = readRuntimeControl()
      return linked && running && !blocked() && ctrl.MEDIA_AI_ENABLED && ctrl.MEDIA_FEISHU_WRITE_ENABLED && options.db.isOpen
    },
    start() {
      if (running || loop) return status()
      running = true
      emitHeartbeat(true)
      if (enabled) {
        controller = new AbortController()
        loop = poll(controller.signal)
      }
      return status()
    },
    async stop() {
      running = false
      controller?.abort()
      await loop
      loop = undefined
      emitHeartbeat(true)
      return status()
    },
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const config = loadConfig()
  const db = config.production && config.dbPath ? openDatabase(config.dbPath,{ create:false,preflight:checkSchema }) : null
  const handlers = {}
  if (db && config.workRoot && config.capabilities.storage && !recoveryHeld(config) && authorityReady(config,'media-worker')) {
    handlers['media.process'] = createMediaProcessingHandler({ db,storage:config.createStorage(),workRoot:config.workRoot,dossierFrames:true })
  }
  const worker = createMediaWorker(config,{ db,handlers,consumerEnabled:Object.keys(handlers).length>0 })
  const shutdown = new AbortController()
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => shutdown.abort())
  console.log(worker.start())
  try {
    while (!shutdown.signal.aborted) await sleep(86400000, undefined, { signal: shutdown.signal })
  } catch (error) {
    if (error.name !== 'AbortError') throw error
  } finally {
    console.log(await worker.stop())
    db?.close()
  }
}
