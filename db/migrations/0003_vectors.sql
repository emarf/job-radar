-- Up Migration
CREATE EXTENSION IF NOT EXISTS vector;

-- One vector per posting; content_hash tells whether it was made from the current text.
CREATE TABLE posting_embeddings (
  posting_id   integer PRIMARY KEY REFERENCES postings(id) ON DELETE CASCADE,
  embedding    vector(384) NOT NULL,
  model        text NOT NULL,
  content_hash text NOT NULL
);

-- Approximate nearest-neighbour index for cosine distance (the <=> operator).
CREATE INDEX posting_embeddings_hnsw_idx
  ON posting_embeddings USING hnsw (embedding vector_cosine_ops);

-- Down Migration
DROP TABLE posting_embeddings;
DROP EXTENSION IF EXISTS vector;
