import type { Db } from '../db.ts';

type Details =
  | {
      kind: 'failing';
      since: Date; // the last good load, or the first load
      everGood: boolean;
      errors: number; // since the last good load
      lastError: string | null;
    }
  | { kind: 'silent'; since: Date; before: number }
  | { kind: 'last-failed'; errors: number; lastGood: Date | null }
  | { kind: 'no-open'; since: Date | null } // null: never had a posting
  | { kind: 'no-new'; newest: Date };

// The name and the error text are untrusted: the caller cleans them.
export type CompanyHealth = { companyId: number; name: string } & Details;
export type Problem = Extract<CompanyHealth, { kind: 'failing' | 'silent' }>;

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const FAILING_ERRORS = 3;
const FAILING_AFTER = 24 * HOUR;
const SILENT_HAD = 5;
const NO_NEW_AFTER = 30 * DAY;

type Row = {
  companyId: number;
  name: string;
  firstAt: Date;
  goodAt: Date | null;
  errors: number;
  lastStatus: string;
  lastError: string | null;
  open: number;
  closedAt: Date | null; // the last load that closed a posting
  before: number | null; // highest open count in the 7 days before closedAt
  confirmed: boolean; // a good load 24 hours or more after closedAt
  newest: Date | null;
};

// spec 007-radar-health D4: the first rule that matches wins
function classify(r: Row, now: Date): Details | null {
  const since = r.goodAt ?? r.firstAt;
  // spec 007-radar-health D1
  if (
    r.errors >= FAILING_ERRORS &&
    now.getTime() - since.getTime() >= FAILING_AFTER
  )
    return {
      kind: 'failing',
      since,
      everGood: r.goodAt !== null,
      errors: r.errors,
      lastError: r.lastError,
    };
  // spec 007-radar-health D2; D3: only a drop to 0 counts
  if (
    r.open <= 0 &&
    r.closedAt &&
    r.confirmed &&
    r.before !== null &&
    r.before >= SILENT_HAD
  )
    return { kind: 'silent', since: r.closedAt, before: r.before };
  if (r.lastStatus === 'error')
    return { kind: 'last-failed', errors: r.errors, lastGood: r.goodAt };
  if (r.open <= 0) return { kind: 'no-open', since: r.closedAt };
  if (r.newest && now.getTime() - r.newest.getTime() > NO_NEW_AFTER)
    return { kind: 'no-new', newest: r.newest };
  return null;
}

// At most one entry for each active company with a load, by name. A load is a fetch_runs row with
// finished_at; its time is started_at, and loads are in id order. The open count after a load is the sum of
// new_count - closed_count up to that load.
export async function listCompanyHealth(
  db: Db,
  now: Date,
): Promise<CompanyHealth[]> {
  const { rows } = await db.query<Row>(
    `WITH loads AS (
       SELECT r.company_id, r.id, r.started_at, r.status, r.error, r.closed_count,
              (sum(r.new_count - r.closed_count)
                 OVER (PARTITION BY r.company_id ORDER BY r.id))::int AS open
       FROM fetch_runs r
       JOIN companies c ON c.id = r.company_id AND c.active
       WHERE r.finished_at IS NOT NULL
     ),
     ids AS (
       SELECT company_id, min(id) AS first_id, max(id) AS last_id,
              max(id) FILTER (WHERE status = 'ok') AS good_id,
              max(id) FILTER (WHERE closed_count > 0) AS closed_id
       FROM loads GROUP BY company_id
     )
     SELECT c.id AS "companyId", c.name,
            first.started_at AS "firstAt", good.started_at AS "goodAt",
            (SELECT count(*)::int FROM loads e
             WHERE e.company_id = c.id AND e.status = 'error'
               AND e.id > COALESCE(i.good_id, 0)) AS errors,
            last.status AS "lastStatus", last.error AS "lastError", last.open,
            closed.started_at AS "closedAt",
            -- the loads of the 7 days, and the last load before them (the count when they began)
            GREATEST(
              (SELECT max(w.open) FROM loads w
               WHERE w.company_id = c.id AND w.id < closed.id
                 AND w.started_at >= closed.started_at - interval '168 hours'),
              (SELECT b.open FROM loads b
               WHERE b.company_id = c.id AND b.id < closed.id
                 AND b.started_at < closed.started_at - interval '168 hours'
               ORDER BY b.id DESC LIMIT 1)) AS before,
            EXISTS (SELECT 1 FROM loads o
                    WHERE o.company_id = c.id AND o.status = 'ok' AND o.id > closed.id
                      AND o.started_at >= closed.started_at + interval '24 hours') AS confirmed,
            (SELECT max(p.first_seen_at) FROM postings p WHERE p.company_id = c.id) AS newest
     FROM ids i
     JOIN companies c ON c.id = i.company_id
     JOIN loads first ON first.id = i.first_id
     JOIN loads last ON last.id = i.last_id
     LEFT JOIN loads good ON good.id = i.good_id
     LEFT JOIN loads closed ON closed.id = i.closed_id
     ORDER BY c.name, c.id`,
  );
  return rows.flatMap((r) => {
    const details = classify(r, now);
    return details
      ? [{ companyId: r.companyId, name: r.name, ...details }]
      : [];
  });
}

export function problemsOf(list: CompanyHealth[]): Problem[] {
  return list.filter(
    (h): h is Problem => h.kind === 'failing' || h.kind === 'silent',
  );
}

const pad2 = (n: number) => String(n).padStart(2, '0');

// spec 007-radar-health FR-004: local time
export function stamp(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

// spec 007-radar-health FR-003: the text after the company name
export function entryText(problem: Problem): string {
  const at = stamp(problem.since);
  if (problem.kind === 'silent')
    return `0 open postings since ${at}, ${problem.before} before`;
  const start = problem.everGood
    ? `no good load since ${at}`
    : `no good load yet, first try ${at}`;
  return `${start} (${problem.errors} errors)`;
}
