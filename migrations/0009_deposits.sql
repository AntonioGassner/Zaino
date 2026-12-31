-- Who left which pieces of an item in a stash, and when. An empty one stays, as the history of the item.
CREATE TABLE deposits (
  id TEXT PRIMARY KEY,
  item_id TEXT NOT NULL REFERENCES items (id),
  stash_id TEXT NOT NULL REFERENCES spaces (id),
  count INTEGER NOT NULL CHECK (count >= 0), -- how many pieces are still there
  depositor_id TEXT REFERENCES people (id), -- NULL when the depositor has no account
  depositor_name TEXT, -- NULL when depositor_id tells
  recorder_id TEXT NOT NULL REFERENCES people (id),
  deposited_on TEXT NOT NULL CHECK (deposited_on IS date(deposited_on)), -- a calendar day, such as 2026-03-05
  -- The last recorded holder before the deposit. Both are NULL when it was unknown.
  last_holder_id TEXT REFERENCES people (id),
  last_holder_name TEXT,
  last_checked_at INTEGER, -- as for items, but only for the pieces in the stash
  CHECK ((depositor_id IS NULL) = (depositor_name IS NOT NULL)),
  CHECK (last_holder_id IS NULL OR last_holder_name IS NULL)
) STRICT;

CREATE INDEX deposits_by_item ON deposits (item_id);
CREATE INDEX deposits_by_stash ON deposits (stash_id) WHERE count > 0;

-- Who took pieces out of a stash. Unless they own them, that began a loan with the same identifier.
CREATE TABLE withdrawals (
  id TEXT PRIMARY KEY,
  deposit_id TEXT NOT NULL REFERENCES deposits (id),
  taker_id TEXT NOT NULL REFERENCES people (id),
  count INTEGER NOT NULL CHECK (count > 0),
  taken_at INTEGER NOT NULL DEFAULT (unixepoch()) -- seconds since 1970
) STRICT;

CREATE INDEX withdrawals_by_deposit ON withdrawals (deposit_id);

-- Lets one person record one deposit of gear that is not theirs to deposit. The deposit uses it up.
CREATE TABLE deposit_permissions (
  id TEXT PRIMARY KEY,
  item_id TEXT NOT NULL REFERENCES items (id),
  loan_id TEXT REFERENCES loans (id), -- NULL for pieces that are on hand
  loan_change TEXT, -- the loan's last_change at that time, because a handover ends the permission. NULL without a loan.
  count INTEGER NOT NULL CHECK (count > 0),
  giver_id TEXT NOT NULL REFERENCES people (id),
  recorder_id TEXT NOT NULL REFERENCES people (id),
  CHECK ((loan_id IS NULL) = (loan_change IS NULL))
) STRICT;

CREATE INDEX deposit_permissions_by_giver ON deposit_permissions (giver_id);
CREATE INDEX deposit_permissions_by_recorder ON deposit_permissions (recorder_id);
