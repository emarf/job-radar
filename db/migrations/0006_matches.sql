-- Up Migration
-- strength: evidence that supports a fit; gap: something the candidate lacks (listed under gaps in profile.yaml).
ALTER TABLE profile_facts
    ADD COLUMN kind text NOT NULL DEFAULT 'strength' CHECK (kind IN ('strength', 'gap'));

-- One score per posting and profile version. top_fact_ids: the closest strengths, for the explanation.
CREATE TABLE matches (
    posting_id int NOT NULL REFERENCES postings (id) ON DELETE CASCADE,
    profile_version text NOT NULL,
    score float8 NOT NULL,
    top_fact_ids int[] NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (posting_id, profile_version)
);
CREATE INDEX matches_version_score_idx ON matches (profile_version, score DESC);

-- Down Migration
DROP TABLE matches;
ALTER TABLE profile_facts DROP COLUMN kind;
