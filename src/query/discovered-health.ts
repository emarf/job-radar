import type { Db } from '../db.ts';

const CLOCK_DAYS = 60;
const DAY_MS = 86_400_000;

export type DropDue = {
  id: number;
  companyId: number;
  reason: 'no ok posting in 60 days' | 'board gone';
};

export type DiscoveredView = {
  name: string;
  ats: string;
  board: string;
  source: string;
  postTitle: string;
  postUrl: string | null;
  okCount: number;
  daysLeft: number;
};

// spec 002-more-companies D12 (R8): the later of added_at and the first_seen_at of the latest
// non-baseline ok posting.
export async function clockStart(
  db: Db,
  discoveredId: number,
): Promise<Date | null> {
  const { rows } = await db.query<{ start: Date | null }>(
    `SELECT GREATEST(d.added_at, max(p.first_seen_at) FILTER (WHERE p.verdict = 'ok' AND NOT p.baseline)) AS start
     FROM discovered_companies d
     LEFT JOIN companies c ON c.ats = d.ats AND c.board = d.board
     LEFT JOIN postings p ON p.company_id = c.id
     WHERE d.id = $1 GROUP BY d.id`,
    [discoveredId],
  );
  return rows[0]?.start ?? null;
}

// spec 002-more-companies D13: non-baseline ok postings, open or closed
export async function okPostingCount(
  db: Db,
  discoveredId: number,
): Promise<number> {
  const { rows } = await db.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM discovered_companies d
     JOIN companies c ON c.ats = d.ats AND c.board = d.board
     JOIN postings p ON p.company_id = c.id AND p.verdict = 'ok' AND NOT p.baseline
     WHERE d.id = $1`,
    [discoveredId],
  );
  return rows[0].n;
}

export function daysLeft(start: Date, now: Date): number {
  const gone = Math.floor((now.getTime() - start.getTime()) / DAY_MS);
  return Math.max(0, CLOCK_DAYS - gone);
}

// spec 002-more-companies B7, D11, D12 (R8): active rows to drop, with the fixed reason
export async function listDropDue(db: Db, now: Date): Promise<DropDue[]> {
  const { rows } = await db.query<{
    id: number;
    company_id: number;
    stale: boolean;
    gone: boolean;
  }>(
    `SELECT d.id, c.id AS company_id,
       COALESCE(GREATEST(d.added_at, (SELECT max(p.first_seen_at) FROM postings p
                 WHERE p.company_id = c.id AND p.verdict = 'ok' AND NOT p.baseline)), d.added_at)
         <= $1::timestamptz - interval '60 days' AS stale,
       (SELECT count(*) = 3 AND bool_and(r.not_found) FROM (
          SELECT f.not_found FROM fetch_runs f
          WHERE f.company_id = c.id AND f.started_at >= d.added_at
          ORDER BY f.started_at DESC, f.id DESC LIMIT 3) r) AS gone
     FROM discovered_companies d
     JOIN companies c ON c.ats = d.ats AND c.board = d.board
     WHERE d.state = 'active' ORDER BY d.id`,
    [now],
  );
  // a dead board wins: it is the more specific reason
  return rows
    .filter((r) => r.gone || r.stale)
    .map((r) => ({
      id: r.id,
      companyId: r.company_id,
      reason: r.gone ? 'board gone' : 'no ok posting in 60 days',
    }));
}

// For `radar discover`: raw text, the caller cleans it (FR-008).
export async function listDiscoveredView(
  db: Db,
  now: Date,
): Promise<DiscoveredView[]> {
  const { rows } = await db.query<{
    id: number;
    name: string;
    ats: string;
    board: string;
    source: string;
    post_title: string;
    post_url: string | null;
  }>(
    `SELECT id, name, ats, board, source, post_title, post_url
     FROM discovered_companies WHERE state = 'active' ORDER BY added_at DESC, id DESC`,
  );
  const view: DiscoveredView[] = [];
  for (const r of rows) {
    const start = (await clockStart(db, r.id)) ?? now;
    view.push({
      name: r.name,
      ats: r.ats,
      board: r.board,
      source: r.source,
      postTitle: r.post_title,
      postUrl: r.post_url,
      okCount: await okPostingCount(db, r.id),
      daysLeft: daysLeft(start, now),
    });
  }
  return view;
}
