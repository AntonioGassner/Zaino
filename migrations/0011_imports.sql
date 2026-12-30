-- A list that someone has uploaded and not yet decided on. Applying or cancelling the import removes it.
CREATE TABLE imports (
  id TEXT PRIMARY KEY,
  person_id TEXT NOT NULL REFERENCES people (id), -- only they can see and apply it
  space_id TEXT NOT NULL REFERENCES spaces (id), -- the inventory that it is meant for
  list TEXT NOT NULL, -- a List in src/imports.ts as JSON
  expires_at INTEGER NOT NULL, -- seconds since 1970
  applied INTEGER NOT NULL DEFAULT 0 CHECK (applied IN (0, 1)) -- 1 only within the transaction that applies and removes it
) STRICT;

-- Which item each imported row stands for, so that a repeated import finds it whatever was changed in Zaino since.
CREATE TABLE imported_rows (
  space_id TEXT NOT NULL REFERENCES spaces (id), -- the inventory of the import, which may no longer own the item
  row_key TEXT NOT NULL, -- what src/imports.ts recognizes the row by
  item_id TEXT NOT NULL REFERENCES items (id),
  PRIMARY KEY (space_id, row_key)
) STRICT;
