-- A personal space is someone's private inventory and has the identifier of its person. An association has an inventory
-- too. A stash owns nothing.
CREATE TABLE spaces (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('personal', 'association', 'stash')),
  name TEXT, -- NULL for a personal space, which goes by its person's name
  CHECK ((kind = 'personal') = (name IS NULL))
) STRICT;

-- Nobody reads or changes anything in a space without a row here.
CREATE TABLE access (
  person_id TEXT NOT NULL REFERENCES people (id),
  space_id TEXT NOT NULL REFERENCES spaces (id),
  role TEXT NOT NULL CHECK (role IN ('owner', 'administrator', 'contributor')),
  PRIMARY KEY (person_id, space_id),
  CHECK ((role = 'owner') = (person_id = space_id))
) STRICT;

CREATE INDEX access_by_space ON access (space_id);

INSERT INTO spaces (id, kind) SELECT id, 'personal' FROM people;
INSERT INTO access (person_id, space_id, role) SELECT id, id, 'owner' FROM people;

-- Only a new table can change what owner_id refers to, which was people. Everything else stays as it was.
CREATE TABLE new_items (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES spaces (id),
  name TEXT NOT NULL,
  weight_grams INTEGER CHECK (weight_grams > 0), -- NULL when the weight is unknown
  photo_key TEXT, -- the key of the item's photo in the PHOTOS bucket. NULL while it has none.
  count INTEGER NOT NULL DEFAULT 1 CHECK (count > 0), -- identical pieces, each of weight_grams
  -- NULL in any of these means that nobody has recorded it.
  distinction TEXT, -- what sets the pieces apart from similar ones, such as length and elasticity
  condition TEXT CHECK (condition IN ('good', 'worn', 'broken', 'spoiled')),
  holder_id TEXT REFERENCES people (id), -- the last recorded holder
  location TEXT,
  last_checked_at INTEGER, -- the last confirmed sighting, in seconds since 1970
  -- The form that last changed the record, so that a form opened before that change cannot undo it. Empty until then.
  last_change TEXT NOT NULL DEFAULT ''
) STRICT;

INSERT INTO new_items (id, owner_id, name, weight_grams, photo_key, count, distinction, condition, holder_id, location,
  last_checked_at, last_change)
SELECT id, owner_id, name, weight_grams, photo_key, count, distinction, condition, holder_id, location,
  last_checked_at, last_change
FROM items;

CREATE TABLE new_kits (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES spaces (id),
  name TEXT NOT NULL,
  last_change TEXT NOT NULL DEFAULT '' -- as for items
) STRICT;

INSERT INTO new_kits (id, owner_id, name, last_change) SELECT id, owner_id, name, last_change FROM kits;

CREATE TABLE new_kit_items (
  kit_id TEXT NOT NULL REFERENCES new_kits (id),
  item_id TEXT NOT NULL REFERENCES new_items (id),
  PRIMARY KEY (kit_id, item_id)
) STRICT;

INSERT INTO new_kit_items (kit_id, item_id) SELECT kit_id, item_id FROM kit_items;

DROP TABLE kit_items;
DROP TABLE kits;
DROP TABLE items;
-- Renaming a table also renames it in the references to it.
ALTER TABLE new_items RENAME TO items;
ALTER TABLE new_kits RENAME TO kits;
ALTER TABLE new_kit_items RENAME TO kit_items;

CREATE INDEX items_by_owner ON items (owner_id);
CREATE INDEX kits_by_owner ON kits (owner_id);
CREATE INDEX kits_by_item ON kit_items (item_id);

-- Gear that someone may be willing to lend. It is never a loan, and refers to no item.
CREATE TABLE lender_notes (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES spaces (id), -- whoever has access to this space can read the note
  lender TEXT NOT NULL,
  gear TEXT NOT NULL,
  last_change TEXT NOT NULL DEFAULT '' -- as for items
) STRICT;

CREATE INDEX lender_notes_by_owner ON lender_notes (owner_id);
