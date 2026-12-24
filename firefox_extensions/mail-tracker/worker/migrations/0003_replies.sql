-- Upgrade a 0.3 database to 0.4: reply tracking.
ALTER TABLE emails ADD COLUMN replied_at INTEGER;
ALTER TABLE emails ADD COLUMN replied_from TEXT;
