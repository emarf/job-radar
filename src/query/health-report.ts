import type { Db } from '../db.ts';

// The reads of `radar health` that src/query/health.ts does not do. All of them only read.
// Names and reasons come back raw: the caller cleans them.

const DAY = 86_400_000;
const DROPPED_DAYS = 30;
const LOAD_TIME_DAYS = 7;
const SLOWEST = 5;

export type Loads = { any: boolean; lastGood: Date | null };
export type Dropped = { name: string; endedAt: Date; reason: string };
export type LoadTime = { name: string; median: number; longest: number }; // seconds

// A load is a fetch_runs row with finished_at; its time is started_at.
export async function readLoads(db: Db): Promise<Loads> {
  const { rows } = await db.query<Loads>(
    `SELECT count(*) > 0 AS "any",
            max(started_at) FILTER (WHERE status = 'ok') AS "lastGood"
     FROM fetch_runs WHERE finished_at IS NOT NULL`,
  );
  return rows[0];
}

// spec 007-radar-health D4: dropped in the last 30 days, and the company did not become active again
export async function listDropped(db: Db, now: Date): Promise<Dropped[]> {
  const { rows } = await db.query<Dropped>(
    `SELECT d.name, d.ended_at AS "endedAt", d.end_reason AS reason
     FROM discovered_companies d
     WHERE d.state = 'dropped' AND d.ended_at >= $1
       AND NOT EXISTS (SELECT 1 FROM companies c
                       WHERE c.ats = d.ats AND c.board = d.board AND c.active)
     ORDER BY d.name, d.id`,
    [new Date(now.getTime() - DROPPED_DAYS * DAY)],
  );
  return rows;
}

// spec 007-radar-health D11: the good loads of the last 7 days, the highest medians first. A load that ends
// before it starts is left out: the two times come from two clocks.
export async function listLoadTimes(db: Db, now: Date): Promise<LoadTime[]> {
  const { rows } = await db.query<LoadTime>(
    `SELECT c.name,
            percentile_cont(0.5) WITHIN GROUP
              (ORDER BY extract(epoch FROM r.finished_at - r.started_at)::float8) AS median,
            max(extract(epoch FROM r.finished_at - r.started_at))::float8 AS longest
     FROM fetch_runs r
     JOIN companies c ON c.id = r.company_id AND c.active
     WHERE r.status = 'ok' AND r.finished_at >= r.started_at AND r.started_at >= $1
     GROUP BY c.id
     ORDER BY median DESC, c.name, c.id
     LIMIT $2`,
    [new Date(now.getTime() - LOAD_TIME_DAYS * DAY), SLOWEST],
  );
  return rows;
}
