import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { setTimeout as sleep } from 'node:timers/promises'
import { loadConfig } from '../server/config.mjs'
import { runOnce } from './consumer.mjs'

export function createMediaWorker(config = loadConfig(), dependencies = {}) {
  const options = { ...config,...dependencies,config }
  const enabled = options.consumerEnabled===true && !!options.db
  if (enabled && !Object.keys(options.handlers ?? {}).length) throw new Error('MISSING_HANDLERS')
  let running = false
  let activeJobs = 0, loop, controller
  const status = () => ({ running, state: running ? activeJobs ? 'busy' : 'idle' : 'stopped',
    activeJobs,consumers:running && enabled ? 1 : 0 })
  async function poll(signal) {
    while (!signal.aborted) {
      try {
        await runOnce({ ...options,onClaim:() => { activeJobs = 1 } })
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
  const worker = createMediaWorker()
  const shutdown = new AbortController()
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => shutdown.abort())
  console.log(worker.start())
  try {
    while (!shutdown.signal.aborted) await sleep(86400000, undefined, { signal: shutdown.signal })
  } catch (error) {
    if (error.name !== 'AbortError') throw error
  } finally {
    console.log(await worker.stop())
  }
}
