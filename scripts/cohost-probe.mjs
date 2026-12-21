import { Worker,isMainThread,parentPort,workerData } from 'node:worker_threads'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { ensure } from './ops-common.mjs'

async function simulation() {
  const receipts = new Map()
  const server = createServer(async (req,res) => {
    for await (const _ of req) { /* consume the synthetic request */ }
    const id = req.headers['idempotency-key']
    if (req.method==='POST') receipts.set(id,(receipts.get(id) ?? 0)+1)
    res.writeHead(200,{'content-type':'application/json'})
    res.end(JSON.stringify({rssBytes:process.memoryUsage.rss(),writes:receipts.size}))
  })
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  return server
}

async function measure(url,concurrency,durationMs,load) {
  const samples = []
  let errors=0,reads=0,writes=0,rssBytes=0
  const start = performance.now()
  let active = !!load
  async function probe(index) {
    let n = index
    do {
      const write = n++%2===1
      const t = performance.now()
      try {
        const response = await fetch(url,{ method:write?'POST':'GET',redirect:'error',signal:AbortSignal.timeout(3000),
          headers:{ 'content-type':'application/json','idempotency-key':'test-'+randomUUID() },
          body:write ? JSON.stringify({scope:'test-cohost',probe:true}) : undefined })
        const result = await response.json()
        ensure(response.ok && Number.isSafeInteger(result.rssBytes) && result.rssBytes>0)
        rssBytes = Math.max(rssBytes,result.rssBytes)
        if (write) writes++
        else reads++
        samples.push(performance.now()-t)
      } catch { errors++ }
      await sleep(2)
    } while (active || performance.now()-start<durationMs)
  }
  const operations = Array.from({length:concurrency},(_,i) => probe(i))
  if (load) operations.push(load().finally(() => { active=false }))
  const results = await Promise.allSettled(operations)
  for (const item of results) if (item.status==='rejected') throw item.reason
  samples.sort((a,b) => a-b)
  const percentile = fraction => samples[Math.ceil(samples.length*fraction)-1] ?? null
  return { durationMs:performance.now()-start,reads,writes,rssBytes,errors,errorRate:errors/(samples.length+errors),
    p50:percentile(.50),p95:percentile(.95),p99:percentile(.99) }
}


// Keep both the timer and the simulated service off the media event loop.
if (!isMainThread && workerData?.salesMeasurement) {
  const { salesProbeUrl,concurrency,durationMs } = workerData
  const server = salesProbeUrl ? null : await simulation()
  try {
    const url = salesProbeUrl ?? 'http://127.0.0.1:'+server.address().port+'/test'
    const baseline = await measure(url,concurrency,durationMs)
    const mixed = await measure(url,concurrency,durationMs,async () => {
      parentPort.postMessage('start')
      await once(parentPort,'message')
    })
    parentPort.postMessage({baseline,mixed})
  } finally {
    if (server) await new Promise(done => server.close(done))
  }
}

export async function compare(salesProbeUrl,concurrency,durationMs,load) {
  const worker = new Worker(new URL(import.meta.url),{execArgv:[],env:{},
    workerData:{salesMeasurement:true,salesProbeUrl,concurrency,durationMs}})
  let result,loading
  const finished = new Promise((resolve,reject) => {
    worker.on('message',message => {
      if (message==='start') {
        loading = load().then(() => null,error => error).finally(() => worker.postMessage('done'))
      } else result = message
    })
    worker.once('error',reject)
    worker.once('exit',code => code===0 && result ? resolve() : reject(new Error('PROBE_FAILED')))
  })
  try { await finished } finally {
    const error = await loading
    if (error) throw error
  }
  return result
}
