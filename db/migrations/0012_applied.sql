-- Up Migration
-- spec 003-applied-filter D10, FR-002, FR-014: copy of the rows of the last successful Notion read.
-- Five fields only: no Notion page id, no Notes, no Evidence.
CREATE TABLE applied_rows (
    position integer PRIMARY KEY,
    company text NOT NULL,
    role text NOT NULL,
    posting_url text NOT NULL,
    status text,
    applied_on date
);

-- One row at most. No row: never read. row_count 0: read and empty.
CREATE TABLE applied_copy (
    id boolean PRIMARY KEY DEFAULT true CHECK (id),
    read_at timestamptz NOT NULL,
    row_count integer NOT NULL
);

-- Down Migration
DROP TABLE applied_copy;
DROP TABLE applied_rows;
