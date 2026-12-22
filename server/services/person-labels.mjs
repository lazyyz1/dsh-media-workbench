import { label } from './crew.mjs'

// Called after session and navigation checks. Labels never participate in grants.
export function selfLabel(db,{tenantId,personId,employmentEpoch}) {
  const row=db.prepare(`SELECT display_name FROM crew_display_labels
    WHERE tenant_id=? AND person_id=? AND employment_epoch=?`).get(tenantId,personId,employmentEpoch)
  const {displayName}=label(personId,row?.display_name)
  return displayName ? {displayName} : {}
}

const reviewers=['acting_reviewer','ops','boss']
const managers=['ops','boss']
const publishers=['editor',...managers]

// Keep separate dictionaries for each record. The same ID can be actively
// assigned on a card but unprovable on a historical receipt or another account.
function references(card,refs,targets) {
  const {projectId,businessLine,videoId,accountId}=card
  const active=card.archiveStatus==='active'
  function add(record,field,roles,proof,account=accountId) {
    if (!record) return
    const target=record.personLabels ??= Object.create(null)
    const id=record[field]
    // Schema 4 stores no epoch on ordinary historical actions. Fail closed.
    if (!id || !proof) return
    const index=targets.push(target)-1
    refs.push({index,id,projectId,businessLine,videoId,account,roles,
      approval:typeof proof==='string' ? proof : null})
  }
  add(card,'assignedShooterId',['shooter'],active)
  add(card,'assignedEditorId',['editor'],active)
  add(card,'assignedReviewerId',reviewers,active)
  for (const m of card.manuscripts ?? []) add(m,'authorPersonId',managers,false)
  for (const cut of card.cuts ?? (card.latestCut ? [card.latestCut] : [])) {
    const current=active && cut===card.latestCut && cut.status==='ready_for_review'
    add(cut,'designatedReviewerId',reviewers,current)
    for (const n of cut.notes ?? []) {
      add(n,'authorPersonId',reviewers,false)
      add(n,'resolvedByPersonId',reviewers,false)
    }
    for (const d of cut.delegations ?? []) {
      add(d,'actingReviewerId',['acting_reviewer'],current)
      add(d,'delegatorId',reviewers,current)
    }
    // Only a delegated approval has a historical epoch witness.
    add(cut.approval,'reviewerId',reviewers,cut.approval?.approvalId)
  }
  for (const task of card.publishTasks) {
    add(task,'assignedPublisherId',publishers,active && task.status==='pending' &&
      card.latestCut?.approvalId===task.approvalId,task.accountId)
    for (const row of [task,...task.revisions ?? []]) {
      add(row,'actualPublisherId',publishers,false,task.accountId)
      add(row,'recordedByPersonId',publishers,false,task.accountId)
    }
  }
}

export function attachLabels({db,tenant},cards) {
  const refs=[],targets=[]
  for (const card of cards) references(card,refs,targets)
  if (!refs.length) return
  const now=Date.now()
  const rows=db.prepare(`WITH refs AS (SELECT value AS ref FROM json_each(?))
    SELECT DISTINCT ref->>'index' idx,p.person_id id,l.display_name name
    FROM refs JOIN media_principals p ON p.person_id=ref->>'id'
    JOIN crew_display_labels l USING(tenant_id,person_id,employment_epoch)
    JOIN media_role_grants r USING(tenant_id,person_id,employment_epoch,grant_version,authz_version)
    JOIN media_account_grants a USING(tenant_id,person_id,employment_epoch,grant_version,authz_version,project_id,business_line)
    WHERE p.tenant_id=? AND p.employment_status='active' AND json_type(p.plugin_roles)='array'
      AND EXISTS(SELECT 1 FROM json_each(p.plugin_roles) WHERE value='member')
      AND r.project_id=ref->>'projectId' AND r.business_line=ref->>'businessLine' AND a.account_id=ref->>'account'
      AND (r.video_id IS NULL OR r.video_id=ref->>'videoId')
      AND r.role IN (SELECT value FROM json_each(ref,'$.roles'))
      AND a.revoked_at IS NULL AND r.revoked_at IS NULL
      AND (a.expires_at IS NULL OR a.expires_at>?) AND (r.expires_at IS NULL OR r.expires_at>?)
      AND (ref->>'approval' IS NULL OR EXISTS(
        SELECT 1 FROM approvals h JOIN acting_reviewer_delegations d ON d.tenant_id=h.tenant_id
          AND d.video_id=h.video_id AND d.cut_version_id=h.cut_version_id AND d.delegation_id=h.acting_delegation_id
        WHERE h.tenant_id=p.tenant_id AND h.video_id=ref->>'videoId' AND h.approval_id=ref->>'approval'
          AND h.reviewer_person_id=p.person_id AND d.acting_reviewer_person_id=p.person_id
          AND d.employment_epoch=p.employment_epoch))`).all(JSON.stringify(refs),tenant,now,now)
  for (const {idx,id,name} of rows) {
    const {displayName}=label(id,name)
    if (displayName) targets[idx][id]=displayName
  }
}
