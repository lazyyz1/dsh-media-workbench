// Official migration 005: adopt or create the 4 extension table groups (6 STRICT tables)
// previously managed by ad-hoc CLI scripts. Migrations 001..004 remain byte-unchanged.

export const extensionGroups = Object.freeze([
  {
    name: 'haitun_observations',
    tables: [
      ['haitun_observations',
        'CREATE TABLE haitun_observations(' +
        'tenant_id TEXT NOT NULL,person_id TEXT NOT NULL,employment_epoch INTEGER NOT NULL,' +
        'grant_version INTEGER NOT NULL,authz_version INTEGER NOT NULL,project_id TEXT NOT NULL,' +
        'business_line TEXT NOT NULL,account_id TEXT NOT NULL,observation_id TEXT NOT NULL,' +
        'business_date TEXT NOT NULL,report_kind TEXT NOT NULL,account_scope TEXT NOT NULL,' +
        'captured_at INTEGER NOT NULL,fingerprint TEXT NOT NULL CHECK(length(fingerprint)=64),' +
        'created_at INTEGER NOT NULL,PRIMARY KEY(tenant_id,observation_id),' +
        'FOREIGN KEY(tenant_id,person_id) REFERENCES media_principals(tenant_id,person_id),' +
        'FOREIGN KEY(tenant_id,account_id) REFERENCES media_platform_accounts(tenant_id,account_id)) STRICT'],
      ['haitun_observation_values',
        'CREATE TABLE haitun_observation_values(' +
        'tenant_id TEXT NOT NULL,observation_id TEXT NOT NULL,report_json TEXT NOT NULL CHECK(json_valid(report_json)),' +
        'PRIMARY KEY(tenant_id,observation_id),FOREIGN KEY(tenant_id,observation_id) REFERENCES haitun_observations(tenant_id,observation_id)) STRICT'],
      ['haitun_observation_links',
        'CREATE TABLE haitun_observation_links(' +
        'tenant_id TEXT NOT NULL,observation_id TEXT NOT NULL,position INTEGER NOT NULL,' +
        'plan_id TEXT NOT NULL,source_ref_hash TEXT NOT NULL,created_at INTEGER NOT NULL,' +
        'PRIMARY KEY(tenant_id,observation_id,position),UNIQUE(tenant_id,observation_id,plan_id),' +
        'FOREIGN KEY(tenant_id,observation_id) REFERENCES haitun_observations(tenant_id,observation_id)) STRICT'],
    ],
  },
  {
    name: 'original_lessons',
    tables: [
      ['original_lessons',
        `CREATE TABLE original_lessons(
  tenant_id TEXT NOT NULL,video_id TEXT NOT NULL,revision INTEGER NOT NULL CHECK(revision>0),
  video_version INTEGER NOT NULL CHECK(video_version>0),person_id TEXT NOT NULL,
  employment_epoch INTEGER NOT NULL,grant_version INTEGER NOT NULL,authz_version INTEGER NOT NULL,
  goal TEXT NOT NULL CHECK(goal IN ('paid','natural')),title TEXT NOT NULL,
  fact TEXT NOT NULL,action TEXT NOT NULL,created_at INTEGER NOT NULL,
  PRIMARY KEY(tenant_id,video_id,revision),
  FOREIGN KEY(tenant_id,video_id) REFERENCES videos(tenant_id,video_id),
  FOREIGN KEY(tenant_id,person_id) REFERENCES media_principals(tenant_id,person_id)) STRICT`],
    ],
  },
  {
    name: 'original_breakdowns',
    tables: [
      ['original_breakdowns',
        `CREATE TABLE original_breakdowns(
  tenant_id TEXT NOT NULL,video_id TEXT NOT NULL,cut_version_id TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK(revision>0),video_version INTEGER NOT NULL CHECK(video_version>0),
  cut_version INTEGER NOT NULL CHECK(cut_version>0),person_id TEXT NOT NULL,employment_epoch INTEGER NOT NULL,
  grant_version INTEGER NOT NULL,authz_version INTEGER NOT NULL,payload TEXT NOT NULL CHECK(json_valid(payload)),
  fingerprint TEXT NOT NULL CHECK(length(fingerprint)=64),created_at INTEGER NOT NULL,
  PRIMARY KEY(tenant_id,video_id,cut_version_id,revision),
  FOREIGN KEY(tenant_id,video_id,cut_version_id) REFERENCES cut_versions(tenant_id,video_id,cut_version_id),
  FOREIGN KEY(tenant_id,person_id) REFERENCES media_principals(tenant_id,person_id)) STRICT`],
    ],
  },
  {
    name: 'campaign_relaunch_events',
    tables: [
      ['campaign_relaunch_events',
        `CREATE TABLE campaign_relaunch_events(
  tenant_id TEXT NOT NULL,video_id TEXT NOT NULL,record_id TEXT NOT NULL,
  event TEXT NOT NULL CHECK(event IN ('prepare','attach','withdraw','assess')),
  source_id TEXT NOT NULL,target_id TEXT,reason TEXT NOT NULL,change_key TEXT NOT NULL,
  note TEXT NOT NULL,goal TEXT NOT NULL,person_id TEXT NOT NULL,employment_epoch INTEGER NOT NULL,
  created_at INTEGER NOT NULL,verdict TEXT CHECK(verdict IN ('original','next','observe')),
  event_id INTEGER PRIMARY KEY,
  FOREIGN KEY(tenant_id,video_id) REFERENCES videos(tenant_id,video_id),
  FOREIGN KEY(tenant_id,person_id) REFERENCES media_principals(tenant_id,person_id)) STRICT`],
    ],
  },
])

export const workbenchExtensionsSchema = extensionGroups
  .flatMap(group => group.tables.map(([, sql]) => sql))
  .join(';\n') + ';\n'

// Strict group-level takeover inside BEGIN IMMEDIATE:
// - Group absent -> create all tables in dependency order
// - Group fully present with exact DDL -> adopt preserving existing rows
// - Partial presence or drifted DDL -> reject and roll back
export function applyWorkbenchExtensions(db) {
  const existing = new Map(
    db.prepare("SELECT name,sql FROM sqlite_schema WHERE type='table' AND sql IS NOT NULL").all()
      .map(row => [row.name, row.sql]),
  )
  for (const group of extensionGroups) {
    const states = group.tables.map(([name, sql]) => {
      if (!existing.has(name)) return 'missing'
      return existing.get(name) === sql ? 'exact' : 'drift'
    })
    if (states.includes('drift')) {
      throw new Error('Extension schema drift in group: ' + group.name)
    }
    const present = states.filter(s => s === 'exact').length
    if (present === 0) {
      for (const [, sql] of group.tables) db.exec(sql)
    } else if (present !== group.tables.length) {
      throw new Error('Partial extension tables in group: ' + group.name)
    }
  }
}
