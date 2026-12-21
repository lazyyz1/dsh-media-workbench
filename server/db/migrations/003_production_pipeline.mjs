// Keep each CREATE definition identical to sqlite_schema.sql for migration verification.
const tenant = 'tenant_id TEXT NOT NULL'
const video = 'FOREIGN KEY(tenant_id,video_id) REFERENCES videos(tenant_id,video_id)'
const cut = 'FOREIGN KEY(tenant_id,video_id,cut_version_id) REFERENCES cut_versions(tenant_id,video_id,cut_version_id)'
const person = name => `FOREIGN KEY(tenant_id,${name}) REFERENCES media_principals(tenant_id,person_id)`
const integer = (name, required = false, min = 0) =>
  `${name} INTEGER${required ? ' NOT NULL' : ''} CHECK(${name} BETWEEN ${min} AND 9007199254740991)`
const positive = name => integer(name,true,1)
const counters = names => names.split(' ').map(name => integer(name)).join(',\n  ')
const hash = name => `${name} TEXT NOT NULL CHECK(length(${name})=64 AND ${name} NOT GLOB '*[^0-9a-fA-F]*')`
const day = name => `length(${name})=10 AND date(${name},'+0 days') IS ${name}`
const businessDate = `business_date TEXT NOT NULL CHECK(${day('business_date')})`
const created = integer('created_at',true)
const times = `${created}, ${integer('updated_at',true)}`
const versions = `${integer('employment_epoch',true)}, ${integer('grant_version',true)}, ${positive('authz_version')}`
const policy = "publish_policy_mode TEXT NOT NULL CHECK(publish_policy_mode IN ('editor_publish','ops_publish','mixed'))"
const assetKind = `asset_kind TEXT NOT NULL CHECK(asset_kind IN
    ('source_video','proxy_720p','audio_64k','keyframe','ad_screenshot','ad_spreadsheet','funnel_chart'))`
const storage = `bucket TEXT NOT NULL CHECK(length(bucket)>0), region TEXT NOT NULL CHECK(length(region)>0),
  object_key TEXT NOT NULL CHECK(length(object_key)>0)`
const platformAccount = 'platform TEXT NOT NULL, account_id TEXT NOT NULL'
const account = 'FOREIGN KEY(tenant_id,platform,account_id) REFERENCES media_platform_accounts(tenant_id,platform,account_id)'
const attribution = `attribution_level TEXT NOT NULL CHECK(attribution_level IN ('exact_video','mixed_unattributed'))
    CHECK((attribution_level='mixed_unattributed') = (video_id IS NULL))`
const confirmation = `staging_status TEXT NOT NULL CHECK(staging_status IN ('candidate','confirmed','rejected','conflict_halted')),
  confirmed_by_person_id TEXT, ${integer('confirmed_at')}, ${created},
  CHECK(staging_status<>'confirmed' OR (confirmed_by_person_id IS NOT NULL AND confirmed_at IS NOT NULL)),
  ${person('confirmed_by_person_id')}`

// SQLite REPLACE can bypass DELETE triggers when recursive_triggers is off.
function preventReplacement(table, match, message = 'Cannot replace record') {
  return `CREATE TRIGGER preserve_${table}_INSERT BEFORE INSERT ON ${table}
    WHEN EXISTS(SELECT 1 FROM ${table} WHERE tenant_id=NEW.tenant_id AND (${match}))
    BEGIN SELECT RAISE(ABORT,'${message}'); END;`
}

function appendOnly(table, match) {
  const guards = ['UPDATE','DELETE'].map(event =>
    `CREATE TRIGGER preserve_${table}_${event} BEFORE ${event} ON ${table}
    BEGIN SELECT RAISE(ABORT,'Append only'); END;`).join('\n')
  return guards + '\n' + preventReplacement(table,match,'Append only')
}

const production = `
CREATE INDEX live_role_grants ON media_role_grants(tenant_id,person_id,employment_epoch,grant_version,authz_version,
  project_id,business_line,video_id) WHERE revoked_at IS NULL;
CREATE INDEX live_account_grants ON media_account_grants(tenant_id,person_id,employment_epoch,grant_version,authz_version,
  project_id,business_line,account_id) WHERE revoked_at IS NULL;
CREATE TABLE video_number_sequences(
  ${tenant}, ip_prefix TEXT NOT NULL CHECK(ip_prefix IN ('DZ','TG','SS')),
  date_code TEXT NOT NULL CHECK(length(date_code)=6 AND date_code NOT GLOB '*[^0-9]*'
    AND strftime('%Y%m%d', '20'||substr(date_code,1,2)||'-'||substr(date_code,3,2)||'-'||substr(date_code,5,2),'+0 days') IS ('20'||date_code)),
  ${integer('last_sequence',true)}, PRIMARY KEY(tenant_id,ip_prefix,date_code)
) STRICT;
CREATE TRIGGER advance_sequence BEFORE UPDATE ON video_number_sequences
  WHEN NEW.last_sequence<=OLD.last_sequence OR (NEW.tenant_id,NEW.ip_prefix,NEW.date_code)<>(OLD.tenant_id,OLD.ip_prefix,OLD.date_code)
  BEGIN SELECT RAISE(ABORT,'Sequence must advance'); END;
CREATE TRIGGER keep_sequence BEFORE DELETE ON video_number_sequences
  BEGIN SELECT RAISE(ABORT,'Permanent sequence'); END;
CREATE TRIGGER prevent_sequence_replacement BEFORE INSERT ON video_number_sequences
  WHEN EXISTS(SELECT 1 FROM video_number_sequences WHERE tenant_id=NEW.tenant_id AND ip_prefix=NEW.ip_prefix AND date_code=NEW.date_code
    AND last_sequence>=NEW.last_sequence)
  BEGIN SELECT RAISE(ABORT,'Sequence must advance'); END;
CREATE TABLE video_cards(
  ${tenant}, video_id TEXT NOT NULL,
  destination_id TEXT NOT NULL CHECK(destination_id IN ('duanzong_b','duanzong_c','shanshi_b')),
  topic_title TEXT NOT NULL, ${businessDate}, creator_person_id TEXT NOT NULL,
  assigned_shooter_id TEXT, assigned_editor_id TEXT, assigned_reviewer_id TEXT,
  scheduled_date TEXT CHECK(${day('scheduled_date')}),
  edit_window_start_min INTEGER, edit_window_end_min INTEGER,
  parent_video_id TEXT, remake_variable TEXT, ${policy},
  archive_status TEXT NOT NULL CHECK(archive_status IN ('active','frozen_revoked','archived')), ${times},
  PRIMARY KEY(tenant_id,video_id), ${video}, ${person('creator_person_id')},
  ${person('assigned_shooter_id')}, ${person('assigned_editor_id')}, ${person('assigned_reviewer_id')},
  FOREIGN KEY(tenant_id,parent_video_id) REFERENCES videos(tenant_id,video_id),
  CHECK(assigned_shooter_id<>assigned_editor_id), CHECK(parent_video_id<>video_id),
  CHECK((parent_video_id IS NULL)=(remake_variable IS NULL)),
  CHECK((edit_window_start_min IS NULL AND edit_window_end_min IS NULL) OR
    (scheduled_date IS NOT NULL AND assigned_editor_id IS NOT NULL AND edit_window_start_min IS NOT NULL
     AND edit_window_end_min IS NOT NULL AND edit_window_start_min>=0 AND edit_window_end_min<=1440
     AND edit_window_start_min<edit_window_end_min))
) STRICT;
CREATE INDEX cards_by_editor ON video_cards(tenant_id,assigned_editor_id,scheduled_date,edit_window_start_min);
CREATE INDEX cards_by_shooter ON video_cards(tenant_id,assigned_shooter_id,business_date);
${['INSERT','UPDATE'].map(event => `CREATE TRIGGER prevent_overlap_${event} BEFORE ${event} ON video_cards
  WHEN NEW.archive_status='active' AND EXISTS(SELECT 1 FROM video_cards WHERE tenant_id=NEW.tenant_id
    AND assigned_editor_id=NEW.assigned_editor_id AND scheduled_date=NEW.scheduled_date AND video_id<>NEW.video_id
    AND archive_status='active' AND edit_window_start_min<NEW.edit_window_end_min AND edit_window_end_min>NEW.edit_window_start_min)
  BEGIN SELECT RAISE(ABORT,'Editor conflict'); END;`).join('\n')}
CREATE TABLE remake_requests(
  ${tenant}, remake_id TEXT NOT NULL, parent_video_id TEXT NOT NULL, child_video_id TEXT,
  changed_variable TEXT NOT NULL CHECK(length(trim(changed_variable))>0), hypothesis TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('draft','submitted','approved','rejected','created','cancelled')), ${times},
  PRIMARY KEY(tenant_id,remake_id), UNIQUE(tenant_id,child_video_id), UNIQUE(tenant_id,child_video_id,remake_id),
  CHECK(parent_video_id<>child_video_id),
  FOREIGN KEY(tenant_id,parent_video_id) REFERENCES videos(tenant_id,video_id),
  FOREIGN KEY(tenant_id,child_video_id) REFERENCES videos(tenant_id,video_id)
) STRICT;
CREATE TABLE manuscript_revisions(
  ${tenant}, video_id TEXT NOT NULL, ${positive('revision_no')},
  content_markdown TEXT NOT NULL, ${hash('content_sha256')}, author_person_id TEXT NOT NULL,
  review_status TEXT NOT NULL CHECK(review_status IN ('draft','submitted','approved','superseded')),
  source_remake_id TEXT, ${created}, PRIMARY KEY(tenant_id,video_id,revision_no), ${video}, ${person('author_person_id')},
  FOREIGN KEY(tenant_id,video_id,source_remake_id) REFERENCES remake_requests(tenant_id,child_video_id,remake_id)
) STRICT;
CREATE TABLE external_brief_exports(
  ${tenant}, export_id TEXT NOT NULL, video_id TEXT NOT NULL, ${positive('source_manuscript_rev')}, ${positive('source_version')},
  ${hash('content_sha256')}, payload_json TEXT NOT NULL CHECK(json_valid(payload_json) AND json_type(payload_json)='object'),
  status TEXT NOT NULL CHECK(status IN ('previewed','approved','exported','invalidated')),
  approved_by_person_id TEXT, ${integer('approved_at')}, ${integer('exported_at')}, ${created},
  PRIMARY KEY(tenant_id,export_id), ${video}, ${person('approved_by_person_id')},
  CHECK(status NOT IN ('approved','exported') OR (approved_by_person_id IS NOT NULL AND approved_at IS NOT NULL)),
  CHECK(status<>'exported' OR exported_at IS NOT NULL),
  FOREIGN KEY(tenant_id,video_id,source_manuscript_rev) REFERENCES manuscript_revisions(tenant_id,video_id,revision_no)
) STRICT;
CREATE TABLE media_credentials(
  ${tenant}, credential_id TEXT NOT NULL, object_type TEXT NOT NULL CHECK(object_type='shoot_handoff'),
  object_id TEXT NOT NULL, key_version TEXT NOT NULL CHECK(length(key_version)>0), iv_b64 TEXT NOT NULL,
  ciphertext_b64 TEXT NOT NULL, auth_tag_b64 TEXT NOT NULL, ${hash('aad_sha256')},
  created_by_person_id TEXT NOT NULL, ${integer('revoked_at')}, ${created}, PRIMARY KEY(tenant_id,credential_id),
  UNIQUE(tenant_id,credential_id,object_id), ${person('created_by_person_id')}
) STRICT;
CREATE UNIQUE INDEX live_credential ON media_credentials(tenant_id,object_type,object_id) WHERE revoked_at IS NULL;
CREATE TRIGGER permanent_revocation BEFORE UPDATE OF revoked_at ON media_credentials
  WHEN OLD.revoked_at IS NOT NULL AND NEW.revoked_at IS NOT OLD.revoked_at
  BEGIN SELECT RAISE(ABORT,'Revoked credential'); END;
${preventReplacement('media_credentials',`credential_id=NEW.credential_id OR
      (object_type=NEW.object_type AND object_id=NEW.object_id AND revoked_at IS NULL AND NEW.revoked_at IS NULL)`)}
CREATE TABLE credential_access_audit(
  ${tenant}, audit_id TEXT NOT NULL, person_id TEXT NOT NULL, credential_id TEXT, ${hash('target_sha256')},
  action TEXT NOT NULL CHECK(action IN ('write','read')), outcome TEXT NOT NULL CHECK(outcome IN ('granted','denied')),
  ${created}, PRIMARY KEY(tenant_id,audit_id), CHECK(outcome='denied' OR credential_id IS NOT NULL),
  FOREIGN KEY(tenant_id,credential_id) REFERENCES media_credentials(tenant_id,credential_id)
) STRICT;
CREATE INDEX credential_history ON credential_access_audit(tenant_id,credential_id,created_at);
${appendOnly('credential_access_audit','audit_id=NEW.audit_id')}
CREATE TABLE shoot_handoffs(
  ${tenant}, video_id TEXT NOT NULL, ${positive('raw_version')}, handoff_id TEXT NOT NULL,
  shooter_person_id TEXT NOT NULL, assigned_editor_id TEXT NOT NULL,
  share_url TEXT NOT NULL CHECK(share_url LIKE 'https://%/%' AND share_url NOT GLOB '*[#@ ]*'
    AND share_url NOT LIKE '%pwd=%' AND share_url NOT LIKE '%passcode=%'
    AND share_url NOT LIKE '%password=%' AND share_url NOT LIKE '%access_code=%' AND share_url NOT LIKE '%code=%'),
  credential_id TEXT, status TEXT NOT NULL CHECK(status IN ('submitted','accepted','superseded','rejected')),
  accepted_by_editor_id TEXT, ${integer('accepted_at')}, ${integer('superseded_at')}, ${created},
  PRIMARY KEY(tenant_id,video_id,raw_version), UNIQUE(tenant_id,handoff_id), ${video},
  ${person('shooter_person_id')}, ${person('assigned_editor_id')}, ${person('accepted_by_editor_id')},
  FOREIGN KEY(tenant_id,credential_id,handoff_id) REFERENCES media_credentials(tenant_id,credential_id,object_id),
  CHECK(shooter_person_id<>assigned_editor_id AND accepted_by_editor_id=assigned_editor_id),
  CHECK((accepted_at IS NULL)=(accepted_by_editor_id IS NULL)),
  CHECK(status<>'accepted' OR accepted_at IS NOT NULL), CHECK((status='superseded')=(superseded_at IS NOT NULL))
) STRICT;
CREATE UNIQUE INDEX live_handoff ON shoot_handoffs(tenant_id,video_id) WHERE status IN ('submitted','accepted');
CREATE TRIGGER stable_handoff BEFORE UPDATE OF tenant_id,video_id,raw_version,handoff_id,shooter_person_id,assigned_editor_id ON shoot_handoffs
  BEGIN SELECT RAISE(ABORT,'Immutable handoff'); END;
CREATE TRIGGER stable_handoff_binding BEFORE UPDATE OF credential_id ON shoot_handoffs
  WHEN OLD.credential_id IS NOT NULL OR OLD.status<>'submitted'
  BEGIN SELECT RAISE(ABORT,'Immutable handoff binding'); END;
CREATE TRIGGER stable_share AFTER UPDATE OF share_url ON shoot_handoffs
  BEGIN SELECT RAISE(ABORT,'Immutable handoff link'); END;
CREATE TRIGGER retain_handoff BEFORE DELETE ON shoot_handoffs
  BEGIN SELECT RAISE(ABORT,'Immutable handoff'); END;
${preventReplacement('shoot_handoffs',`handoff_id=NEW.handoff_id OR (video_id=NEW.video_id AND
      (raw_version>=NEW.raw_version OR shooter_person_id<>NEW.shooter_person_id OR status IN ('submitted','accepted')))`)}
`

const editing = `
CREATE TABLE media_assets(
  ${tenant}, asset_id TEXT NOT NULL, video_id TEXT NOT NULL, cut_version_id TEXT, ${assetKind},
  ${storage}, object_version_id TEXT NOT NULL CHECK(length(object_version_id)>0),
  ${hash('sha256')}, ${integer('size_bytes',true)}, ${counters('duration_ms width height')},
  rotation_deg INTEGER CHECK(rotation_deg IN (0,90,180,270)),
  derivation_recipe_version TEXT, derived_from_asset_id TEXT,
  lifecycle_status TEXT NOT NULL CHECK(lifecycle_status IN ('verified','pending_delete','deleted')),
  retention_locked INTEGER NOT NULL CHECK(retention_locked IN (0,1)), ${integer('verified_at',true)}, ${created},
  PRIMARY KEY(tenant_id,asset_id), UNIQUE(tenant_id,bucket,object_key,object_version_id),
  UNIQUE(tenant_id,video_id,asset_id), UNIQUE(tenant_id,video_id,cut_version_id,asset_id), UNIQUE(tenant_id,asset_id,sha256),
  ${video}, ${cut} DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY(tenant_id,video_id,derived_from_asset_id) REFERENCES media_assets(tenant_id,video_id,asset_id),
  CHECK(derived_from_asset_id<>asset_id), CHECK(derived_from_asset_id IS NULL OR derivation_recipe_version IS NOT NULL),
  CHECK(retention_locked=0 OR lifecycle_status='verified')
) STRICT;
CREATE TRIGGER immutable_asset BEFORE UPDATE OF tenant_id,asset_id,video_id,cut_version_id,asset_kind,bucket,region,
  object_key,object_version_id,sha256,size_bytes,duration_ms,width,height,rotation_deg,derivation_recipe_version,
  derived_from_asset_id,verified_at,created_at ON media_assets
  BEGIN SELECT RAISE(ABORT,'Immutable asset'); END;
CREATE TRIGGER retain_asset BEFORE DELETE ON media_assets
  BEGIN SELECT RAISE(ABORT,'Immutable asset'); END;
CREATE TRIGGER prevent_asset_replacement BEFORE INSERT ON media_assets
  WHEN EXISTS(SELECT 1 FROM media_assets WHERE tenant_id=NEW.tenant_id AND (asset_id=NEW.asset_id OR
    (bucket=NEW.bucket AND object_key=NEW.object_key AND object_version_id=NEW.object_version_id)))
  BEGIN SELECT RAISE(ABORT,'Immutable asset'); END;
CREATE TABLE cut_versions(
  ${tenant}, cut_version_id TEXT NOT NULL, video_id TEXT NOT NULL, ${positive('cut_no')},
  stage TEXT NOT NULL CHECK(stage IN ('rough_cut','fine_cut')), editor_person_id TEXT NOT NULL,
  source_asset_id TEXT, proxy_asset_id TEXT, designated_reviewer_id TEXT,
  status TEXT NOT NULL CHECK(status IN ('uploaded','processing','ready_for_review','changes_requested','approved','superseded','revoked_frozen')),
  ${positive('version')}, ${times}, PRIMARY KEY(tenant_id,cut_version_id),
  UNIQUE(tenant_id,video_id,cut_no), UNIQUE(tenant_id,video_id,cut_version_id),
  UNIQUE(tenant_id,video_id,cut_version_id,source_asset_id,proxy_asset_id), ${video},
  ${person('editor_person_id')}, ${person('designated_reviewer_id')},
  CHECK(source_asset_id<>proxy_asset_id), CHECK(stage='fine_cut' OR status<>'approved'),
  FOREIGN KEY(tenant_id,video_id,cut_version_id,source_asset_id) REFERENCES media_assets(tenant_id,video_id,cut_version_id,asset_id),
  FOREIGN KEY(tenant_id,video_id,cut_version_id,proxy_asset_id) REFERENCES media_assets(tenant_id,video_id,cut_version_id,asset_id)
) STRICT;
CREATE TABLE upload_sessions(
  ${tenant}, upload_session_id TEXT NOT NULL, video_id TEXT NOT NULL, cut_version_id TEXT, ${assetKind},
  uploader_person_id TEXT NOT NULL, ${versions}, ${storage}, provider_upload_id TEXT NOT NULL,
  ${integer('expected_size_bytes',true)}, ${positive('part_size_bytes')}, ${positive('expected_part_count')},
  uploaded_parts_json TEXT NOT NULL CHECK(json_valid(uploaded_parts_json) AND json_type(uploaded_parts_json)='array'),
  ${positive('session_version')}, ${integer('expires_at',true)},
  status TEXT NOT NULL CHECK(status IN ('initiated','uploading','completing','completed','aborted','expired','revoked')), ${times},
  PRIMARY KEY(tenant_id,upload_session_id), UNIQUE(tenant_id,bucket,object_key,provider_upload_id),
  ${video}, ${cut}, ${person('uploader_person_id')}
) STRICT;
CREATE INDEX uploads_by_owner ON upload_sessions(tenant_id,uploader_person_id,status,expires_at);
CREATE TABLE transcript_assets(
  ${tenant}, transcript_id TEXT NOT NULL, video_id TEXT NOT NULL, cut_version_id TEXT NOT NULL,
  source TEXT NOT NULL CHECK(source IN ('editor_upload','doubao_asr')), format TEXT NOT NULL CHECK(format IN ('srt','vtt','txt','json')),
  uploader_person_id TEXT, content_text TEXT NOT NULL, segments_json TEXT NOT NULL CHECK(json_valid(segments_json)),
  ${hash('content_sha256')}, ${integer('duration_ms')}, is_active INTEGER NOT NULL CHECK(is_active IN (0,1)), ${created},
  PRIMARY KEY(tenant_id,transcript_id), ${cut}, ${person('uploader_person_id')},
  CHECK(source<>'editor_upload' OR uploader_person_id IS NOT NULL)
) STRICT;
CREATE UNIQUE INDEX active_transcript ON transcript_assets(tenant_id,cut_version_id) WHERE is_active=1;
CREATE TABLE review_notes(
  ${tenant}, note_id TEXT NOT NULL, video_id TEXT NOT NULL, cut_version_id TEXT NOT NULL, author_person_id TEXT NOT NULL,
  ${integer('timecode_ms',true)}, severity TEXT NOT NULL CHECK(severity IN ('must_fix','suggestion','note')),
  body TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('open','resolved','waived')),
  resolved_by_person_id TEXT, waiver_reason TEXT, ${times}, PRIMARY KEY(tenant_id,note_id), ${cut},
  ${person('author_person_id')}, ${person('resolved_by_person_id')},
  CHECK(status='open' OR resolved_by_person_id IS NOT NULL),
  CHECK(status<>'waived' OR length(trim(coalesce(waiver_reason,'')))>0)
) STRICT;
CREATE INDEX review_by_cut ON review_notes(tenant_id,video_id,cut_version_id,status,severity);
CREATE TABLE acting_reviewer_delegations(
  ${tenant}, delegation_id TEXT NOT NULL, video_id TEXT NOT NULL, cut_version_id TEXT NOT NULL,
  delegator_person_id TEXT NOT NULL, acting_reviewer_person_id TEXT NOT NULL, ${versions},
  ${integer('expires_at',true)}, ${integer('revoked_at')}, ${created}, PRIMARY KEY(tenant_id,delegation_id),
  UNIQUE(tenant_id,video_id,cut_version_id,acting_reviewer_person_id,delegation_id), ${cut},
  ${person('delegator_person_id')}, ${person('acting_reviewer_person_id')},
  CHECK(delegator_person_id<>acting_reviewer_person_id)
) STRICT;
CREATE TABLE approvals(
  ${tenant}, approval_id TEXT NOT NULL, video_id TEXT NOT NULL, cut_version_id TEXT NOT NULL,
  source_asset_id TEXT NOT NULL, ${hash('source_sha256')}, proxy_asset_id TEXT NOT NULL, ${hash('proxy_sha256')},
  reviewer_person_id TEXT NOT NULL, acting_delegation_id TEXT, ${positive('review_authz_version')}, ${positive('approval_version')},
  decision TEXT NOT NULL CHECK(decision IN ('approved','rejected','revoked')), idempotency_key TEXT NOT NULL, ${created},
  PRIMARY KEY(tenant_id,approval_id), UNIQUE(tenant_id,video_id,cut_version_id,approval_version),
  UNIQUE(tenant_id,reviewer_person_id,idempotency_key), UNIQUE(tenant_id,video_id,approval_id,source_asset_id,source_sha256),
  ${person('reviewer_person_id')},
  FOREIGN KEY(tenant_id,video_id,cut_version_id,source_asset_id,proxy_asset_id)
    REFERENCES cut_versions(tenant_id,video_id,cut_version_id,source_asset_id,proxy_asset_id),
  FOREIGN KEY(tenant_id,source_asset_id,source_sha256) REFERENCES media_assets(tenant_id,asset_id,sha256),
  FOREIGN KEY(tenant_id,proxy_asset_id,proxy_sha256) REFERENCES media_assets(tenant_id,asset_id,sha256),
  FOREIGN KEY(tenant_id,video_id,cut_version_id,reviewer_person_id,acting_delegation_id)
    REFERENCES acting_reviewer_delegations(tenant_id,video_id,cut_version_id,acting_reviewer_person_id,delegation_id)
) STRICT;
CREATE TRIGGER require_fine_cut BEFORE INSERT ON approvals
  WHEN NEW.decision='approved' AND (NOT EXISTS(SELECT 1 FROM cut_versions c
    JOIN media_assets s ON s.tenant_id=c.tenant_id AND s.asset_id=c.source_asset_id
    JOIN media_assets p ON p.tenant_id=c.tenant_id AND p.asset_id=c.proxy_asset_id
    WHERE c.tenant_id=NEW.tenant_id AND c.video_id=NEW.video_id AND c.cut_version_id=NEW.cut_version_id
      AND c.stage='fine_cut' AND c.status IN ('ready_for_review','approved') AND s.asset_kind='source_video'
      AND p.asset_kind='proxy_720p' AND s.lifecycle_status='verified' AND p.lifecycle_status='verified')
    OR EXISTS(SELECT 1 FROM review_notes WHERE tenant_id=NEW.tenant_id AND cut_version_id=NEW.cut_version_id
      AND severity='must_fix' AND status='open'))
  BEGIN SELECT RAISE(ABORT,'Cut not approvable'); END;
${appendOnly('approvals',`approval_id=NEW.approval_id OR (reviewer_person_id=NEW.reviewer_person_id AND idempotency_key=NEW.idempotency_key)
      OR (video_id=NEW.video_id AND cut_version_id=NEW.cut_version_id AND approval_version>=NEW.approval_version)`)}
`

const distribution = `
CREATE TABLE media_platform_accounts(
  ${tenant}, platform TEXT NOT NULL CHECK(length(trim(platform))>0), account_id TEXT NOT NULL CHECK(length(trim(account_id))>0),
  PRIMARY KEY(tenant_id,account_id), UNIQUE(tenant_id,platform,account_id)
) STRICT;
${appendOnly('media_platform_accounts','account_id=NEW.account_id')}
CREATE TABLE publish_tasks(
  ${tenant}, publish_task_id TEXT NOT NULL, video_id TEXT NOT NULL,
  approval_id TEXT NOT NULL, source_asset_id TEXT NOT NULL, ${hash('source_sha256')},
  ${platformAccount}, ${policy}, assigned_publisher_id TEXT, actual_publisher_id TEXT, recorded_by_person_id TEXT,
  platform_post_id TEXT, platform_url TEXT, ${integer('published_at')},
  status TEXT NOT NULL CHECK(status IN ('pending','published','frozen_revoked','cancelled')), ${positive('version')}, ${times},
  PRIMARY KEY(tenant_id,publish_task_id), UNIQUE(tenant_id,video_id,platform,account_id), ${video}, ${account},
  ${person('assigned_publisher_id')}, ${person('actual_publisher_id')}, ${person('recorded_by_person_id')},
  CHECK(status<>'published' OR (actual_publisher_id IS NOT NULL AND recorded_by_person_id IS NOT NULL
    AND published_at IS NOT NULL AND (platform_post_id IS NOT NULL OR platform_url IS NOT NULL))),
  FOREIGN KEY(tenant_id,video_id,approval_id,source_asset_id,source_sha256)
    REFERENCES approvals(tenant_id,video_id,approval_id,source_asset_id,source_sha256)
) STRICT;
CREATE INDEX publisher_queue ON publish_tasks(tenant_id,assigned_publisher_id,status);
CREATE TABLE publish_receipt_revisions(
  ${tenant}, publish_task_id TEXT NOT NULL, ${positive('revision_no')}, actual_publisher_id TEXT NOT NULL,
  recorded_by_person_id TEXT NOT NULL, platform_post_id TEXT, platform_url TEXT, reason TEXT NOT NULL, ${created},
  PRIMARY KEY(tenant_id,publish_task_id,revision_no), ${person('actual_publisher_id')}, ${person('recorded_by_person_id')},
  CHECK(platform_post_id IS NOT NULL OR platform_url IS NOT NULL),
  FOREIGN KEY(tenant_id,publish_task_id) REFERENCES publish_tasks(tenant_id,publish_task_id)
) STRICT;
${appendOnly('publish_receipt_revisions','publish_task_id=NEW.publish_task_id AND revision_no>=NEW.revision_no')}
CREATE TABLE performance_snapshots(
  ${tenant}, snapshot_id TEXT NOT NULL, video_id TEXT,
  source_kind TEXT NOT NULL CHECK(source_kind IN ('haitun_excel','haitun_csv','vlm_screenshot','manual_verified')),
  source_asset_id TEXT, source_fingerprint TEXT NOT NULL CHECK(length(source_fingerprint)>0),
  ${platformAccount}, plan_id TEXT NOT NULL, creative_id TEXT CHECK(length(creative_id)>0), ${attribution},
  window_kind TEXT NOT NULL CHECK(window_kind IN ('daily','cumulative')),
  ${integer('window_start',true)}, ${integer('window_end',true)}, ${businessDate},
  ${counters('total_plays paid_plays organic_plays play_3s_count play_complete_count click_users click_times platform_add_users platform_add_times')},
  ${confirmation}, PRIMARY KEY(tenant_id,snapshot_id), ${video}, ${account}, CHECK(window_start<window_end),
  UNIQUE(tenant_id,snapshot_id,platform,account_id,plan_id,business_date,attribution_level),
  UNIQUE(tenant_id,snapshot_id,video_id),
  FOREIGN KEY(tenant_id,source_asset_id) REFERENCES media_assets(tenant_id,asset_id),
  FOREIGN KEY(tenant_id,video_id,source_asset_id) REFERENCES media_assets(tenant_id,video_id,asset_id)
) STRICT;
CREATE UNIQUE INDEX snapshot_identity ON performance_snapshots(tenant_id,platform,account_id,plan_id,
  coalesce(creative_id,''),window_kind,window_start,window_end,source_kind,source_fingerprint);
CREATE INDEX performance_by_video ON performance_snapshots(tenant_id,video_id,business_date,staging_status);
CREATE TABLE financial_metrics(
  ${tenant}, metric_id TEXT NOT NULL, snapshot_id TEXT, video_id TEXT, ${platformAccount}, plan_id TEXT NOT NULL,
  ${businessDate}, ledger_scope TEXT NOT NULL CHECK(length(ledger_scope)>0), ${attribution},
  direction TEXT NOT NULL CHECK(direction IN ('debit','credit','adjustment')),
  ${counters('budget_fen cash_spend_fen wechat_beans_fen wechat_beans_qty empty_spend_fen revenue_fen')},
  ${confirmation}, PRIMARY KEY(tenant_id,metric_id), ${video}, ${account},
  FOREIGN KEY(tenant_id,snapshot_id,platform,account_id,plan_id,business_date,attribution_level)
    REFERENCES performance_snapshots(tenant_id,snapshot_id,platform,account_id,plan_id,business_date,attribution_level),
  FOREIGN KEY(tenant_id,snapshot_id,video_id) REFERENCES performance_snapshots(tenant_id,snapshot_id,video_id)
) STRICT;
CREATE INDEX financial_daily ON financial_metrics(tenant_id,platform,account_id,plan_id,business_date,ledger_scope,staging_status);
CREATE TABLE short_links(
  ${tenant}, short_link_id TEXT NOT NULL, video_id TEXT NOT NULL, ${platformAccount}, tracking_code TEXT NOT NULL, ${created},
  PRIMARY KEY(tenant_id,short_link_id), UNIQUE(tenant_id,tracking_code), UNIQUE(tenant_id,video_id,short_link_id), ${video}, ${account}
) STRICT;
CREATE TABLE sales_quality_summaries(
  ${tenant}, summary_id TEXT NOT NULL, video_id TEXT NOT NULL, short_link_id TEXT NOT NULL, ${businessDate},
  ${counters('platform_adds net_new_leads valid_consults closed_deals')}, ${hash('source_ref_hash')}, ${created},
  PRIMARY KEY(tenant_id,summary_id), UNIQUE(tenant_id,short_link_id,business_date,source_ref_hash), ${video},
  FOREIGN KEY(tenant_id,video_id,short_link_id) REFERENCES short_links(tenant_id,video_id,short_link_id)
) STRICT;
`

const budget = 'project_id TEXT NOT NULL, budget_month TEXT NOT NULL'
const job = `video_id TEXT NOT NULL, person_id TEXT NOT NULL, ${versions},
  ${positive('video_version')}, idempotency_key TEXT NOT NULL, ${integer('revoked_at')}`
const transitions = {
  APPROVED: ['BUDGET_RESERVED','CANCELLED'],
  BUDGET_RESERVED: ['SUBMIT_INTENT_RECORDED','CANCELLED'],
  SUBMIT_INTENT_RECORDED: ['SUBMITTED','SUBMIT_UNKNOWN','RECONCILIATION_REQUIRED','FAILED'],
  SUBMITTED: ['QUERYING','RECONCILIATION_REQUIRED'],
  SUBMIT_UNKNOWN: ['QUERYING','RECONCILIATION_REQUIRED'],
  QUERYING: ['RECONCILIATION_REQUIRED','SUCCEEDED','FAILED','CANCELLED'],
  RECONCILIATION_REQUIRED: ['QUERYING','SUCCEEDED','FAILED','CANCELLED'],
  SUCCEEDED: ['SETTLED'], FAILED: ['SETTLED'], CANCELLED: ['SETTLED'], SETTLED: [],
}
const list = values => values.map(value => `'${value}'`).join(',')
const tasks = `
CREATE TABLE project_budgets(
  ${tenant}, ${budget}, ${integer('budget_fen',true)}, ${integer('reserved_fen',true)}, ${integer('settled_fen',true)},
  ${positive('version')}, ${times}, PRIMARY KEY(tenant_id,project_id,budget_month),
  CHECK(length(budget_month)=7 AND date(budget_month||'-01') IS (budget_month||'-01')),
  CHECK(reserved_fen+settled_fen<=budget_fen)
) STRICT;
CREATE TABLE ai_jobs(
  ${tenant}, ai_job_id TEXT NOT NULL, ${budget}, ${job},
  job_kind TEXT NOT NULL CHECK(job_kind IN ('ai','asr')), provider TEXT NOT NULL, model_version TEXT NOT NULL,
  approved_by_person_id TEXT NOT NULL, ${integer('approved_at',true)}, ${integer('estimated_fen',true)},
  ${integer('approved_limit_fen',true)}, ${hash('input_sha256')}, provider_job_id TEXT,
  status TEXT NOT NULL CHECK(status IN (${list(Object.keys(transitions))})), ${positive('version')}, ${times},
  PRIMARY KEY(tenant_id,ai_job_id), UNIQUE(tenant_id,person_id,idempotency_key), UNIQUE(tenant_id,provider,provider_job_id),
  ${video}, ${person('person_id')}, ${person('approved_by_person_id')},
  CHECK(estimated_fen<=approved_limit_fen),
  FOREIGN KEY(tenant_id,project_id,budget_month) REFERENCES project_budgets(tenant_id,project_id,budget_month)
) STRICT;
CREATE INDEX ai_by_budget ON ai_jobs(tenant_id,project_id,budget_month,status);
${preventReplacement('ai_jobs',`ai_job_id=NEW.ai_job_id OR (person_id=NEW.person_id AND idempotency_key=NEW.idempotency_key)
      OR (provider=NEW.provider AND provider_job_id=NEW.provider_job_id)`)}
CREATE TRIGGER start_ai_job BEFORE INSERT ON ai_jobs
  WHEN NEW.status<>'APPROVED' OR NOT EXISTS(SELECT 1 FROM videos WHERE tenant_id=NEW.tenant_id
    AND video_id=NEW.video_id AND project_id=NEW.project_id AND version=NEW.video_version)
  BEGIN SELECT RAISE(ABORT,'Invalid job scope or state'); END;
CREATE TRIGGER transition_ai BEFORE UPDATE OF status ON ai_jobs
  WHEN OLD.status<>NEW.status AND NOT (${Object.entries(transitions).filter(([,next]) => next.length)
    .map(([state,next]) => `(OLD.status='${state}' AND NEW.status IN (${list(next)}))`).join('\n    OR ')})
  BEGIN SELECT RAISE(ABORT,'Invalid job transition'); END;
CREATE TABLE ai_cost_ledger(
  ${tenant}, entry_id TEXT NOT NULL, ai_job_id TEXT NOT NULL, idempotency_key TEXT NOT NULL,
  entry_kind TEXT NOT NULL CHECK(entry_kind IN ('reserve','release','settle','adjustment')),
  direction TEXT NOT NULL CHECK(direction IN ('debit','credit')), ${integer('amount_fen',true)}, ${created},
  PRIMARY KEY(tenant_id,entry_id), UNIQUE(tenant_id,ai_job_id,idempotency_key),
  FOREIGN KEY(tenant_id,ai_job_id) REFERENCES ai_jobs(tenant_id,ai_job_id)
) STRICT;
CREATE UNIQUE INDEX once_per_job ON ai_cost_ledger(tenant_id,ai_job_id,entry_kind) WHERE entry_kind<>'adjustment';
${appendOnly('ai_cost_ledger',`entry_id=NEW.entry_id OR (ai_job_id=NEW.ai_job_id AND
      (idempotency_key=NEW.idempotency_key OR (entry_kind<>'adjustment' AND entry_kind=NEW.entry_kind)))`)}
CREATE TABLE worker_jobs(
  ${tenant}, worker_job_id TEXT NOT NULL, ${job}, action TEXT NOT NULL,
  project_id TEXT NOT NULL, business_line TEXT NOT NULL, account_id TEXT NOT NULL,
  input_snapshot_json TEXT NOT NULL CHECK(json_valid(input_snapshot_json) AND json_type(input_snapshot_json)='object'),
  ${hash('input_sha256')}, status TEXT NOT NULL CHECK(status IN ('pending','running','retry','succeeded','dead_letter','cancelled')),
  lease_generation INTEGER NOT NULL DEFAULT 0 CHECK(lease_generation BETWEEN 0 AND 9007199254740991),
  lease_owner TEXT, ${integer('lease_expires_at')}, ${integer('disk_reserved_bytes',true)},
  ${integer('attempt_count',true)}, ${positive('max_attempts')}, ${integer('next_attempt_at')},
  ${integer('dead_lettered_at')}, last_error_code TEXT, ${times},
  PRIMARY KEY(tenant_id,worker_job_id), UNIQUE(tenant_id,person_id,idempotency_key), ${video}, ${person('person_id')},
  CHECK(attempt_count<=max_attempts AND (status NOT IN ('pending','retry') OR attempt_count<max_attempts)),
  CHECK(status<>'dead_letter' OR dead_lettered_at IS NOT NULL),
  CHECK(status<>'running' OR (lease_generation>0 AND lease_owner IS NOT NULL AND lease_expires_at IS NOT NULL)),
  CHECK(revoked_at IS NULL OR status IN ('cancelled','dead_letter','succeeded'))
) STRICT;
CREATE INDEX worker_queue ON worker_jobs(tenant_id,status,next_attempt_at,lease_expires_at);
CREATE INDEX worker_owner ON worker_jobs(tenant_id,person_id,status);
${preventReplacement('worker_jobs','worker_job_id=NEW.worker_job_id OR (person_id=NEW.person_id AND idempotency_key=NEW.idempotency_key)')}
CREATE TRIGGER fence_worker BEFORE UPDATE ON worker_jobs
  WHEN NEW.lease_generation<OLD.lease_generation OR NEW.attempt_count<OLD.attempt_count
    OR (OLD.status IN ('cancelled','succeeded','dead_letter') AND OLD.status<>NEW.status)
    OR (OLD.revoked_at IS NOT NULL AND NEW.revoked_at IS NOT OLD.revoked_at)
    OR (NEW.status='running' AND (OLD.status<>'running' OR OLD.lease_owner IS NOT NEW.lease_owner)
      AND (NEW.lease_generation<=OLD.lease_generation OR NEW.attempt_count<=OLD.attempt_count))
  BEGIN SELECT RAISE(ABORT,'Stale worker lease'); END;
`

export const productionPipelineSchema = production + editing + distribution + tasks
