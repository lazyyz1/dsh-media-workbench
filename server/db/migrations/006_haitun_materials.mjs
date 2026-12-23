// Formal migration 006: server-side Haitun material snapshots and review decisions.
// Replaces any local-only SQLite material store so desktop stays a strict thin shell.
export const haitunMaterialsSchema = `
CREATE TABLE haitun_material_snapshots(
  tenant_id TEXT NOT NULL,
  snapshot_id TEXT NOT NULL,
  project_id TEXT NOT NULL,
  business_line TEXT NOT NULL,
  account_id TEXT NOT NULL,
  day_from TEXT NOT NULL CHECK(length(day_from)=10 AND date(day_from,'+0 days') IS day_from),
  day_to TEXT NOT NULL CHECK(length(day_to)=10 AND date(day_to,'+0 days') IS day_to AND day_to>=day_from),
  fingerprint TEXT NOT NULL CHECK(length(fingerprint)=64 AND fingerprint NOT GLOB '*[^0-9a-fA-F]*'),
  captured_at TEXT NOT NULL CHECK(length(captured_at)>=20 AND length(captured_at)<=40),
  payload_json TEXT NOT NULL CHECK(json_valid(payload_json) AND json_type(payload_json)='object'),
  created_by_person_id TEXT NOT NULL,
  created_at INTEGER NOT NULL CHECK(created_at BETWEEN 0 AND 9007199254740991),
  PRIMARY KEY(tenant_id,snapshot_id),
  UNIQUE(tenant_id,project_id,business_line,account_id,fingerprint),
  FOREIGN KEY(tenant_id,created_by_person_id) REFERENCES media_principals(tenant_id,person_id)
) STRICT;
CREATE INDEX haitun_material_snapshots_latest ON haitun_material_snapshots(tenant_id,project_id,business_line,account_id,captured_at DESC,created_at DESC);
CREATE TABLE haitun_material_decisions(
  tenant_id TEXT NOT NULL,
  decision_id TEXT NOT NULL,
  video_id TEXT NOT NULL,
  token_sha256 TEXT NOT NULL CHECK(length(token_sha256)=64 AND token_sha256 NOT GLOB '*[^0-9a-fA-F]*'),
  request_sha256 TEXT NOT NULL CHECK(length(request_sha256)=64 AND request_sha256 NOT GLOB '*[^0-9a-fA-F]*'),
  action TEXT NOT NULL CHECK(action IN ('prepare','link','assess','withdraw')),
  payload_json TEXT NOT NULL CHECK(json_valid(payload_json) AND json_type(payload_json)='object'),
  created_by_person_id TEXT NOT NULL,
  created_at INTEGER NOT NULL CHECK(created_at BETWEEN 0 AND 9007199254740991),
  PRIMARY KEY(tenant_id,decision_id),
  UNIQUE(tenant_id,token_sha256),
  FOREIGN KEY(tenant_id,video_id) REFERENCES videos(tenant_id,video_id),
  FOREIGN KEY(tenant_id,created_by_person_id) REFERENCES media_principals(tenant_id,person_id)
) STRICT;
CREATE INDEX haitun_material_decisions_video ON haitun_material_decisions(tenant_id,video_id,created_at ASC,decision_id ASC);
`
