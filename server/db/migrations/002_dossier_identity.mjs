import { protectedPages } from '../../feishu/kb-targets.mjs'

export function registerProtectedPages(db) {
  const register = db.prepare('INSERT INTO protected_feishu_resources VALUES(?,?,?)')
  for (const page of protectedPages) {
    for (const [i,type] of ['video_code','wiki_node','docx'].entries()) register.run(type,page[i],'historical')
  }
}

const preventBinding = ['INSERT','UPDATE'].map(event =>
  `CREATE TRIGGER protected_binding_${event} BEFORE ${event} ON dossier_bindings_v2
    WHEN EXISTS(SELECT 1 FROM protected_feishu_resources
      WHERE resource_id IN (NEW.video_id,NEW.node_token,NEW.document_id,NEW.parent_node_token))
    BEGIN SELECT RAISE(ABORT,'Protected resource'); END;`).join('\n')
const video = 'FOREIGN KEY(tenant_id,video_id) REFERENCES videos(tenant_id,video_id)'
const binding = 'FOREIGN KEY(tenant_id,binding_id) REFERENCES dossier_bindings_v2(tenant_id,binding_id)'
const space = "space_id TEXT NOT NULL CHECK(length(space_id)>0 AND space_id NOT GLOB '*[^0-9]*')"
const frozen = ['dossier_bindings','dossier_blocks','external_receipts'].flatMap(table =>
  ['INSERT','UPDATE','DELETE'].map(event =>
    `CREATE TRIGGER freeze_${table}_${event} BEFORE ${event} ON ${table}
      BEGIN SELECT RAISE(ABORT,'Legacy audit read-only'); END;`)).join('\n')

export const dossierIdentitySchema = `
CREATE TABLE protected_feishu_resources(
  resource_type TEXT NOT NULL CHECK(resource_type IN ('wiki_node','docx','bitable','video_code')),
  resource_id TEXT NOT NULL, reason TEXT NOT NULL, PRIMARY KEY(resource_type,resource_id)
) STRICT;
CREATE TABLE dossier_bindings_v2(
  tenant_id TEXT NOT NULL, binding_id TEXT NOT NULL, video_id TEXT NOT NULL,
  dossier_kind TEXT NOT NULL CHECK(dossier_kind='canonical'),
  projection_policy TEXT NOT NULL CHECK(projection_policy IN ('company_internal_full_v1','employee_safe_v1')),
  destination_id TEXT NOT NULL, ${space}, parent_node_token TEXT NOT NULL,
  node_token TEXT NOT NULL UNIQUE, document_id TEXT NOT NULL UNIQUE,
  display_title TEXT NOT NULL, layout_version TEXT NOT NULL, acl_policy_version TEXT NOT NULL,
  last_observed_revision INTEGER NOT NULL DEFAULT 0, last_attempted_video_version INTEGER NOT NULL,
  last_complete_revision INTEGER, last_complete_video_version INTEGER, last_complete_plan_hash TEXT,
  status TEXT NOT NULL, updated_at INTEGER NOT NULL,
  PRIMARY KEY(tenant_id,binding_id), UNIQUE(tenant_id,video_id,dossier_kind),
  UNIQUE(tenant_id,video_id,binding_id), ${video}
) STRICT;
CREATE TABLE dossier_title_reservations(
  tenant_id TEXT NOT NULL, destination_id TEXT NOT NULL, display_title TEXT NOT NULL, video_id TEXT NOT NULL,
  PRIMARY KEY(tenant_id,destination_id,display_title), UNIQUE(tenant_id,video_id), ${video}
) STRICT;
CREATE TABLE dossier_blocks_v2(
  tenant_id TEXT NOT NULL, binding_id TEXT NOT NULL, anchor_id TEXT NOT NULL, logical_item_id TEXT NOT NULL,
  block_id TEXT NOT NULL, parent_block_id TEXT NOT NULL, block_type INTEGER NOT NULL,
  structure_hash TEXT NOT NULL, remote_fingerprint TEXT NOT NULL, last_applied_hash TEXT,
  managed INTEGER NOT NULL CHECK(managed IN (0,1)), protected INTEGER NOT NULL CHECK(protected IN (0,1)),
  action_completed_text TEXT, ordinal INTEGER NOT NULL,
  PRIMARY KEY(tenant_id,binding_id,anchor_id,logical_item_id), UNIQUE(tenant_id,binding_id,block_id),
  CHECK((anchor_id='protected.boss_note')=protected AND NOT (protected AND managed)), ${binding}
) STRICT;
CREATE TABLE external_operations(
  tenant_id TEXT NOT NULL, video_id TEXT NOT NULL, operation_id TEXT NOT NULL, binding_id TEXT,
  destination_id TEXT NOT NULL, ${space}, parent_node_token TEXT NOT NULL, projection_policy TEXT NOT NULL,
  node_token TEXT, document_id TEXT, plan_hash TEXT NOT NULL,
  lease_generation INTEGER NOT NULL DEFAULT 0 CHECK(lease_generation>=0), lease_owner TEXT, lease_expires_at INTEGER,
  status TEXT NOT NULL CHECK(status IN ('INTENT_CREATED','TITLE_RESERVED','CREATE_DISPATCHED','REMOTE_CONFIRMED',
    'CREATE_UNKNOWN','MANUAL_REVIEW','BOUND','LAYOUT_INITIALIZING','CONTENT_SYNCING','VERIFIED','FAILED')),
  updated_at INTEGER NOT NULL, PRIMARY KEY(tenant_id,video_id), UNIQUE(tenant_id,operation_id),
  FOREIGN KEY(tenant_id,video_id,binding_id) REFERENCES dossier_bindings_v2(tenant_id,video_id,binding_id), ${video}
) STRICT;
CREATE TABLE external_operation_attempts(
  tenant_id TEXT NOT NULL, operation_id TEXT NOT NULL, lease_generation INTEGER NOT NULL, attempt_id INTEGER PRIMARY KEY,
  step TEXT NOT NULL, status TEXT NOT NULL, payload_sha256 TEXT NOT NULL, result_json TEXT NOT NULL CHECK(json_valid(result_json)),
  updated_at INTEGER NOT NULL, FOREIGN KEY(tenant_id,operation_id) REFERENCES external_operations(tenant_id,operation_id)
) STRICT;
CREATE INDEX attempts_by_step ON external_operation_attempts(tenant_id,operation_id,step,attempt_id);
CREATE TABLE bitable_record_bindings(
  tenant_id TEXT NOT NULL, target_id TEXT NOT NULL, business_key TEXT NOT NULL,
  record_id TEXT, client_token TEXT NOT NULL UNIQUE, schema_hash TEXT NOT NULL, managed_fields_hash TEXT NOT NULL,
  source_version INTEGER NOT NULL CHECK(source_version>0), last_confirmed_at INTEGER, status TEXT NOT NULL,
  PRIMARY KEY(tenant_id,target_id,business_key), UNIQUE(target_id,record_id)
) STRICT;
CREATE TABLE kb_rule_snapshots(
  tenant_id TEXT NOT NULL, rule_kind TEXT NOT NULL CHECK(rule_kind IN ('pacing_rules','banned_words')),
  snapshot_id TEXT NOT NULL, base_token TEXT NOT NULL, table_id TEXT NOT NULL,
  schema_hash TEXT, content_hash TEXT, status TEXT NOT NULL CHECK(status IN ('FETCHING','SCHEMA_VALIDATED',
    'CONTENT_VALIDATED','REVIEWED','ACTIVE','SCHEMA_DRIFT','INVALID_CONTENT','STALE','ACCESS_DENIED','REFRESH_FAILED')),
  item_count INTEGER NOT NULL DEFAULT 0 CHECK(item_count>=0), fetched_at INTEGER NOT NULL, expires_at INTEGER NOT NULL,
  rules_json TEXT NOT NULL CHECK(json_valid(rules_json)), diff_summary_json TEXT NOT NULL CHECK(json_valid(diff_summary_json)),
  PRIMARY KEY(tenant_id,rule_kind,snapshot_id)
) STRICT;
CREATE UNIQUE INDEX active_snapshot ON kb_rule_snapshots(tenant_id,rule_kind) WHERE status='ACTIVE';
${preventBinding}
${frozen}
`
