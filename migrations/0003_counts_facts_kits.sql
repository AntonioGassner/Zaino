ALTER TABLE items ADD COLUMN count INTEGER NOT NULL DEFAULT 1 CHECK (count > 0); -- identical pieces, each of weight_grams

-- NULL in any of these means that nobody has recorded it.
ALTER TABLE items ADD COLUMN distinction TEXT; -- what sets the pieces apart from similar ones, such as length and elasticity
ALTER TABLE items ADD COLUMN condition TEXT CHECK (condition IN ('good', 'worn', 'broken', 'spoiled'));
ALTER TABLE items ADD COLUMN holder_id TEXT REFERENCES people (id); -- the last recorded holder
ALTER TABLE items ADD COLUMN location TEXT;
ALTER TABLE items ADD COLUMN last_checked_at INTEGER; -- the last confirmed sighting, in seconds since 1970

CREATE TABLE kits (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES people (id),
  name TEXT NOT NULL
) STRICT;

CREATE INDEX kits_by_owner ON kits (owner_id);

CREATE TABLE kit_items (
  kit_id TEXT NOT NULL REFERENCES kits (id),
  item_id TEXT NOT NULL REFERENCES items (id),
  PRIMARY KEY (kit_id, item_id)
) STRICT;

CREATE INDEX kits_by_item ON kit_items (item_id);
