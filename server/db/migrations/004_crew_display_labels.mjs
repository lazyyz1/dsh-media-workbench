// Optional, explicitly provisioned labels. Neither identity nor evidence of permission.
export const crewDisplayLabelsSchema = `
CREATE TABLE crew_display_labels(
  tenant_id TEXT NOT NULL, person_id TEXT NOT NULL, employment_epoch INTEGER NOT NULL CHECK(employment_epoch>=0),
  display_name TEXT NOT NULL CHECK(length(trim(display_name)) BETWEEN 1 AND 48),
  PRIMARY KEY(tenant_id,person_id,employment_epoch),
  FOREIGN KEY(tenant_id,person_id) REFERENCES media_principals(tenant_id,person_id)
) STRICT;
`
