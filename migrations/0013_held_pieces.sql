-- How many of the pieces on hand their owner is known to have. Nobody has said who has the others. This replaces holder_id,
-- which could only say the same about all of them. No association has a piece, so its items keep 0.
ALTER TABLE items ADD COLUMN held_count INTEGER NOT NULL DEFAULT 0 CHECK (held_count BETWEEN 0 AND count);

UPDATE items SET held_count = count
  - (SELECT coalesce(sum(loans.count), 0) FROM loans WHERE item_id = items.id AND returned_at IS NULL)
  - (SELECT coalesce(sum(deposits.count), 0) FROM deposits WHERE item_id = items.id)
WHERE holder_id = owner_id;

-- How many of the lent or stored pieces their owner was known to have before, which a return restores.
ALTER TABLE loans ADD COLUMN held_count INTEGER NOT NULL DEFAULT 0 CHECK (held_count BETWEEN 0 AND count);
ALTER TABLE deposits ADD COLUMN held_count INTEGER NOT NULL DEFAULT 0 CHECK (held_count BETWEEN 0 AND count);

UPDATE loans SET held_count = count WHERE item_id IN (SELECT id FROM items WHERE holder_id = owner_id);
UPDATE deposits SET held_count = count WHERE item_id IN (SELECT id FROM items WHERE holder_id = owner_id);

ALTER TABLE items DROP COLUMN holder_id;
