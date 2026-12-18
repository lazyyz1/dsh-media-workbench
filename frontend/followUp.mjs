// Handoff runs on a platform release, never a title. The imported historical
// report has no production assignment; it is not an employee's new task.
export function needsDecision(v) {
 return !!v.cardId && !v.modeDemo && !!v.pending
}
export function needsMetrics(v,obs) {
 if (!v.cardId || v.modeDemo || v.pending) return false
 const kind=v.purpose==='paid'?'ad':'organic'
 return !obs.some(r=>r.id===v.id && r.type===kind)
}
export function followUp(v,obs) {
 return needsDecision(v)||needsMetrics(v,obs)
}
