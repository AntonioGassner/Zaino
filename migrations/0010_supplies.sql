-- How much is left of an item that gets used up. NULL for other gear.
ALTER TABLE items ADD COLUMN fill TEXT CHECK (fill IN ('full', 'partial'));
-- What is left in one piece. NULL when nobody has recorded it.
ALTER TABLE items ADD COLUMN amount_grams INTEGER CHECK (amount_grams IS NULL OR (amount_grams > 0 AND fill IS NOT NULL));
ALTER TABLE items ADD COLUMN amount_basis TEXT
  CHECK (amount_basis IN ('measured', 'estimated') AND (amount_basis IS NULL) = (amount_grams IS NULL));

-- Who may take the supplies of a deposit that are not theirs. Provisional: only someone at this computer adds a row, until
-- it is decided when people may use the consumables of others.
CREATE TABLE supply_permissions (
  deposit_id TEXT NOT NULL REFERENCES deposits (id),
  taker_id TEXT NOT NULL REFERENCES people (id),
  PRIMARY KEY (deposit_id, taker_id)
) STRICT;
