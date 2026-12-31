-- The form that last changed the record, so that a form opened before that change cannot undo it. Empty until then.
ALTER TABLE items ADD COLUMN last_change TEXT NOT NULL DEFAULT '';
ALTER TABLE kits ADD COLUMN last_change TEXT NOT NULL DEFAULT '';
