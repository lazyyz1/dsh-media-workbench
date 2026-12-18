import { parseCloudLink, redactPasscodeText } from '../parsers/cloud-links.mjs'

const id = value => typeof value === 'string' && value.trim() !== '' && value === value.trim()
const hasRole = (actor, role) => id(actor?.id) && actor.role === role
const active = card => !card.canceled && !['draft', 'done'].includes(card.stage)
const cutting = card => ['shoot', 'receive', 'edit', 'rough'].includes(card.stage)

export function assignCrew(card, shooter, editor) {
  if (!id(card.id) || card.canceled || (card.stage && !['draft', 'shoot'].includes(card.stage))
      || !hasRole(shooter, 'shooter') || !hasRole(editor, 'editor') || shooter.id === editor.id)
    throw new Error('Invalid crew assignment')
  if (card.linkIssue && card.shooterId !== shooter.id) throw new Error('Original shooter must repair the link')
  if (card.slot) minute(card.slot)
  return { ...card, shooterId: shooter.id, editorId: editor.id, stage: 'shoot' }
}

function assigned(card, actor, role) {
  return active(card) && hasRole(actor, role) && actor.id === card[role + 'Id']
    && card.editorId !== card.shooterId
}

function safeMemo(text, code) {
  const clean = redactPasscodeText(text)
  return (code ? clean.replaceAll(new RegExp(RegExp.escape(code), 'gi'), '[redacted]') : clean).trim().slice(0, 300)
}

export function provideRaw(card, actor, text, memo = card.memo ?? '') {
  if (!assigned(card, actor, 'shooter') || !id(card.editorId) || !['shoot', 'receive', 'edit'].includes(card.stage))
    throw new Error('Only the designated shooter may provide footage')
  const share = parseCloudLink(text)
  if (share.kind !== 'share') throw new Error('Cloud share required')
  const rawVersion = (card.rawVersion ?? 0) + 1
  if (!Number.isSafeInteger(rawVersion) || rawVersion < 1) throw new Error('Invalid raw version')
  return {
    ...card, rawVersion, share, memo: safeMemo(safeMemo(memo, card.share?.passcode), share.passcode),
    acceptedBy: null, acceptedVersion: null, linkIssue: null, stage: 'receive',
  }
}

export function receiveFootage(card, actor, expectedVersion, issue = '') {
  if (!assigned(card, actor, 'editor') || card.stage !== 'receive' || !card.share
      || !Number.isSafeInteger(expectedVersion) || expectedVersion !== card.rawVersion || card.acceptedBy)
    throw new Error('Unauthorized or stale handoff')
  if (issue.trim()) {
    return { ...card, share: null, linkIssue: safeMemo(issue, card.share.passcode), stage: 'shoot' }
  }
  return { ...card, acceptedBy: actor.id, acceptedVersion: expectedVersion, stage: 'edit' }
}

export function canDeliver(card, actor) {
  return assigned(card, actor, 'editor') && ['edit', 'rough'].includes(card.stage) && !!card.share
    && card.acceptedBy === actor.id && card.acceptedVersion === card.rawVersion
}

export function deliverBatch(cards, actor, text) {
  const first = cards[0]
  if (!id(first?.shootGroupId) || !first.slot || !id(first.speakerId)
      || new Set(cards.map(c => c.id)).size !== cards.length
      || cards.some(c => c.stage !== 'shoot' || c.shootGroupId !== first.shootGroupId
        || c.slot !== first.slot || c.speakerId !== first.speakerId || c.place !== first.place))
    throw new Error('Incompatible shooting session')
  return cards.map(card => provideRaw(card, actor, text))
}

export function ownerId(card) {
  if (!active(card)) return null
  switch (card.stage) {
    case 'shoot': return card.shooterId
    case 'receive': case 'edit': case 'rough': return card.editorId
    case 'review': return card.reviewerId
    case 'release': return card.publisherId
    default: throw new Error('Invalid stage')
  }
}

export function currentTask(card, now) {
  if (!active(card)) return null
  minute(now)
  if (card.stage !== 'shoot') return card.stage === 'rough' ? 'finish_edit' : card.stage
  if (card.linkIssue) return 'repair_link'
  return !card.slot ? 'schedule' : now < card.slot ? 'read_script' : 'provide_raw'
}

export function attention(card, now) {
  if (!active(card)) return null
  minute(now)
  if (card.linkIssue) return 'repair_link'
  if (card.stage !== 'release' && card.due && card.due < now) return 'overdue'
  if (card.stage === 'shoot' && card.slot && card.slot <= now) return 'shoot_due'
  return null
}

// All wall-clock minutes refer to the same UTC+8 business calendar.
function minute(value) {
  const time = Date.parse(value + ':00Z')
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(value) || !Number.isFinite(time)
      || new Date(time).toISOString().slice(0, 16) !== value) throw new Error('Invalid business time')
  return time / 60000
}

export function scheduleEdit(cards, card, actor, editSlot, due, minutes = 1) {
  const manager = hasRole(actor, 'boss') || hasRole(actor, 'ops')
  if (!active(card) || !cutting(card) || !id(card.editorId)
      || (!manager && (!assigned(card, actor, 'editor') || due !== card.due)))
    throw new Error('Unauthorized schedule change')
  const start = minute(editSlot)
  if (!Number.isSafeInteger(minutes) || minutes < 1 || (card.slot && start < minute(card.slot))
      || (due && start + minutes > minute(due))) throw new Error('Invalid edit interval')
  for (const other of cards) {
    if (other.id === card.id || !active(other) || !cutting(other) || !other.editSlot
        || other.editorId !== card.editorId) continue
    const from = minute(other.editSlot)
    if (start < from + (other.minutes ?? 1) && from < start + minutes) throw new Error('Editor conflict')
  }
  return { ...card, editSlot, due, minutes, scheduledBy: actor.id }
}

export function weekOf(day, offset = 0) {
  if (!Number.isSafeInteger(offset)) throw new Error('Invalid week offset')
  const time = minute(day + 'T00:00') * 60000
  const monday = time + (offset * 7 - (new Date(time).getUTCDay() + 6) % 7) * 86400000
  return Array.from({ length: 7 }, (_, i) => new Date(monday + i * 86400000).toISOString().slice(0, 10))
}

export function milestones(card) {
  if (card.canceled || card.stage === 'draft') return []
  const rows = []
  const final = ['release', 'done'].includes(card.stage)
  if (card.slot) rows.push({ kind: 'shoot', at: card.slot, by: card.shooterId, done: !!card.rawVersion })
  if (card.editSlot) rows.push({ kind: 'edit', at: card.editSlot, by: card.editorId,
    done: final || ['rough', 'review'].includes(card.stage) })
  if (card.due) rows.push({ kind: 'due', at: card.due,
    by: card.stage === 'review' ? card.reviewerId : card.editorId, done: final })
  for (const r of card.receipts ?? []) rows.push({ kind: 'post', at: r.at, by: r.publisherId, done: true })
  return rows
}

// Grants are resolved by the service for the final version and destination account.
export function publicationActors(task, publisher, recorder) {
  if (task.stage !== 'release' || task.canceled || !id(task.accountId) || !id(publisher?.id) || !id(recorder?.id)
      || !['boss', 'editor', 'ops'].includes(publisher.role) || publisher.id !== task.publisherId
      || !Array.isArray(publisher.publishAccounts) || !publisher.publishAccounts.includes(task.accountId)
      || (publisher.id === recorder.id ? publisher.role !== recorder.role
        : !['editor', 'ops'].includes(recorder.role) || !Array.isArray(recorder.recordAccounts)
          || !recorder.recordAccounts.includes(task.accountId)))
    throw new Error('Invalid publication actors')
  return { publisherId: publisher.id, recordedBy: recorder.id }
}
