import type { Db } from '../db.ts';
import { NEVER_SENT } from './experience.ts';

export type DigestCandidate = {
  id: number;
  company: string;
  title: string;
  url: string;
  score: number | null;
  publishedAt: Date | null;
  firstSeenAt: Date;
  // spec 003-applied-filter D4: what the applied match needs
  ats: string;
  board: string;
  atsJobId: string;
  // spec 005-experience-fit D20: only for the verdict "fits"
  fitReason: string | null;
};

const DAY = 86_400_000;

// spec 001-apply-early FR-001 (2026-12-23): 0 = published in the last 14 days, 2 = published more than
// 180 days ago ("open a long time"), 1 = the rest. Without a publish date: by first seen, never 2.
export function ageGroup(
  p: { publishedAt: Date | null; firstSeenAt: Date },
  now: Date,
): 0 | 1 | 2 {
  const age = now.getTime() - (p.publishedAt ?? p.firstSeenAt).getTime();
  if (age <= 14 * DAY) return 0;
  return p.publishedAt && age > 180 * DAY ? 2 : 1;
}

// Postings the next digest holds (spec 001-apply-early B3): open, non-baseline, active company, verdict ok,
// never alerted. A changed hash or a close and return does not matter: alerted_at stays set.
// spec 005-experience-fit D23 (2026-12-23): also a never-sent posting (NEVER_SENT: baseline, or the mark of
// migration 0010), only after a "fits" from the check or the owner.
// spec 005-experience-fit D4, D19 (2026-12-23): after the first check, only a "fits"; the rest waits, unmarked.
// Order (2026-12-23): by ageGroup; inside a group the best score first, without a score for this version last.
export async function listDigestCandidates(
  db: Db,
  profileVersion: string,
  now = new Date(),
): Promise<DigestCandidate[]> {
  const { rows } = await db.query<DigestCandidate>(
    `SELECT p.id, c.name AS company, p.title, p.url, m.score,
            p.published_at AS "publishedAt", p.first_seen_at AS "firstSeenAt",
            c.ats, c.board, p.ats_job_id AS "atsJobId",
            CASE WHEN p.experience_verdict = 'fits' THEN p.experience_reason END AS "fitReason"
     FROM postings p
     JOIN companies c ON c.id = p.company_id
     LEFT JOIN matches m ON m.posting_id = p.id AND m.profile_version = $1
     WHERE p.closed_at IS NULL AND c.active AND p.verdict = 'ok'
       AND ((NOT p.baseline AND p.alerted_at IS NULL)
         OR (${NEVER_SENT} AND p.experience_verdict = 'fits'))
       AND (p.experience_verdict = 'fits'
         OR NOT EXISTS (SELECT 1 FROM check_record WHERE first_check_at IS NOT NULL))
     ORDER BY m.score DESC NULLS LAST, p.first_seen_at DESC, p.id`,
    [profileVersion],
  );
  // stable sort: the SQL order stays inside a group
  return rows.sort((a, b) => ageGroup(a, now) - ageGroup(b, now));
}

export type FailingCompany = { name: string; failures: number };

// Active companies with 3 or more error fetch runs since their last ok run, manual runs included
// (spec 001-apply-early D6, FR-015). Most failures first.
export async function listFailingCompanies(db: Db): Promise<FailingCompany[]> {
  const { rows } = await db.query<FailingCompany>(
    `SELECT c.name, count(*)::int AS failures
     FROM companies c
     JOIN fetch_runs r ON r.company_id = c.id AND r.status = 'error'
     WHERE c.active
       AND r.id > COALESCE((SELECT max(o.id) FROM fetch_runs o
                            WHERE o.company_id = c.id AND o.status = 'ok'), 0)
     GROUP BY c.id, c.name
     HAVING count(*) >= 3
     ORDER BY failures DESC, c.name`,
  );
  return rows;
}
