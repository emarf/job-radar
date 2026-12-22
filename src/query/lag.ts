import type { Db } from '../db.ts';

export type Interval = { median: number; max: number } | null; // seconds; null: no postings to measure

export type LagStats = {
  count: number;
  publishedToSeen: Interval;
  seenToAlerted: Interval;
  publishedToAlerted: Interval;
  // published_at later than first_seen_at: left out of the two intervals that start at publication (FR-009)
  futurePublished: number;
  noPublishedAt: { ats: string; count: number }[]; // FR-010
};

type Row = {
  count: number;
  future: number;
  ps_med: number | null;
  ps_max: number | null;
  sa_med: number | null;
  sa_max: number | null;
  pa_med: number | null;
  pa_max: number | null;
};

const iv = (median: number | null, max: number | null): Interval =>
  median === null || max === null ? null : { median, max };

// Lag of postings alerted since `since`, D9 postings left out (spec 001-apply-early D8, FR-008..010).
// Baseline postings stay out too: a sent one of the 0010 backlog has a lag of weeks.
// Intervals in seconds. Postings without published_at count only in first seen → alerted.
export async function lagStats(db: Db, since: Date): Promise<LagStats> {
  const { rows } = await db.query<Row>(
    `WITH w AS (
       SELECT published_at, first_seen_at, alerted_at,
              published_at IS NOT NULL AND published_at <= first_seen_at AS pub_ok
       FROM postings
       WHERE alerted_at >= $1 AND NOT alert_baseline AND NOT baseline
     )
     SELECT count(*)::int AS count,
            count(*) FILTER (WHERE published_at > first_seen_at)::int AS future,
            percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM first_seen_at - published_at))
              FILTER (WHERE pub_ok)::float8 AS ps_med,
            max(extract(epoch FROM first_seen_at - published_at)) FILTER (WHERE pub_ok)::float8 AS ps_max,
            percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM alerted_at - first_seen_at))::float8 AS sa_med,
            max(extract(epoch FROM alerted_at - first_seen_at))::float8 AS sa_max,
            percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM alerted_at - published_at))
              FILTER (WHERE pub_ok)::float8 AS pa_med,
            max(extract(epoch FROM alerted_at - published_at)) FILTER (WHERE pub_ok)::float8 AS pa_max
     FROM w`,
    [since],
  );
  const { rows: ats } = await db.query<{ ats: string; count: number }>(
    `SELECT c.ats, count(*)::int AS count
     FROM postings p JOIN companies c ON c.id = p.company_id
     WHERE p.alerted_at >= $1 AND NOT p.alert_baseline AND NOT p.baseline AND p.published_at IS NULL
     GROUP BY c.ats ORDER BY count DESC, c.ats`,
    [since],
  );
  const r = rows[0];
  return {
    count: r.count,
    publishedToSeen: iv(r.ps_med, r.ps_max),
    seenToAlerted: iv(r.sa_med, r.sa_max),
    publishedToAlerted: iv(r.pa_med, r.pa_max),
    futurePublished: r.future,
    noPublishedAt: ats,
  };
}
