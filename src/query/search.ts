import type { Db } from '../db.ts';
import { embedQuery } from '../enrich/embed.ts';

export type SearchFilters = { since?: Date; includeDropped?: boolean };

export type SearchHit = {
  postingId: number;
  title: string;
  company: string;
  location: string;
  verdict: string;
  url: string;
  score: number;
};

const CANDIDATES = 50; // taken from each of the two searches before merging
const RRF_K = 60; // standard RRF constant: damps the gap between rank 1 and rank 2

// Shared WHERE for both searches: open postings, optional window, drop hidden unless asked.
// $1 is the query text in one and the query vector in the other. ${} here only pastes
// constants from this file; user input always goes through $n parameters.
const FILTERS = `p.closed_at IS NULL
  AND p.company_id IN (SELECT id FROM companies WHERE active)
  AND ($2::timestamptz IS NULL OR p.first_seen_at >= $2)
  AND ($3 OR p.verdict <> 'drop')`;

// Keyword search. Any query word may match (OR); more matches and title matches rank higher.
const KEYWORD_SQL = `
  SELECT p.id FROM postings p,
    to_tsquery('simple', replace(plainto_tsquery('english', replace($1, '/', ' '))::text, '&', '|')) q
  WHERE p.search_tsv @@ q AND ${FILTERS}
  ORDER BY ts_rank(p.search_tsv, q) DESC, p.id
  LIMIT ${CANDIDATES}`;

// Meaning search. Ordering by the <=> distance alone is what lets Postgres use the HNSW index,
// so the id tie-breaker sits outside: equal distances always get the same ranks.
// shortcut: a tie that straddles the LIMIT may still pick either row; widen the inner limit if it matters.
const VECTOR_SQL = `
  SELECT id FROM (
    SELECT p.id, e.embedding <=> $1 AS distance
    FROM posting_embeddings e JOIN postings p ON p.id = e.posting_id
    WHERE ${FILTERS}
    ORDER BY distance
    LIMIT ${CANDIDATES}
  ) nearest
  ORDER BY distance, id`;

export async function search(
  db: Db,
  query: string,
  filters: SearchFilters = {},
  limit = 20,
): Promise<SearchHit[]> {
  const vector = await embedQuery(query);
  const filterParams = [filters.since ?? null, filters.includeDropped ?? false];

  // The index hands out ~40 nearest rows and the filters run after it; without this,
  // filtering out the many drop postings could leave fewer rows than asked for.
  await db.query('SET hnsw.iterative_scan = strict_order');
  const keyword = await db.query<{ id: number }>(KEYWORD_SQL, [
    query,
    ...filterParams,
  ]);
  const semantic = await db.query<{ id: number }>(VECTOR_SQL, [
    JSON.stringify(vector),
    ...filterParams,
  ]);

  const scores = rrf([
    keyword.rows.map((r) => r.id),
    semantic.rows.map((r) => r.id),
  ]);
  if (scores.size === 0) return [];

  const { rows } = await db.query<Omit<SearchHit, 'score'>>(
    `SELECT p.id AS "postingId", p.title, c.name AS company, p.location,
            p.verdict, p.url
     FROM postings p JOIN companies c ON c.id = p.company_id
     WHERE p.id = ANY($1)`,
    [[...scores.keys()]],
  );
  const hits = rows
    .map((r) => ({ ...r, score: scores.get(r.postingId)! }))
    .sort((a, b) => b.score - a.score || a.postingId - b.postingId);
  return dedupe(hits).slice(0, limit);
}

// Reciprocal Rank Fusion: each list gives 1 / (60 + rank) to every id it contains; the sums decide.
// Only ranks are used, so the two searches' very different score scales never have to be compared.
export function rrf(lists: number[][]): Map<number, number> {
  const scores = new Map<number, number>();

  for (const list of lists) {
    list.forEach((id, rank) => {
      scores.set(id, (scores.get(id) ?? 0) + 1 / (RRF_K + rank + 1));
    });
  }

  return scores;
}

// The same role posted once per city shows up once, the best-scored copy.
function dedupe(hits: SearchHit[]): SearchHit[] {
  const seen = new Set<string>();
  return hits.filter((h) => {
    const key = `${h.company}\n${h.title.toLowerCase()}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
