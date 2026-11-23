-- Up Migration
-- Postings stored by a company's first successful fetch: already open before the radar saw them, so not "new".
ALTER TABLE postings ADD COLUMN baseline boolean NOT NULL DEFAULT false;
-- Everything fetched so far came from first fetches (the second run found 0 new).
UPDATE postings SET baseline = true;

-- Down Migration
ALTER TABLE postings DROP COLUMN baseline;
