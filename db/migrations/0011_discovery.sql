-- Up Migration
-- spec 002-more-companies data-model.md: companies found by the discovery step.
CREATE TABLE discovered_companies (
    id serial PRIMARY KEY,
    name text NOT NULL,
    ats text NOT NULL,
    board text NOT NULL,
    source text NOT NULL,
    post_title text NOT NULL,
    post_url text,
    post_date timestamptz,
    open_postings integer NOT NULL,
    ok_postings integer NOT NULL,
    state text NOT NULL CHECK (state IN ('active', 'dropped', 'removed', 'listed')),
    added_at timestamptz NOT NULL,
    ended_at timestamptz,
    end_reason text,
    UNIQUE (ats, board)
);
CREATE INDEX discovered_companies_name_idx ON discovered_companies (lower(btrim(name)));

-- spec 002-more-companies FR-006: source items already looked at. No poster name, no e-mail (FR-007).
CREATE TABLE discovery_seen (
    source text NOT NULL,
    item_id text NOT NULL,
    seen_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (source, item_id)
);

CREATE TABLE discovery_meta (
    key text PRIMARY KEY,
    value text NOT NULL
);

-- True when the fetch failed with HTTP 404 or 410 (R6).
ALTER TABLE fetch_runs ADD COLUMN not_found boolean NOT NULL DEFAULT false;

-- Down Migration
ALTER TABLE fetch_runs DROP COLUMN not_found;
DROP TABLE discovery_meta;
DROP TABLE discovery_seen;
DROP TABLE discovered_companies;
