-- Who once had access to a space that was then revoked. Someone given access again is still here, so `access` decides first.
CREATE TABLE former_access (
  person_id TEXT NOT NULL REFERENCES people (id),
  space_id TEXT NOT NULL REFERENCES spaces (id),
  PRIMARY KEY (person_id, space_id)
) STRICT;
