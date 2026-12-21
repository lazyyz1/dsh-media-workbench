import { Worker,isMainThread,parentPort,workerData } from 'node:worker_threads'
import { openDatabase } from '../server/db/connection.mjs'
import { createCostLedger } from '../server/ai/cost-ledger.mjs'
import { assertWritable,protectedPages,ProtectedResourceError } from '../server/feishu/kb-targets.mjs'
import { actor,noon } from './cohost-fixture.mjs'
import { ensure } from './ops-common.mjs'

// Each contender has its own SQLite connection. Only the coordinator may record
// an intent. A simulated lost response is followed by readback, never resubmission.
function contend({source,phase,bill,barrier}) {
  const db = openDatabase(source,{create:false})
  const ledger = createCostLedger(db,actor.tenantId,() => noon)
  const start = new Int32Array(barrier)
  try {
    parentPort.postMessage('ready')
    ensure(Atomics.wait(start,0,0,10000)!=='timed-out')
    let blocked = 0,writes = 0
    for (let i=0;i<4;i++) {
      if (phase==='reserve') ledger.reserve('test-contention')
      else ledger.settle('test-contention',bill)
      const column = ['video_id','node_token','document_id'][i%3]
      const id = protectedPages[0][i%3]
      try { assertWritable(db,id); writes++ } catch (error) {
        if (!(error instanceof ProtectedResourceError)) throw error
      }
      try {
        writes += db.prepare("UPDATE dossier_bindings_v2 SET "+column+"=? WHERE tenant_id='test-load'").run(id).changes
      } catch (error) {
        if (error.message!=='Protected resource') throw error
        blocked++
      }
    }
    return { blocked,writes }
  } finally { db.close() }
}
if (!isMainThread && workerData?.mediaContention) parentPort.postMessage(contend(workerData))

async function race(source,phase,bill) {
  const barrier = new SharedArrayBuffer(4)
  let waiting = 0
  const tasks = Array.from({length:3},() => new Promise((resolve,reject) => {
    const worker = new Worker(new URL(import.meta.url),{execArgv:[],env:{},workerData:{mediaContention:true,source,phase,bill,barrier}})
    let result
    worker.on('message',message => {
      if (message!=='ready') result = message
      else if (++waiting===3) {
        const start = new Int32Array(barrier)
        Atomics.store(start,0,1)
        Atomics.notify(start,0)
      }
    })
    worker.once('error',reject)
    worker.once('exit',code => code===0 && result ? resolve(result) : reject(new Error('CONTENDER_FAILED')))
  }))
  const results = await Promise.allSettled(tasks)
  for (const result of results) if (result.status==='rejected') throw result.reason
  return results.map(r => r.value)
}

export async function contention(db,source) {
  const ledger = createCostLedger(db,actor.tenantId,() => noon)
  // Make the protected video a real row in the isolated database. A missing
  // foreign key must not be the reason a binding attempt gets rejected.
  db.prepare(`INSERT INTO videos VALUES('test-load',?,'test-project','test-line','test-account',1,0)`)
    .run(protectedPages[0][0])
  const snapshot = () => JSON.stringify([
    db.prepare('SELECT * FROM protected_feishu_resources ORDER BY resource_id').all(),
    db.prepare('SELECT * FROM dossier_bindings_v2 ORDER BY binding_id').all(),
    db.prepare('SELECT * FROM videos WHERE video_id=?').all(protectedPages[0][0]),
  ])
  const before = snapshot()
  const id = 'test-contention'
  const reserves = await race(source,'reserve')
  const requestId = ledger.intent(id).provider_job_id
  ledger.uncertain(id,true)
  ensure(ledger.query(id).provider_job_id===requestId)
  const settlements = await race(source,'settle',{confirmed:true,requestId,outcome:'SUCCEEDED',settledFen:5})
  const rows = db.prepare(`SELECT count(*) FILTER(WHERE entry_kind='reserve') reservations,
    count(*) FILTER(WHERE entry_kind='settle') settlements FROM ai_cost_ledger WHERE ai_job_id=?`).get(id)
  const attempts = [...reserves,...settlements]
  const blocked = attempts.reduce((sum,r) => sum+r.blocked,0)
  const benchmarkWrites = attempts.reduce((sum,r) => sum+r.writes,0)+Number(snapshot()!==before)
  ensure(rows.reservations && rows.settlements && ledger.get(id).status==='SETTLED')
  return { ...rows,duplicateBilling:rows.reservations-1+rows.settlements-1,benchmarkWrites,blocked,
    expectedBlocks:attempts.length*4 }
}
