-- Gear that someone other than its owner has. A returned loan stays, so that a form sent twice finds what it did.
CREATE TABLE loans (
  id TEXT PRIMARY KEY,
  item_id TEXT REFERENCES items (id), -- NULL when the owner has no account and therefore no inventory
  -- An owner without an account and what they lent. NULL when item_id tells.
  owner_name TEXT,
  gear TEXT,
  count INTEGER NOT NULL CHECK (count > 0), -- how many pieces
  holder_id TEXT REFERENCES people (id), -- NULL when the holder has no account
  holder_name TEXT, -- NULL when holder_id tells
  lent_at INTEGER NOT NULL DEFAULT (unixepoch()), -- seconds since 1970
  returned_at INTEGER, -- NULL while the loan is outstanding
  last_change TEXT NOT NULL DEFAULT '', -- as for items
  CHECK ((item_id IS NULL) = (owner_name IS NOT NULL)),
  CHECK ((item_id IS NULL) = (gear IS NOT NULL)),
  CHECK ((holder_id IS NULL) = (holder_name IS NOT NULL))
) STRICT;

CREATE INDEX loans_by_item ON loans (item_id) WHERE returned_at IS NULL;
CREATE INDEX loans_by_holder ON loans (holder_id) WHERE returned_at IS NULL;
