import type pg from 'pg';

export type MatchItem = {
  postingId: number;
  company: string;
  title: string;
  location: string;
  verdict: string;
  url: string;
  score: number;
  topFacts: { id: number; heading: string }[];
};

// Best-scored open postings of active companies for one profile version (the latest scored one if not given).
// Postings that closed or went drop after scoring are left out here rather than deleted from matches.
// The same role posted once per city is listed once, its best-scored copy (as in search).
export async function listMatches(
  db: pg.Client,
  options: { version?: string; since?: Date; limit: number },
): Promise<MatchItem[]> {
  const { rows } = await db.query<MatchItem>(
    `SELECT * FROM (
     SELECT DISTINCT ON (c.name, lower(p.title))
            p.id AS "postingId", c.name AS company, p.title, p.location,
            p.location_verdict AS verdict, p.url, m.score,
            ARRAY(SELECT json_build_object('id', f.id, 'heading', f.heading)
                  FROM unnest(m.top_fact_ids) WITH ORDINALITY AS t(id, n)
                  JOIN profile_facts f ON f.id = t.id
                  ORDER BY t.n) AS "topFacts"
     FROM matches m
     JOIN postings p ON p.id = m.posting_id
     JOIN companies c ON c.id = p.company_id
     WHERE m.profile_version = COALESCE($1,
             (SELECT profile_version FROM matches ORDER BY created_at DESC LIMIT 1))
       AND p.closed_at IS NULL AND c.active AND p.location_verdict <> 'drop'
       AND ($2::timestamptz IS NULL OR p.first_seen_at >= $2)
     ORDER BY c.name, lower(p.title), m.score DESC, p.id
     ) best
     ORDER BY score DESC, "postingId"
     LIMIT $3`,
    [options.version ?? null, options.since ?? null, options.limit],
  );
  return rows;
}
