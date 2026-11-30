import type { Db } from '../db.ts';

export type MatchItem = {
  postingId: number;
  company: string;
  title: string;
  location: string;
  verdict: string;
  url: string;
  publishedAt: Date | null;
  score: number;
  topFacts: { id: number; heading: string }[];
};

// Best-scored open postings of active companies for one profile version (the latest scored one if not given).
// Postings that closed or went drop after scoring are left out here rather than deleted from matches.
// The same role posted once per city is listed once, its best-scored copy (as in search).
// newOnly leaves out baseline postings (open before the radar first saw the company), as radar new does.
export async function listMatches(
  db: Db,
  options: { version?: string; since?: Date; limit: number; newOnly?: boolean },
): Promise<MatchItem[]> {
  const { rows } = await db.query<MatchItem>(
    `SELECT * FROM (
     SELECT DISTINCT ON (c.name, lower(p.title))
            p.id AS "postingId", c.name AS company, p.title, p.location,
            p.location_verdict AS verdict, p.url, p.published_at AS "publishedAt", m.score,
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
       AND NOT ($4 AND p.baseline)
     ORDER BY c.name, lower(p.title), m.score DESC, p.id
     ) best
     ORDER BY score DESC, "postingId"
     LIMIT $3`,
    [
      options.version ?? null,
      options.since ?? null,
      options.limit,
      options.newOnly ?? false,
    ],
  );
  return rows;
}

type FactText = { id: number; heading: string; text: string };

// What an explanation of one posting's fit may use: its stored top strengths and every gap of the version.
// undefined if the posting does not exist; facts empty if it has no score for this version.
export async function matchContext(
  db: Db,
  version: string,
  postingId: number,
): Promise<
  { scored: boolean; facts: FactText[]; gaps: FactText[] } | undefined
> {
  const { rows } = await db.query<{ scored: boolean; facts: FactText[] }>(
    `SELECT m.posting_id IS NOT NULL AS scored,
            ARRAY(SELECT json_build_object('id', f.id, 'heading', f.heading, 'text', f.text)
                  FROM unnest(m.top_fact_ids) WITH ORDINALITY AS t(id, n)
                  JOIN profile_facts f ON f.id = t.id
                  ORDER BY t.n) AS facts
     FROM postings p
     LEFT JOIN matches m ON m.posting_id = p.id AND m.profile_version = $1
     WHERE p.id = $2`,
    [version, postingId],
  );
  if (rows.length === 0) return undefined;
  const { rows: gaps } = await db.query<FactText>(
    `SELECT id, heading, text FROM profile_facts
     WHERE version = $1 AND kind = 'gap' ORDER BY id`,
    [version],
  );
  return { scored: rows[0].scored, facts: rows[0].facts, gaps };
}
