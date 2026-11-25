-- Up Migration
-- The candidate's own verdict on a posting: the ground truth radar eval measures the ranking against.
CREATE TABLE labels (
    posting_id int PRIMARY KEY REFERENCES postings (id) ON DELETE CASCADE,
    label text NOT NULL CHECK (label IN ('fit', 'no')),
    note text,
    created_at timestamptz NOT NULL DEFAULT now()
);

-- Down Migration
DROP TABLE labels;
