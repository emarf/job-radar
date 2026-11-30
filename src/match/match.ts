import type { Db } from '../db.ts';
import { embedQuery } from '../enrich/embed.ts';
import type { Profile } from './profile.ts';

// Subtracted from an `unclear` posting's score. Scores sit in a narrow band (about 0.6–0.8), so the ×0.8 of
// the first plan would push every unclear posting below every ok one.
// shortcut: picked by eye; tune it with the labels and radar eval of Task 12.
export const UNCLEAR_PENALTY = 0.02;

// Scores open postings of active companies (first seen after `since`, if given) against the profile.
// score = cosine similarity of the posting to the target role, minus the penalty for unclear; drop is not scored.
// top_fact_ids = 3 strengths for the explanation to cite: the ones this posting is unusually close to
// (similarity minus the fact's average over all open postings, in standard deviations). Plain closeness
// picked the same general fact for 1,018 of 1,019 real postings. Facts do not change the score: measured on
// 5,819 real postings, adding them separated frontend from backend roles worse.
// Returns how many postings were scored.
export async function matchAll(
  db: Db,
  profile: Profile,
  since?: Date,
): Promise<number> {
  const { rows } = await db.query<{ n: number }>(
    'SELECT count(*)::int AS n FROM profile_facts WHERE version = $1',
    [profile.version],
  );
  if (rows[0].n === 0)
    throw new Error(
      `no facts for profile version ${profile.version}: run radar facts first`,
    );

  const target = await embedQuery(profile.target);
  const result = await db.query(
    `WITH open_postings AS (
       SELECT p.id, p.location_verdict, p.first_seen_at, e.embedding
       FROM postings p
       JOIN companies c ON c.id = p.company_id
       JOIN posting_embeddings e ON e.posting_id = p.id
       WHERE p.closed_at IS NULL AND c.active
     ),
     fact_stats AS (  -- how close each strength usually is to a posting
       SELECT f.id, f.embedding,
              avg(1 - (f.embedding <=> o.embedding)) AS mean,
              stddev(1 - (f.embedding <=> o.embedding)) AS sd
       FROM profile_facts f CROSS JOIN open_postings o
       WHERE f.version = $2 AND f.kind = 'strength'
       GROUP BY f.id, f.embedding
     )
     INSERT INTO matches (posting_id, profile_version, score, top_fact_ids)
     SELECT o.id, $2,
            1 - (o.embedding <=> $1)
              - CASE WHEN o.location_verdict = 'unclear' THEN $3::float8 ELSE 0 END,
            ARRAY(SELECT s.id FROM fact_stats s
                  ORDER BY (1 - (s.embedding <=> o.embedding) - s.mean) / NULLIF(s.sd, 0) DESC NULLS LAST,
                           s.embedding <=> o.embedding
                  LIMIT 3)
     FROM open_postings o
     WHERE o.location_verdict <> 'drop'
       AND ($4::timestamptz IS NULL OR o.first_seen_at >= $4)
     ON CONFLICT (posting_id, profile_version) DO UPDATE
       SET score = EXCLUDED.score, top_fact_ids = EXCLUDED.top_fact_ids,
           created_at = now()`,
    [JSON.stringify(target), profile.version, UNCLEAR_PENALTY, since ?? null],
  );
  return result.rowCount ?? 0;
}
