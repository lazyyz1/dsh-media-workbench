import { activeCard, master, receiptsFor, type DB, type Channel, type Card, type Receipt } from './model'
export { extract, parsePost } from './cloudUtils'
export const official: Record<Channel, string> = {
  视频号: 'https://channels.weixin.qq.com/',
  抖音: 'https://creator.douyin.com/',
}
export const composer: Record<Channel, string> = {
  视频号: official.视频号 + 'platform/post/create',
  抖音: official.抖音 + 'creator-micro/content/upload',
}

export type ReadyEvent = {
  type: 'master.approved' | 'publication.recorded' | 'publication.updated' | 'card.canceled' | 'card.restored'
  eventId: string
  card: string
  clipId?: string
  revision?: number
  actorId: string
  occurredAt: string
  ip?: string
  adReady?: boolean
  receipt?: Receipt
  oldKey?: string
  newKey?: string
}
export interface FutureConnector {
  accept(event: ReadyEvent): Promise<void>
}
export function duplicatePost(d: DB, key: string, except?: Receipt) {
  return d.cards.some((c) => c.receipts.some((r) => r !== except && r.key === key))
}
export function finishedEvents(c: Card): ReadyEvent[] {
  const v = master(c)
  if (!activeCard(c) || !v) return []
  const base = { card: c.id, clipId: v.id, revision: v.rev }
  const id = c.id + '/' + v.id
  return [
    {
      ...base,
      type: 'master.approved',
      eventId: id + '/approved',
      occurredAt:
        v.reviewedAt ||
        c.history.find((h) => h.what.includes('通过') && h.what.includes('精剪'))?.when ||
        v.when,
      actorId: v.reviewedBy || '',
      ip: c.ip,
      adReady: c.adReady,
    },
    ...receiptsFor(c).map((r) => ({
      ...base,
      type: 'publication.recorded' as const,
      eventId: id + '/' + r.account,
      receipt: { ...r },
      occurredAt: r.confirmedAt || r.at,
      actorId: r.by,
    })),
  ]
}
export function transitionEvents(before: Card, after: Card, operationId: string): ReadyEvent[] {
  const last = after.history[0]
  if (!!before.canceled !== !!after.canceled) {
    const type = after.canceled ? 'card.canceled' : 'card.restored'
    return [
      {
        type,
        eventId: operationId + '/' + after.id + '/' + type,
        card: after.id,
        occurredAt: last?.when || '',
        actorId: last?.actorId || '',
      },
    ]
  }
  const old = finishedEvents(before),
    out: ReadyEvent[] = []
  for (const e of finishedEvents(after)) {
    const prev = old.find((x) => x.eventId === e.eventId)
    const eventId = operationId + '/' + e.eventId
    if (!prev) out.push({ ...e, eventId })
    else if (e.receipt && prev.receipt && prev.receipt.key !== e.receipt.key) {
      out.push({
        ...e,
        eventId,
        type: 'publication.updated',
        oldKey: prev.receipt.key,
        newKey: e.receipt.key,
        occurredAt: e.receipt.correctedAt || last.when,
        actorId: e.receipt.correctedBy || last.actorId || '',
      })
    }
  }
  return out
}
