import type {Card,VideoBreakdown} from './model'
export function emptyBreakdown(c: Card, clipId: string): VideoBreakdown {
  return {
    cardId: c.id,
    clipId,
    fourLines: ['', '', '', ''],
    segments: [],
    visualCraft: '',
    editCraft: '',
    missingNotes: '',
    copyCraft: {
      originalRevision: c.scriptVersions.find((x) => x.revision === 1)?.revision,
      shootingRevision: c.shootingRevision,
      transcript: '',
      subtitles: '',
      receiptIds: c.receipts.filter((r) => r.clipId === clipId).map((r) => r.id!),
      hook: '',
      argument: '',
      audience: '',
      cta: '',
    },
  }
}
