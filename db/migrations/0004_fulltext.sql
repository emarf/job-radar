-- Up Migration
-- Words from the title weigh A (most), words from the description D (least), so a title match
-- outranks a passing mention. '/' becomes a space: otherwise "React/TypeScript" is one token
-- (Postgres reads it as a file path) and a search for "react" misses it.
ALTER TABLE postings ADD COLUMN search_tsv tsvector GENERATED ALWAYS AS (
  setweight(to_tsvector('english', replace(title, '/', ' ')), 'A') ||
  setweight(to_tsvector('english', replace(description_text, '/', ' ')), 'D')
) STORED;

CREATE INDEX postings_search_tsv_idx ON postings USING gin (search_tsv);

-- Down Migration
ALTER TABLE postings DROP COLUMN search_tsv;
