-- Up Migration
-- spec 005-experience-fit D11, FR-004: what `radar check` or the owner decided. Sync never writes these.
ALTER TABLE postings
    ADD COLUMN experience_verdict text CHECK (experience_verdict IN ('fits', 'no', 'unsure')), -- NULL: not checked
    ADD COLUMN experience_reason text,
    ADD COLUMN experience_at timestamptz,
    ADD COLUMN experience_source text CHECK (experience_source IN ('check', 'owner')),
    ADD COLUMN experience_fingerprint text, -- spec 005-experience-fit D15: rubric and facts of a check answer
    ADD CONSTRAINT postings_experience_complete CHECK (
        num_nulls(experience_verdict, experience_reason, experience_at, experience_source) IN (0, 4)
    );

ALTER TABLE labels ADD COLUMN origin text CHECK (origin IN ('check-label', 'check-answer'));

-- One row at most. No row: no check and no eval yet.
CREATE TABLE check_record (
    id boolean PRIMARY KEY DEFAULT true CHECK (id),
    first_check_at timestamptz,
    eval jsonb
);

-- spec 005-experience-fit D11: PostgreSQL 16 cannot change a generated column, so drop and add.
ALTER TABLE postings DROP COLUMN verdict, DROP COLUMN verdict_reason;
ALTER TABLE postings
    ADD COLUMN verdict text GENERATED ALWAYS AS (
        CASE
            WHEN location_verdict = 'drop' THEN 'drop'
            WHEN experience_verdict = 'no' THEN 'drop'
            WHEN experience_verdict = 'fits' THEN location_verdict
            WHEN role_reason IS NOT NULL THEN 'drop'
            ELSE location_verdict
        END
    ) STORED,
    ADD COLUMN verdict_reason text GENERATED ALWAYS AS (
        CASE
            WHEN location_verdict <> 'drop' AND experience_verdict = 'no'
                THEN 'experience: ' || experience_reason
            WHEN location_verdict <> 'drop' AND experience_verdict = 'fits' THEN location_reason
            ELSE COALESCE('role: ' || role_reason, location_reason)
        END
    ) STORED;

-- spec 005-experience-fit D23: 0010 marked these as alerted with no message sent. The down section cannot
-- undo this.
UPDATE postings
SET alerted_at = NULL, alert_baseline = false
WHERE alert_baseline AND closed_at IS NULL AND NOT baseline
  AND location_verdict = 'ok' AND role_reason IS NOT NULL;

-- Down Migration
ALTER TABLE postings DROP COLUMN verdict, DROP COLUMN verdict_reason;
ALTER TABLE postings
    ADD COLUMN verdict text GENERATED ALWAYS AS (
        CASE WHEN role_reason IS NOT NULL THEN 'drop' ELSE location_verdict END
    ) STORED,
    ADD COLUMN verdict_reason text GENERATED ALWAYS AS (
        COALESCE('role: ' || role_reason, location_reason)
    ) STORED;
DROP TABLE check_record;
ALTER TABLE labels DROP COLUMN origin;
ALTER TABLE postings
    DROP CONSTRAINT postings_experience_complete,
    DROP COLUMN experience_verdict,
    DROP COLUMN experience_reason,
    DROP COLUMN experience_at,
    DROP COLUMN experience_source,
    DROP COLUMN experience_fingerprint;
