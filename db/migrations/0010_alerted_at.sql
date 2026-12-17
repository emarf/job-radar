-- Up Migration
-- When a digest with this posting was sent (spec 001-apply-early D8). NULL: not alerted yet.
ALTER TABLE postings ADD COLUMN alerted_at timestamptz;
-- True for postings marked as alerted by this migration (D9); radar lag leaves them out.
ALTER TABLE postings ADD COLUMN alert_baseline boolean NOT NULL DEFAULT false;
-- spec 001-apply-early D9: every posting that exists now counts as alerted, so the first digest is not a flood.
UPDATE postings SET alerted_at = now(), alert_baseline = true;

-- Down Migration
ALTER TABLE postings DROP COLUMN alert_baseline;
ALTER TABLE postings DROP COLUMN alerted_at;
