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
  const { ledger, target, client, version, authorize, scope } = ctx
  const { spaceId, parentNodeToken } = target
  const prior = ledger.binding()
  const intent = ledger.get('node')
  const parent = await client.node(parentNodeToken)
  ensure(parent?.space_id === spaceId && parent.node_token === parentNodeToken && valid(parent.obj_token)
    && parent.obj_type === 'docx' && await client.canEdit(parent.obj_token) === true, 'Parent ACL denied')
  if (prior) {
    ensure(prior.space_id === spaceId && prior.parent_node_token === parentNodeToken && prior.video_version <= version
      && intent?.status === 'bound' && intent.data.node === prior.node_token && intent.data.document === prior.document_id,
    'Unexpected binding')
    checkNode(await client.node(prior.node_token),target,prior.node_token,prior.document_id)
    return prior
  }
  ensure(!intent || intent.status !== 'bound' && intent.data.target === digest([spaceId,parentNodeToken]),
    'Cannot recover binding')
  const title = intent?.data.title ?? [scope[1],scope[2],target.testStamp ?? '',randomUUID()].filter(Boolean).join(' · ')
  const data = { title, target: digest([spaceId,parentNodeToken]) }
  const find = async () => {
    const children = await client.children(spaceId,parentNodeToken)
    const matches = children.filter(node => node.title === title)
    ensure(matches.length <= 1 && !children.some(node => node.title?.startsWith(scope[1] + ' · ' + scope[2] + ' · ')
      && node.title !== title && !target.testStamp), 'Ambiguous document candidates')
    return matches[0]
  }
  let node = await find()
  ensure(!node || intent, 'Unbound remote node')
  if (!node) {
    ensure(!intent || intent.status === 'not_sent', 'Node outcome unknown')
    await authorize()
    ledger.record('node','pending',data)
    try { node = await client.create(spaceId,parentNodeToken,title) }
    catch (error) {
      if (error.definitelyNotSent) {
        ledger.record('node','not_sent',data)
        throw error
      }
      node = await find()
      if (!node) throw error
    }
  }
  ensure(valid(node?.node_token) && valid(node.obj_token), 'Missing node identity')
  const verified = await client.node(node.node_token)
  checkNode(verified,target,node.node_token,node.obj_token)
  ensure(verified.title === title && verified.obj_token !== parent.obj_token, 'Unexpected node identity')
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
      ledger.save(anchor,snapshot(anchor,doc,mapping,plan,true),doc.revision,true)
    }
    ledger.record('layout','confirmed',{ roots: expected, identities: identityHash(ledger.blocks()) })
  })
  return doc
}

function identityHash(rows) {
  return digest([...rows].sort((a,b) => a.anchor_id < b.anchor_id ? -1 : a.anchor_id > b.anchor_id ? 1 : 0).map(row => [
    row.anchor_id,row.block_id,JSON.parse(row.structure_json).map(s => [s.local,s.id,s.type,s.parent]),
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
    ensure(i >= 0 && remote && digest(remote.image ? remote.image.token : textContent(remote)) === hash,
      'Write outcome conflicts with remote content')
    saved[i] = next[i]
  }
  transaction(db, () => {
    ledger.renew()
    ledger.save(anchor,saved,doc.revision)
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
  try { fileToken = await client.uploadImage(image.blockId,bytes) }
  catch (error) {
    if (error.definitelyNotSent) ledger.record(key,'not_sent')
    else await read(doc.revision)
    throw error
  }
  ensure(valid(fileToken),'Missing media token')
  ledger.record(key,'confirmed',{ fileToken })
  return fileToken
}

async function update(ctx) {
  const { db, id, client, ledger, plan } = ctx
  const rows = new Map(ledger.blocks().map(row => [row.anchor_id,row]))
  const layout = ledger.get('layout')
  const expected = layout?.data.roots
  ensure(expected && layout.data.identities === identityHash(rows.values()) && rows.size === plan.anchors.length
    && digest(ctx.doc.roots.filter(key => expected.includes(key))) === digest(expected), 'Managed layout changed')
  const protection = await commentProtection(client,id,ctx.doc)
  const conflicts = []
  const work = []
  const mapping = {}
  const checked = new Set()
  for (const anchor of plan.anchors) {
    const row = rows.get(anchor.anchorId)
    ensure(row && !!row.protected === anchor.protected && row.revision <= ctx.doc.revision, 'Invalid anchor')
    const saved = JSON.parse(row.structure_json)
    ensure(saved.some(s => s.id === row.block_id))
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
  ensure(new Set(Object.values(mapping)).size === plan.descendants.length, 'Duplicate block binding')
  const intact = doc => [...checked].every(key => doc.byId.get(key)?.todo?.style?.done === true)
  for (const { anchor, saved, edits, images } of work) {
    // Comments can change independently of the document revision, including during rendering.
    const permitted = async () => {
      const latest = await commentProtection(client,id,ctx.doc)
      protection.commentsUnknown ||= latest.commentsUnknown
      const reason = protection.commentsUnknown ? 'comments_unknown'
        : saved.some(row => latest.blocked.has(row.id)) ? 'human_comment_preserved' : null
      if (reason) conflicts.push({ anchorId: anchor.anchorId, reason })
      return !reason
    }
    if (edits.length) {
      const desired = edits.map(e => [e.block_id,digest(e.update_text_elements.elements[0].text_run.content)])
      const updated = await applyAndRead(ctx,anchor,desired,checked,permitted,
        (rev,token) => client.batchUpdate(id,rev,token,edits),
        doc => intact(doc) && edits.every(e => textContent(doc.byId.get(e.block_id)) === e.update_text_elements.elements[0].text_run.content))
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
    for (const item of JSON.parse(s.structure_json)) {
      ensure(final.byId.get(item.id)?.block_type === item.type && final.parents.get(item.id) === item.parent)
    }
  }
  transaction(db, () => {
    ledger.renew()
    db.prepare(`UPDATE dossier_blocks SET revision=? WHERE tenant_id=? AND video_id=? AND visibility_tier=? AND protected=0`)
      .run(final.revision,...ctx.scope)
  })
  return { revision: final.revision, conflicts, commentsUnknown: protection.commentsUnknown }
}

export async function syncDossierToFeishu({ db, client, rasterizer = rasterizeSvgToPng, dossier, target,
  actor, assertAuthorized, visibilityTier = 'sanitized' }) {
  const { tenantId, videoId, version } = dossier
  ensure(valid(tenantId) && tenantId === actor?.tenantId && tenantId === target?.tenantId
    && valid(actor.personId) && valid(target.spaceId) && valid(target.parentNodeToken)
    && visibilityTier === target.visibilityTier && (visibilityTier === 'sanitized' || actor.canViewFunds === true)
    && (!target.testStamp || videoId === 'TEST-LIVE-001' && /^\d{13}$/.test(target.testStamp))
    && typeof assertAuthorized === 'function', 'Unauthorized dossier target')
  const scope = [tenantId,videoId,visibilityTier]
  const checkVersion = () => ensure(Number.isSafeInteger(version) &&
    db.prepare('SELECT version FROM videos WHERE tenant_id=? AND video_id=?').get(tenantId,videoId)?.version === version,
  'Video version mismatch')
  checkVersion()
  const plan = buildDossierV2Plan(dossier,{ visibilityTier })
  const ledger = createLedger(db,scope,plan.hash)
  const authorize = async (initial = false) => {
    ensure(await assertAuthorized({ actor, target, tenantId, videoId, version, visibilityTier, action: 'dossier.sync',
      binding: ledger.binding() }) === true, 'Authorization denied')
    checkVersion()
    if (!initial) ledger.renew()
  }
  const ctx = { db, client, dossier, target, rasterizer, scope, version, plan, ledger, authorize }
  await authorize(true)
  ledger.lock(target)
  try {
    const binding = await resolveBinding(ctx)
    const id = ctx.id = binding.document_id
    await authorize()
    ensure(await client.canEdit(id) === true, 'Document ACL denied')
    ctx.read = async min => {
      const doc = inspectDoc(await client.readDoc(id),id,min)
      ledger.renew()
      return doc
    }
    ctx.doc = await ctx.read(binding.revision)
    if (!ledger.blocks().length) {
      ensure(!ledger.get('layout') && binding.plan_hash === plan.hash, 'Missing layout')
      ctx.doc = await initialize(ctx)
    }
    const result = await update(ctx)
    checkVersion()
    const status = result.conflicts.length || result.commentsUnknown ? 'partial' : 'synced'
    ledger.finish(status,result,result.revision,version)
    return { status, ...result, documentId: id, nodeToken: binding.node_token }
  } catch (error) {
    ledger.finish(ledger.binding() ? 'partial' : 'failed',{})
    throw error
  }
}
