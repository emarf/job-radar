-- Up Migration
-- One row per fact taken from the candidate's own markdown files (see profile.yaml), with its vector.
-- version: which profile the fact belongs to, so scores from different profile versions can be compared.
CREATE TABLE profile_facts (
    id serial PRIMARY KEY,
    version text NOT NULL,
    source_file text NOT NULL,
    heading text NOT NULL,
    text text NOT NULL,
    embedding vector(384) NOT NULL,
    model text NOT NULL
);

-- Down Migration
DROP TABLE profile_facts;
