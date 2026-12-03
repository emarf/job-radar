-- Up Migration
-- Technologies outside the candidate's stack that a posting asks for (src/enrich/needs.ts), shown as a hint.
-- Filled by sync, so open postings get it on the next fetch; older closed postings keep the empty list.
ALTER TABLE postings ADD COLUMN needs text[] NOT NULL DEFAULT '{}';

-- Down Migration
ALTER TABLE postings DROP COLUMN needs;
