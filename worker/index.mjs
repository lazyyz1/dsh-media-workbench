import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { setTimeout as sleep } from 'node:timers/promises'
import { loadConfig } from '../server/config.mjs'

export function createMediaWorker(config = loadConfig()) {
  let running = false
  const status = () => ({ running, state: running ? 'idle' : 'stopped', activeJobs: 0, consumers: 0 })
  return Object.freeze({
    status,
    start() {
      running = true
      return status()
    },
    stop() {
      running = false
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
    console.log(worker.stop())
  }
}
