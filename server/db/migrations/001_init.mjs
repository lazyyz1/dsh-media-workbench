const subject = 'tenant_id TEXT NOT NULL, person_id TEXT NOT NULL'
const principal = 'FOREIGN KEY(tenant_id,person_id) REFERENCES media_principals(tenant_id,person_id)'
const video = 'FOREIGN KEY(tenant_id,video_id) REFERENCES videos(tenant_id,video_id)'
const versions = `employment_epoch INTEGER NOT NULL CHECK(employment_epoch>=0),
  grant_version INTEGER NOT NULL CHECK(grant_version>=0),
  authz_version INTEGER NOT NULL CHECK(authz_version>0)`
const scope = `project_id TEXT NOT NULL, business_line TEXT NOT NULL, account_id TEXT NOT NULL`
const binding = `tenant_id TEXT NOT NULL, video_id TEXT NOT NULL,
  visibility_tier TEXT NOT NULL CHECK(visibility_tier IN ('full','sanitized'))`
export const initialSchema = `
CREATE TABLE schema_migrations(version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL) STRICT;
CREATE TABLE media_principals(
  ${subject}, ${versions},
  employment_status TEXT NOT NULL CHECK(employment_status IN ('active','revoked')),
  plugin_roles TEXT NOT NULL CHECK(json_valid(plugin_roles)), session_version INTEGER NOT NULL,
  PRIMARY KEY(tenant_id,person_id)
) STRICT;
CREATE TABLE media_role_grants(
  ${subject}, ${versions}, project_id TEXT NOT NULL, business_line TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('boss','ops','shooter','editor','media_buyer','admin','acting_reviewer')),
  video_id TEXT, expires_at INTEGER, revoked_at INTEGER, ${principal}, ${video}
) STRICT;
CREATE TABLE media_account_grants(
  ${subject}, ${versions}, ${scope}, can_view_funds INTEGER NOT NULL DEFAULT 0 CHECK(can_view_funds IN(0,1)),
  expires_at INTEGER, revoked_at INTEGER, ${principal}
) STRICT;
CREATE TABLE media_sessions(
  ${subject}, ${versions}, session_version INTEGER NOT NULL, session_id TEXT NOT NULL,
  token_hash TEXT PRIMARY KEY CHECK(length(token_hash)=64), expires_at INTEGER NOT NULL,
  revoked_at INTEGER, ${principal}
) STRICT;
CREATE INDEX media_session_owner ON media_sessions(tenant_id,person_id);
CREATE TABLE media_used_jtis(
  tenant_id TEXT NOT NULL, audience TEXT NOT NULL, jti TEXT NOT NULL, expires_at INTEGER NOT NULL,
  PRIMARY KEY(tenant_id,audience,jti)
) STRICT;
CREATE TABLE media_revocation_receipts(
  ${subject}, event_id TEXT NOT NULL, payload_sha256 TEXT NOT NULL,
  receipt_json TEXT NOT NULL CHECK(json_valid(receipt_json)), created_at INTEGER NOT NULL,
  PRIMARY KEY(tenant_id,event_id), ${principal}
) STRICT;
CREATE TABLE media_audit_events(
  ${subject}, audit_id TEXT NOT NULL, action TEXT NOT NULL, object_id TEXT NOT NULL,
  status TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY(tenant_id,audit_id), ${principal}
) STRICT;
CREATE TABLE videos(
  tenant_id TEXT NOT NULL, video_id TEXT NOT NULL, ${scope},
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>0),
  total_plays INTEGER CHECK(total_plays>=0), PRIMARY KEY(tenant_id,video_id)
) STRICT;
CREATE TABLE dossier_bindings(
  ${binding}, space_id TEXT NOT NULL, parent_node_token TEXT NOT NULL,
  node_token TEXT NOT NULL UNIQUE, document_id TEXT NOT NULL UNIQUE,
  revision INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL, plan_hash TEXT NOT NULL,
  video_version INTEGER NOT NULL, PRIMARY KEY(tenant_id,video_id,visibility_tier), ${video}
) STRICT;
CREATE TABLE dossier_blocks(
  ${binding}, anchor_id TEXT NOT NULL, block_id TEXT NOT NULL, revision INTEGER NOT NULL,
  protected INTEGER NOT NULL CHECK(protected IN (0,1)), content_hash TEXT NOT NULL,
  structure_json TEXT NOT NULL CHECK(json_valid(structure_json)),
  PRIMARY KEY(tenant_id,video_id,visibility_tier,anchor_id),
  FOREIGN KEY(tenant_id,video_id,visibility_tier) REFERENCES dossier_bindings(tenant_id,video_id,visibility_tier),
  CHECK((anchor_id='protected.boss_note')=protected)
) STRICT;
CREATE TABLE outbox_jobs(
  ${subject}, ${versions}, job_id TEXT NOT NULL, video_id TEXT NOT NULL, video_version INTEGER NOT NULL,
  action TEXT NOT NULL, idempotency_key TEXT NOT NULL, payload_sha256 TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending', created_at INTEGER NOT NULL,
  PRIMARY KEY(tenant_id,job_id), UNIQUE(tenant_id,person_id,idempotency_key), ${principal}, ${video}
) STRICT;
CREATE TABLE external_receipts(
  ${binding}, operation_id TEXT NOT NULL, status TEXT NOT NULL, payload_sha256 TEXT NOT NULL,
  result_json TEXT NOT NULL CHECK(json_valid(result_json)), updated_at INTEGER NOT NULL,
  PRIMARY KEY(tenant_id,video_id,visibility_tier,operation_id), ${video}
) STRICT;
`
