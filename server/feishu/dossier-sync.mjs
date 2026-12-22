import { guardedWrites } from './feishu-client.mjs'
import { FULL, validateTarget, assertWritable, assertPayloadWritable } from './kb-targets.mjs'
import { displayTitle, policyOf } from './projection.mjs'
import { randomUUID } from 'node:crypto'
import { sha256 } from '../../shared/contracts/office-identity-v1.mjs'
import { transaction } from '../db/connection.mjs'
import { buildDossierV2Plan, frameBytes } from './dossier-renderer.mjs'
import { digest, textContent } from './block-builder.mjs'
import { rasterizeSvgToPng, requirePng } from './rasterizer.mjs'
import { createLedger } from './sync-ledger.mjs'
import { commentProtection, diffAnchor, ensure, inspectDoc, insertionBatches, matchBatch, snapshot } from './document-state.mjs'

const valid = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value)
function checkNode(node, target, token, document) {
  ensure(node && valid(node.node_token) && valid(node.obj_token) && node.node_token === token
    && node.obj_token === document && node.obj_type === 'docx' && node.space_id === target.spaceId
    && node.parent_node_token === target.parentNodeToken && node.node_token !== target.parentNodeToken
    && (!node.node_type || node.node_type === 'origin'), 'Node binding mismatch')
}

async function resolveBinding(ctx) {
  const { db,ledger,target,client,version,authorize,scope,review } = ctx
  const { spaceId,parentNodeToken,parentObjectToken } = target
  const prior = ledger.binding()
  const op = ledger.operation()
  const parent = await client.node(parentNodeToken)
  ensure(parent?.space_id === spaceId && parent.node_token === parentNodeToken && parent.obj_token === parentObjectToken
    && parent.obj_type === 'docx' && (!parent.node_type || parent.node_type === 'origin')
    && (!target.archiveNodeToken || parent.parent_node_token === target.archiveNodeToken)
    && await client.canEdit(parent.obj_token) === true,'Parent ACL denied')
  if (prior) {
    ensure(!review && prior.binding_id === op.binding_id && prior.space_id === spaceId && prior.parent_node_token === parentNodeToken
      && prior.destination_id === target.destinationId && prior.acl_policy_version === target.aclPolicyVersion
      && prior.projection_policy === target.projectionPolicy && op.node_token === prior.node_token
      && op.document_id === prior.document_id,'Unexpected binding')
    assertWritable(db,prior.node_token,prior.document_id)
    checkNode(await client.node(prior.node_token),target,prior.node_token,prior.document_id)
    return prior
  }
  ensure(!op.binding_id && !db.prepare('SELECT 1 FROM dossier_bindings WHERE tenant_id=? AND video_id=?').get(scope[0],scope[1])
    && !db.prepare("SELECT 1 FROM external_receipts WHERE tenant_id=? AND video_id=? AND operation_id='node' AND status<>'not_sent'")
      .get(scope[0],scope[1]),
    'Historical dossier requires review')
  const title = ledger.reserve(op.status === 'INTENT_CREATED' ? displayTitle(ctx.dossier,target.projectionPolicy) : undefined)
  let node
  if (review) {
    ensure(['CREATE_UNKNOWN','MANUAL_REVIEW'].includes(op.status) && review.operationId === op.operation_id &&
      valid(review.nodeToken) && valid(review.documentId) && typeof review.verify === 'function','Invalid review')
    node = { node_token: review.nodeToken,obj_token: review.documentId }
  } else if (op.status === 'REMOTE_CONFIRMED') {
    node = { node_token: op.node_token,obj_token: op.document_id }
  } else {
    ensure(['INTENT_CREATED','TITLE_RESERVED','FAILED'].includes(op.status),'Node outcome unknown')
    await authorize()
    ledger.transition('CREATE_DISPATCHED')
    try {
      node = await client.create(spaceId,parentNodeToken,title)
      ensure(valid(node?.node_token) && valid(node.obj_token),'Missing node identity')
    } catch (error) {
      ledger.transition(error.definitelyNotSent ? 'FAILED' : 'CREATE_UNKNOWN')
      throw error
    }
    ledger.transition('REMOTE_CONFIRMED',node)
  }
  assertWritable(db,node.node_token,node.obj_token)
  ensure(node.obj_token !== parent.obj_token && !db.prepare('SELECT 1 FROM dossier_bindings WHERE node_token=? OR document_id=?')
    .get(node.node_token,node.obj_token),'Historical or parent identity')
  const verified = await client.node(node.node_token)
  checkNode(verified,target,node.node_token,node.obj_token)
  if (review) {
    ensure(await review.verify({ actor: ctx.actor,operationId: op.operation_id,videoId: scope[1],target,
      node: structuredClone(verified) }) === true && await client.canEdit(node.obj_token) === true,'Manual verification denied')
    await authorize()
    ledger.transition('MANUAL_REVIEW',node)
  }
  ledger.bind(verified,target,version)
  return ledger.binding()
}

async function initialize(ctx) {
  const { db, id, client, ledger, plan, read, authorize } = ctx
  const batches = insertionBatches(plan)
  let doc = ctx.doc
  const mapping = {}
  for (const [i,batch] of batches.entries()) {
    const op = 'insert:' + i
    const receipt = ledger.get(op)
    if (receipt) ensure(receipt.hash === plan.hash, 'Resume with original plan')
    if (receipt?.status === 'confirmed') {
      Object.assign(mapping, receipt.data.mapping)
      continue
    }
    if (!receipt && i === 0) {
      const blank = doc.byId.get(doc.roots[0])
      ensure(!doc.roots.length || doc.roots.length === 1 && blank.text && textContent(blank) === ''
        && !blank.children?.length, 'New document not empty')
    }
    const { prefix, revision, token } = receipt?.data ?? { prefix: doc.roots, revision: doc.revision, token: randomUUID() }
    if (digest(doc.roots) === digest(prefix)) {
      ensure(doc.revision === revision && (!receipt || receipt.status === 'not_sent'), 'Unresolved insertion')
      await authorize()
      ledger.record(op,'pending',{ prefix,revision,token })
      try {
        await client.appendRich(id,revision,token,{ ...batch, index: prefix.length })
      } catch (error) {
        if (error.definitelyNotSent) {
          ledger.record(op,'not_sent',{ prefix,revision,token })
          throw error
        }
        doc = await read(revision)
        if (doc.revision === revision) throw error
      }
      if (doc.revision === revision) doc = await read(revision + 1)
    }
    ensure(doc.revision > revision)
    const ids = matchBatch(doc,batch,prefix)
    Object.assign(mapping,ids)
    ledger.record(op,'confirmed',{ mapping: ids })
  }
  const expected = plan.childrenId.map(key => mapping[key])
  ensure(digest(doc.roots.slice(-expected.length)) === digest(expected), 'Changed document order')
  transaction(db, () => {
    ledger.renew()
    for (const anchor of plan.anchors) {
      for (const block of anchor.blocks) {
        const actual = doc.byId.get(mapping[block.block_id])
        ensure(actual?.block_type === block.block_type && textContent(actual) === textContent(block)
          && (!block.image || !actual.image?.token)
          && digest(actual.children ?? []) === digest((block.children ?? []).map(key => mapping[key])))
      }
      ledger.save(anchor,snapshot(anchor,doc,mapping,plan,true),true)
    }
    ledger.record('layout','confirmed',{ roots: expected, identities: identityHash(ledger.blocks()) })
  })
  return doc
}

function identityHash(rows) {
  return digest([...rows].sort((a,b) => a.anchor_id < b.anchor_id ? -1 : a.anchor_id > b.anchor_id ? 1 : 0).map(row => [
    row.anchor_id,row.items.map(s => [s.local,s.id,s.type,s.parent]).sort((a,b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0),
  ]))
}

// Keep a write intent across a lost response followed by an interrupted read.
// Only adopt exact expected content on the same IDs and an advanced revision.
function recoverWrite(ctx, anchor, saved, mapping) {
  const { db, ledger, plan, doc } = ctx
  const key = 'write:' + anchor.anchorId
  const pending = ledger.get(key)
  if (pending?.status !== 'pending') return
  const { revision, desired, done } = pending.data
  ensure(pending.hash === plan.hash && revision <= doc.revision, 'Unresolved write plan')
  if (revision === doc.revision) return
  ensure(done.every(id => doc.byId.get(id)?.todo?.style?.done === true),'Todo state changed')
  const next = snapshot(anchor,doc,mapping,plan)
  for (const [id,hash] of desired) {
    const i = saved.findIndex(row => row.id === id)
    const remote = doc.byId.get(id)
    ensure(i >= 0 && remote && digest(remote.image ? remote.image.token : remote.callout ?? textContent(remote)) === hash,
      'Write outcome conflicts with remote content')
    saved[i] = next[i]
  }
  transaction(db, () => {
    ledger.renew()
    ledger.save(anchor,saved)
    ledger.record(key,'confirmed',{ revision: doc.revision })
  })
}

async function applyAndRead(ctx, anchor, desired, done, permitted, write, verify) {
  const { read, authorize, doc, ledger } = ctx
  await authorize()
  if (!await permitted()) return null
  const key = 'write:' + anchor.anchorId
  const prior = ledger.get(key)
  const token = prior?.status === 'pending' ? prior.data.token : randomUUID()
  if (prior?.status === 'pending') ensure(digest(desired) === digest(prior.data.desired), 'Write intent changed')
  ledger.record(key,'pending',{ token,revision: doc.revision,desired,done: [...done] })
  try { await write(doc.revision,token) }
  catch (error) {
    if (error.definitelyNotSent) {
      ledger.record(key,'not_sent')
      throw error
    }
    const observed = await read(doc.revision)
    if (observed.revision <= doc.revision || !verify(observed)) throw error
    return observed
  }
  const observed = await read(doc.revision + 1)
  ensure(verify(observed), 'Write not confirmed')
  return observed
}

async function imageToken(ctx, image) {
  const { ledger, plan, dossier, authorize, rasterizer, read, doc, client } = ctx
  const key = 'upload:' + image.blockId + ':' + image.hash
  const prior = ledger.get(key)
  if (prior?.status === 'confirmed') return prior.data.fileToken
  ensure(!prior || prior.status === 'not_sent', 'Image upload outcome unknown')
  const bytes = image.slot === 'chart' ? await rasterizer(plan.chartSvg,{ width: 1600, height: 920 })
    : frameBytes(dossier.frames?.[Number(image.slot.slice(5))])
  requirePng(bytes)
  if (image.slot !== 'chart') ensure(sha256(bytes) === image.hash, 'Frame changed during sync')
  await authorize()
  ledger.record(key,'pending')
  let fileToken
  try { fileToken = await client.uploadImage(image.blockId,bytes,ctx.id) }
  catch (error) {
    if (error.definitelyNotSent) ledger.record(key,'not_sent')
    else await read(doc.revision)
    throw error
  }
  ensure(valid(fileToken),'Missing media token')
  ledger.record(key,'confirmed',{ fileToken })
  return fileToken
}

// Keep historical todos in their original positions. Insert only never-bound IDs before section 5.
async function reconcileActions(ctx,rows,layout,protection) {
  const { ledger,plan,client,id,db } = ctx
  const anchor = plan.anchors.find(a => a.anchorId === 'sec4.actions')
  const saved = rows.get(anchor.anchorId).items
  const active = anchor.blocks.filter(b => b.todo).map(b => b.block_id)
  const missing = anchor.blocks.filter(b => b.todo && !saved.some(s => s.local === b.block_id))
  const completed = saved.filter(s => ctx.doc.byId.get(s.id)?.todo?.style?.done)
    .map(s => [s.id,textContent(ctx.doc.byId.get(s.id))])
  ledger.actions(active,completed)
  const prior = ledger.get('add-actions')
  if (prior?.status === 'pending') ensure(prior.hash === plan.hash,'Resume original action insertion')
  if (!missing.length) return
  if (protection.commentsUnknown || saved.some(s => protection.blocked.has(s.id))) return
  const before = rows.get('sec5.sales').items[0].id
  const batch = { childrenId: missing.map(b => b.block_id),descendants: missing }
  const pending = prior?.status === 'pending'
  const { roots,revision,token } = pending ? prior.data : {
    roots: ctx.doc.roots,revision: ctx.doc.revision,token: randomUUID(),
  }
  const index = roots.indexOf(before)
  ensure(index >= 0)
  if (!pending) {
    await ctx.authorize()
    ledger.record('add-actions','pending',{ roots,revision,token })
    try { await client.appendRich(id,revision,token,{ ...batch,index }) }
    catch (error) {
      if (error.definitelyNotSent) { ledger.record('add-actions','not_sent'); throw error }
    }
    ctx.doc = await ctx.read(revision+1)
  }
  const end = index + missing.length
  ensure(ctx.doc.revision > revision && digest(ctx.doc.roots.slice(end)) === digest(roots.slice(index)),
    'Unresolved action insertion')
  const mapping = matchBatch({ ...ctx.doc,roots: ctx.doc.roots.slice(0,end) },batch,roots.slice(0,index))
  const snapshotItems = snapshot({ blocks: missing },ctx.doc,mapping,plan)
  const expected = layout.data.roots.slice()
  expected.splice(expected.indexOf(before),0,...snapshotItems.map(s => s.id))
  transaction(db,() => {
    ledger.save(anchor,snapshotItems,true)
    ledger.record('layout','confirmed',{ roots: expected,identities: identityHash(ledger.blocks()) })
    ledger.record('add-actions','confirmed')
  })
}

async function update(ctx) {
  const { id, client, ledger, plan } = ctx
  const rows = new Map(ledger.blocks().map(row => [row.anchor_id,row]))
  const layout = ledger.get('layout')
  const expected = layout?.data.roots
  ensure(expected && layout.data.identities === identityHash(rows.values()) && rows.size === plan.anchors.length
    && digest(ctx.doc.roots.filter(key => expected.includes(key))) === digest(expected), 'Managed layout changed')
  const protection = await commentProtection(client,id,ctx.doc)
  for (const row of rows.values()) for (const item of row.items)
    ensure(ctx.doc.byId.get(item.id)?.block_type === item.type && ctx.doc.parents.get(item.id) === item.parent,'Missing or moved anchor')
  await reconcileActions(ctx,rows,layout,protection)
  for (const row of ledger.blocks()) rows.set(row.anchor_id,row)
  const conflicts = []
  const work = []
  const mapping = {}
  const checked = new Set()
  for (const anchor of plan.anchors) {
    const row = rows.get(anchor.anchorId)
    ensure(row && row.protected === anchor.protected,'Invalid anchor')
    const saved = anchor.anchorId === 'sec4.actions'
      ? anchor.blocks.map(block => row.items.find(s => s.local === block.block_id)).filter(Boolean) : row.items
    if (saved.length !== anchor.blocks.length && anchor.anchorId === 'sec4.actions') {
      conflicts.push({ anchorId: anchor.anchorId,reason: protection.commentsUnknown ? 'comments_unknown' : 'human_comment_preserved' })
      for (const item of saved) mapping[item.local] = item.id
      continue
    }
    for (const s of saved) {
      ensure(ctx.doc.byId.get(s.id)?.block_type === s.type && !Object.hasOwn(mapping,s.local) && ctx.doc.parents.get(s.id) === s.parent,
        'Missing or moved anchor')
      mapping[s.local] = s.id
    }
    if (anchor.protected) continue
    recoverWrite(ctx,anchor,saved,mapping)
    const diff = diffAnchor(anchor,saved,ctx.doc,plan,protection)
    for (const key of diff.done) checked.add(key)
    if (diff.reason) {
      conflicts.push({ anchorId: anchor.anchorId, reason: diff.reason })
      continue
    }
    if (diff.edits.length || diff.images.length) work.push({ anchor, saved, ...diff })
  }
  ensure(new Set(Object.values(mapping)).size === Object.keys(mapping).length, 'Duplicate block binding')
  const intact = doc => [...checked].every(key => doc.byId.get(key)?.todo?.style?.done === true)
  for (const { anchor, saved, edits, images } of work) {
    // Comments can change independently of the document revision, including during rendering.
    const permitted = async () => {
      if (anchor.anchorId === 'sec4.actions') {
        const fresh = await ctx.read(ctx.doc.revision)
        const newlyDone = saved.filter(s => fresh.byId.get(s.id)?.todo?.style?.done === true)
        if (newlyDone.some(s => edits.some(e => e.block_id === s.id))) {
          ledger.actions(saved.filter(s => s.type === 17).map(s => s.local),
            newlyDone.map(s => [s.id,textContent(fresh.byId.get(s.id))]))
          conflicts.push({ anchorId: anchor.anchorId,reason: 'completed_todo_preserved' })
          return false
        }
        ensure(fresh.revision === ctx.doc.revision,'Concurrent remote change')
      }
      const latest = await commentProtection(client,id,ctx.doc)
      protection.commentsUnknown ||= latest.commentsUnknown
      const reason = protection.commentsUnknown ? 'comments_unknown'
        : saved.some(row => latest.blocked.has(row.id)) ? 'human_comment_preserved' : null
      if (reason) conflicts.push({ anchorId: anchor.anchorId, reason })
      return !reason
    }
    if (edits.length) {
      const content = e => e.update_callout ?? e.update_text_elements.elements.map(run => run.text_run.content).join('')
      const desired = edits.map(e => [e.block_id,digest(content(e))])
      const updated = await applyAndRead(ctx,anchor,desired,checked,permitted,
        (rev,token) => client.batchUpdate(id,rev,token,edits),
        doc => intact(doc) && edits.every(e => {
          const remote = doc.byId.get(e.block_id)
          return digest(remote.callout ?? textContent(remote)) === digest(content(e))
        }))
      if (!updated) continue
      ctx.doc = updated
      recoverWrite(ctx,anchor,saved,mapping)
    }
    for (const image of images) {
      const fileToken = await imageToken(ctx,image)
      const updated = await applyAndRead(ctx,anchor,[[image.blockId,digest(fileToken)]],checked,permitted,
        (rev,token) => client.replaceImage(id,image.blockId,rev,token,{ fileToken,width: image.width,height: image.height }),
        doc => intact(doc) && doc.byId.get(image.blockId)?.image?.token === fileToken)
      if (!updated) break
      ctx.doc = updated
      recoverWrite(ctx,anchor,saved,mapping)
    }
  }
  const final = await ctx.read(ctx.doc.revision)
  ensure(final.revision === ctx.doc.revision && intact(final), 'Concurrent remote change')
  for (const image of plan.images) ensure(valid(final.byId.get(mapping[image.id])?.image?.token),'Incomplete images')
  for (const s of ledger.blocks()) {
    for (const item of s.items) {
      ensure(final.byId.get(item.id)?.block_type === item.type && final.parents.get(item.id) === item.parent)
    }
  }

  return { revision: final.revision, conflicts, commentsUnknown: protection.commentsUnknown }
}

export async function syncDossierToFeishu(options) {
  return runSync(options)
}

export async function confirmUnknownDossier(options,review) {
  ensure(review && typeof review.verify === 'function','Explicit verification required')
  return runSync(options,Object.freeze({ ...review }))
}

async function runSync({ db,client,rasterizer = rasterizeSvgToPng,dossier,target,actor,assertAuthorized,
  isolation,approvedOrigins,visibilityTier,projectionPolicy,dossierKind = 'canonical' },review) {
  const { tenantId,videoId,version } = dossier
  const policy = policyOf({ projectionPolicy,visibilityTier })
  ensure(valid(tenantId) && valid(videoId) && tenantId === actor?.tenantId && tenantId === target?.tenantId
    && valid(actor.personId) && dossierKind === 'canonical' && (policy !== FULL || actor.canViewFunds === true)
    && typeof assertAuthorized === 'function','Unauthorized dossier target')
  target = Object.freeze({ ...target })
  const scope = [tenantId,videoId,dossierKind]
  const checkVersion = () => {
    validateTarget(db,target,videoId,policy,isolation)
    ensure(Number.isSafeInteger(version) && db.prepare('SELECT version FROM videos WHERE tenant_id=? AND video_id=?')
      .get(tenantId,videoId)?.version === version,'Video version mismatch')
  }
  checkVersion()
  const plan = buildDossierV2Plan(dossier,{ projectionPolicy: policy,approvedOrigins })
  // Check the complete rendered payload before reserving a title or creating
  // the remote page. The transport still checks each write independently.
  assertPayloadWritable(db,plan.descendants)
  const ledger = createLedger(db,scope,plan.hash)
  const authorize = async (initial = false) => {
    const binding = ledger.binding()
    if (binding) assertWritable(db,binding.document_id,binding.node_token)
    ensure(await assertAuthorized({ actor,target,tenantId,videoId,version,dossierKind,projectionPolicy: policy,
      action: 'dossier.sync',binding }) === true,'Authorization denied')
    checkVersion()
    if (!initial) ledger.renew()
  }
  const ctx = { db,client,dossier,target,actor,rasterizer,scope,version,plan,ledger,authorize,review }
  await authorize(true)
  ledger.lock(target,version)
  return guardedWrites(authorize,async () => {
    try {
      const binding = await resolveBinding(ctx)
      const id = ctx.id = binding.document_id
      if (binding.layout_version !== plan.layoutVersion) {
        ledger.finish('layout_migration_required',{})
        return { status: 'layout_migration_required',documentId: id }
      }
      await authorize()
      ensure(await client.canEdit(id) === true,'Document ACL denied')
      ctx.read = async min => {
        const doc = inspectDoc(await client.readDoc(id),id,min)
        ledger.observe(doc.revision)
        return doc
      }
      ctx.doc = await ctx.read(binding.last_observed_revision)
      if (!ledger.blocks().length) {
        ensure(!ledger.get('layout') && ledger.operation().plan_hash === plan.hash,'Missing layout')
        ledger.transition('LAYOUT_INITIALIZING')
        ctx.doc = await initialize(ctx)
      }
      ledger.transition('CONTENT_SYNCING')
      const result = await update(ctx)
      await authorize()
      const status = result.conflicts.length || result.commentsUnknown ? 'partial' : 'synced'
      ledger.finish(status,result,result.revision,version)
      return { status,...result,documentId: id,nodeToken: binding.node_token }
    } catch (error) {
      ledger.finish(ledger.binding() ? 'partial' : 'failed',{})
      throw error
    }
  })
}
