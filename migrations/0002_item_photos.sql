-- The key of the item's photo in the PHOTOS bucket. NULL while it has none.
ALTER TABLE items ADD COLUMN photo_key TEXT;
