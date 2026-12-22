export const lanes={draft:'待审稿',shoot:'待拍摄',receive:'待接原片',edit:'剪辑中',review:'待审片',release:'待发布'}
const stage=(key,text=lanes[key])=>({key,text})
const warning=text=>stage('warning',text)
const activeTasks=v=>(v.publishTasks??[]).filter(t=>v.archiveStatus==='active' && v.latestCut?.rawBindingStatus==='current' &&
  v.latestCut.stage==='fine_cut' && v.latestCut.sourceBound && v.latestCut.approvalId && v.latestCut.status==='approved' &&
  v.latestCut.approvalDecision==='approved' && t.approvalId===v.latestCut.approvalId &&
  ['pending','published'].includes(t.status))
export function progress(v) {
  const tasks=activeTasks(v)
  const published=tasks.filter(t=>t.status==='published').length
  const history=v.publishTasks?.some(t=>t.status==='published' && !tasks.includes(t))
  return [tasks.length && '可见账号 '+published+'/'+tasks.length+' 已发',history && '历史已发'].filter(Boolean).join(' · ')
}
export function classify(v) {
  const {latestCut:c,handoff:h,archiveStatus:a}=v
  if (a==='frozen_revoked' || c?.status==='revoked_frozen') return warning('撤权冻结')
  if (a==='archived') return stage('archive','已归档历史')
  if (a!=='active') return warning('状态异常')
  if (v.manuscriptRequired && !h && v.latestManuscript?.reviewStatus!=='approved')
    return stage('draft',!v.latestManuscript ? '待补稿' : v.latestManuscript.reviewStatus==='returned' ? '待改稿' : '待审稿')
  if (h?.status==='rejected') return stage('shoot','待补链')
  if (c?.rawBindingStatus==='stale') return warning('原片已更新，待核对')
  if (h?.status==='superseded' || c?.status==='superseded') return warning('版本异常，待核对')
  if (!c) {
    if (!h) return stage('shoot',v.shootAt && v.shootAt>new Date(Date.now()+28800000).toISOString().slice(0,16) ? '待拍摄' : '待交原片')
    if (h.status==='submitted') return stage('receive')
    if (h.status==='accepted') return stage('edit','待开剪')
  } else if (h?.status==='accepted' && c.rawBindingStatus==='current' && ['rough_cut','fine_cut'].includes(c.stage)) {
    if (c.status==='uploaded' && !c.sourceBound) return stage('edit','待上传')
    if (c.status==='processing') return stage('edit','处理中')
    if (c.sourceBound && c.stage==='rough_cut' && c.status==='uploaded') return stage('edit','初剪参考')
    if (c.status==='changes_requested') return stage('edit','待返修')
    if (c.sourceBound && c.stage==='fine_cut') {
      if (c.status==='ready_for_review') return stage('review')
      if (c.status==='approved' && c.approvalId && c.approvalDecision==='approved') {
        const tasks=activeTasks(v),done=tasks.filter(t=>t.status==='published').length
        return stage('release',!tasks.length ? '成片库存' : !done ? '待发布' : done===tasks.length ? '已发布' : '部分已发')
      }
    }
  }
  return warning('状态异常，待核对')
}
export function mine(v,id) {
  const {key}=classify(v)
  const can=action=>v.allowedActions?.includes(action)===true
  const c=v.latestCut
  if (key==='draft') return v.latestManuscript?.reviewStatus==='submitted' ? can('manuscript.review') :
    can('manuscript.write') && (!v.latestManuscript || v.latestManuscript.authorPersonId===id)
  if (key==='warning' && v.archiveStatus==='active' && c?.rawBindingStatus==='stale')
    return v.assignedEditorId===id && (can('handoff.accept') || can('cut.upload'))
  if (key==='shoot') return v.assignedShooterId===id && can(v.handoff ? 'handoff.repair' : 'handoff.submit')
  if (key==='receive') return v.assignedEditorId===id && can('handoff.accept')
  if (key==='edit') return v.assignedEditorId===id && c?.status!=='processing' && can('cut.upload')
  if (key==='review') return (c.designatedReviewerId===id || c.actingForReview===true) && (can('review.note') || can('review.approve'))
  return key==='release' && activeTasks(v).some(t=>t.status==='pending' && (t.assignedPublisherId ?
    t.assignedPublisherId===id && t.allowedActions.includes('receipt.write') : t.allowedActions.includes('publish.claim')))
}
