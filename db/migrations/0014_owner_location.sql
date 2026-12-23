-- Up Migration
-- spec 005-experience-fit D11 (2026-12-23): the owner's "fits" also decides an unclear location.
-- PostgreSQL 16 cannot change a generated column, so drop and add. One statement rewrites the table once.
ALTER TABLE postings
    DROP COLUMN verdict,
    DROP COLUMN verdict_reason,
    ADD COLUMN verdict text GENERATED ALWAYS AS (
        CASE
            WHEN location_verdict = 'drop' THEN 'drop'
            WHEN experience_verdict = 'no' THEN 'drop'
            WHEN experience_verdict = 'fits' AND experience_source = 'owner' THEN 'ok'
            WHEN experience_verdict = 'fits' THEN location_verdict
            WHEN role_reason IS NOT NULL THEN 'drop'
            ELSE location_verdict
        END
    ) STORED,
    ADD COLUMN verdict_reason text GENERATED ALWAYS AS (
        CASE
            WHEN location_verdict <> 'drop' AND experience_verdict = 'no'
                THEN 'experience: ' || experience_reason
            WHEN location_verdict = 'unclear' AND experience_verdict = 'fits' AND experience_source = 'owner'
                THEN 'you said yes, location was unclear: ' || location_reason
            WHEN location_verdict <> 'drop' AND experience_verdict = 'fits' THEN location_reason
            ELSE COALESCE('role: ' || role_reason, location_reason)
        END
    ) STORED;

-- Down Migration
ALTER TABLE postings
    DROP COLUMN verdict,
    DROP COLUMN verdict_reason,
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
