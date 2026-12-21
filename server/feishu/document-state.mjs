import { digest, textContent, textField } from './block-builder.mjs'

export function ensure(ok, reason = 'Document verification failed') {
  if (!ok) throw new Error(reason)
}

export function inspectDoc({ blocks, revision }, id, minRevision) {
  ensure(Number.isSafeInteger(revision) && revision > 0 && revision >= minRevision && Array.isArray(blocks))
  const byId = new Map(blocks.map(b => [b.block_id,b]))
  const root = byId.get(id)
  ensure(byId.size === blocks.length && root?.block_type === 1, 'Invalid document root')
  const parents = new Map()
  for (const b of blocks) {
    ensure(typeof b.block_id === 'string' && b.block_id && Array.isArray(b.children ?? []))
    for (const key of b.children ?? []) {
      const child = byId.get(key)
      ensure(key !== id && child && !parents.has(key) && (!child.parent_id || child.parent_id === b.block_id),
        'Invalid document tree')
      parents.set(key,b.block_id)
    }
  }
  ensure(parents.size === blocks.length - 1, 'Incomplete document tree')
  const reachable = [id]
  for (const key of reachable) reachable.push(...byId.get(key).children ?? [])
  ensure(reachable.length === blocks.length,'Disconnected document tree')
  return { byId, roots: root.children ?? [], revision, parents }
}

// Match only a freshly appended batch, never use text or sequence to relocate an existing binding.
export function insertionBatches(plan) {
  const byId = new Map(plan.descendants.map(b => [b.block_id,b]))
  const subtree = id => {
    const block = byId.get(id)
    return [block,...(block.children ?? []).flatMap(subtree)]
  }
  const batches = []
  for (const id of plan.childrenId) {
    const nodes = subtree(id)
    let batch = batches.at(-1)
    ensure(nodes.length <= 100)
    if (!batch || batch.descendants.length + nodes.length > 100) {
      batch = { childrenId: [], descendants: [] }
      batches.push(batch)
    }
    batch.childrenId.push(id)
    batch.descendants.push(...nodes)
  }
  return batches
}

export function matchBatch(doc, batch, prefix) {
  ensure(digest(doc.roots.slice(0,prefix.length)) === digest(prefix) &&
    doc.roots.length === prefix.length + batch.childrenId.length, 'Unexpected insertion range')
  const byId = new Map(batch.descendants.map(b => [b.block_id,b]))
  const mapping = {}
  function visit(local, key) {
    const expected = byId.get(local)
    const actual = doc.byId.get(key)
    ensure(actual?.block_type === expected.block_type && textContent(actual) === textContent(expected)
      && (actual.children?.length ?? 0) === (expected.children?.length ?? 0), 'Unexpected inserted block')
    mapping[local] = key
    expected.children?.forEach((child,i) => visit(child,actual.children[i]))
  }
  batch.childrenId.forEach((local,i) => visit(local,doc.roots[prefix.length+i]))
  return mapping
}

export function commentBlocks(comment) {
  const keys = new Set()
  function visit(value) {
    if (!value || typeof value !== 'object') return
    for (const [key,v] of Object.entries(value)) {
      if (['block_id','blockId','blockID'].includes(key) && typeof v === 'string') keys.add(v)
      else if (key === 'relation' && typeof v === 'string') visit(JSON.parse(v))
      else if (key === 'block_ids' && Array.isArray(v)) v.forEach(x => keys.add(x))
      else if (typeof v === 'object') visit(v)
    }
  }
  visit(comment)
  return [...keys]
}

export async function commentProtection(client, id, doc) {
  const blocked = new Set()
  try {
    const comments = await client.comments(id)
    ensure(Array.isArray(comments))
    for (const comment of comments) {
      if (comment.is_solved === true || comment.is_deleted === true || comment.is_whole === true) continue
      const keys = commentBlocks(comment)
      ensure(keys.length, 'Unlocatable comment')
      for (const key of keys) {
        ensure(doc.byId.has(key))
        const children = [key]
        for (const child of children) {
          ensure(children.length <= doc.byId.size)
          blocked.add(child)
          children.push(...doc.byId.get(child).children ?? [])
        }
        for (let parent = doc.parents.get(key); parent && parent !== id; parent = doc.parents.get(parent)) {
          if (blocked.has(parent)) break
          blocked.add(parent)
        }
      }
    }
    for (const block of doc.byId.values()) {
      if (block.comment_ids?.length || block[textField(block)]?.elements.some(e => e.text_run?.text_element_style?.comment_ids?.length))
        blocked.add(block.block_id)
    }
    return { blocked, commentsUnknown: false }
  } catch { return { blocked, commentsUnknown: true } }
}

function fingerprint(block) {
  const field = textField(block)
  if (field) return digest(block[field].elements)
  if (block.image) return digest(block.image.token ?? null)
  if (block.callout) return digest([block.children,block.callout])
  return digest(block.children ?? [])
}
export function snapshot(anchor, doc, mapping, plan, emptyImages = false) {
  return anchor.blocks.map(block => {
    const id = mapping[block.block_id]
    const actual = doc.byId.get(id)
    ensure(actual?.block_type === block.block_type, 'Missing managed block')
    const image = plan.images.find(img => img.id === block.block_id)
    return { local: block.block_id, id, parent: doc.parents.get(id), type: block.block_type,
      fingerprint: fingerprint(actual), source: image ? (emptyImages ? null : image.hash) : digest(block) }
  })
}

export function diffAnchor(anchor, saved, doc, plan, protection) {
  const edits = [], images = []
  let reason
  const done = []
  ensure(saved.length === anchor.blocks.length, 'Managed shape changed')
  anchor.blocks.forEach((block,i) => {
    const old = saved[i]
    const remote = doc.byId.get(old.id)
    ensure(old.local === block.block_id && old.type === block.block_type && remote?.block_type === old.type
      && doc.parents.get(old.id) === old.parent, 'Managed identity changed')
    if (remote.todo?.style?.done === true) done.push(old.id)
    if (block.todo && (old.completed != null || remote.todo?.style?.done === true)
      && (textContent(remote) !== textContent(block) || old.completed != null && old.completed !== textContent(block))) {
      reason = 'completed_todo_preserved'
      return
    }
    if (!reason && fingerprint(remote) !== old.fingerprint) reason = 'human_edit_preserved'
    if (block.image) {
      const image = plan.images.find(item => item.id === old.local)
      if (!old.source || old.source !== image.hash) images.push({ ...image, blockId: old.id })
      else ensure(remote.image?.token, 'Missing bound image')
    } else if (block.callout && old.source !== digest(block)) {
      edits.push({ block_id:old.id,update_callout:block.callout })
    } else if (old.source !== digest(block)) {
      const field = textField(block)
      ensure(field, 'Managed structure changed')
      edits.push({ block_id: old.id, update_text_elements: { elements: block[field].elements } })
    }
  })
  if (reason === 'completed_todo_preserved') return { reason,edits: [],images: [],done }
  if (protection.commentsUnknown && (edits.length || images.length)) reason = 'comments_unknown'
  if (saved.some(row => protection.blocked.has(row.id))) reason = 'human_comment_preserved'
  return { reason, edits, images, done }
}
