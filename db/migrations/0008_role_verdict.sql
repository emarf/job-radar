-- Up Migration
-- The role check gets its own column instead of sharing location_verdict. Every filter reads the combined
-- verdict, which Postgres computes from both, so a query cannot check one and forget the other.
ALTER TABLE postings ADD COLUMN role_reason text; -- NULL: a role the candidate does; else why not ("manager")

-- Role drops were stored as location drops with reason "role: …". Their real location verdict is unknown until
-- the next fetch recomputes it; closed postings keep the placeholder, which only shows in their reason.
UPDATE postings
SET role_reason = substring(location_reason FROM 7),
    location_verdict = 'unclear',
    location_reason = 'not classified yet'
WHERE location_reason LIKE 'role: %';

ALTER TABLE postings
    ADD COLUMN verdict text GENERATED ALWAYS AS (
        CASE WHEN role_reason IS NOT NULL THEN 'drop' ELSE location_verdict END
    ) STORED,
    ADD COLUMN verdict_reason text GENERATED ALWAYS AS (
        COALESCE('role: ' || role_reason, location_reason)
    ) STORED;

-- Down Migration
ALTER TABLE postings DROP COLUMN verdict, DROP COLUMN verdict_reason;
UPDATE postings
SET location_verdict = 'drop', location_reason = 'role: ' || role_reason
WHERE role_reason IS NOT NULL;
ALTER TABLE postings DROP COLUMN role_reason;
