CREATE TABLE people (
  id TEXT PRIMARY KEY,
  issuer TEXT NOT NULL,
  subject TEXT NOT NULL,
  name TEXT NOT NULL,
  UNIQUE (issuer, subject)
) STRICT;

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  person_id TEXT NOT NULL REFERENCES people (id),
  expires_at INTEGER NOT NULL -- seconds since 1970
) STRICT;

-- An owner's items are their inventory.
CREATE TABLE items (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES people (id),
  name TEXT NOT NULL,
  weight_grams INTEGER CHECK (weight_grams > 0) -- NULL when the weight is unknown
) STRICT;

CREATE INDEX items_by_owner ON items (owner_id);
