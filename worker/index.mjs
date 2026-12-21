import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { setTimeout as sleep } from 'node:timers/promises'
import { loadConfig } from '../server/config.mjs'
import { recoveryHeld } from '../server/readiness.mjs'
import { authorityReady } from '../server/auth/authorization.mjs'
import { openDatabase } from '../server/db/connection.mjs'
import { checkSchema } from '../server/db/migrate.mjs'
import { createMediaProcessingHandler } from './ffmpeg-pipeline.mjs'
import { runOnce } from './consumer.mjs'

export function createMediaWorker(config = loadConfig(), dependencies = {}) {
  const options = { ...config,...dependencies,config }
  const blocked = () => recoveryHeld(config) || config.production===true &&
    (!options.db?.isOpen || !authorityReady(config,'media-worker'))
  const enabled = options.consumerEnabled===true && !!options.db && !blocked()
  if (enabled && !Object.keys(options.handlers ?? {}).length) throw new Error('MISSING_HANDLERS')
  let running = false
  let activeJobs = 0, loop, controller
  function status() {
    const frozen = blocked()
    return { running,state:running ? frozen ? 'blocked' : activeJobs ? 'busy' : 'idle' : 'stopped',
      activeJobs,consumers:running && enabled && !frozen ? 1 : 0,
      ...((config.production || frozen) && { blocked:frozen,recoveryHold:recoveryHeld(config) }) }
  }
  async function poll(signal) {
    while (!signal.aborted) {
      try {
        if (!blocked()) await runOnce({ ...options,blocked,onClaim:() => { activeJobs = 1 } })
      } catch {
        options.onError?.('CONSUMER_UNAVAILABLE')
      } finally { activeJobs = 0 }
      if (!signal.aborted) await sleep(Math.max(10,options.pollMs ?? 1000),undefined,{ signal })
        .catch(error => { if (error.name!=='AbortError') throw error })
    }
  }
  return Object.freeze({
    status,
    start() {
      if (running || loop) return status()
      running = true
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
      return status()
    },
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const config = loadConfig()
  const db = config.production && config.dbPath ? openDatabase(config.dbPath,{ create:false,preflight:checkSchema }) : null
  const handlers = {}
  if (db && config.workRoot && config.capabilities.storage && !recoveryHeld(config) && authorityReady(config,'media-worker')) {
    handlers['media.process'] = createMediaProcessingHandler({ db,storage:config.createStorage(),workRoot:config.workRoot })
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
