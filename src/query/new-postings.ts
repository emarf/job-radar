import type { Db } from '../db.ts';
import type { ExperienceVerdict } from './experience.ts';

export type NewPosting = {
  id: number;
  company: string;
  title: string;
  location: string;
  verdict: string;
  reason: string;
  url: string;
  firstSeenAt: Date;
  // when the company published it; much older than firstSeenAt means a relisted or long-open posting
  publishedAt: Date | null;
  // spec 003-applied-filter B5: what radar new needs to match a posting against the applied rows
  ats: string;
  board: string;
  atsJobId: string;
  needs: string[]; // technologies outside the candidate's stack it asks for, a hint
  score: number | null; // only with sortByScoreOf; null when the posting has no score yet
  experienceVerdict: ExperienceVerdict | null;
  experienceReason: string | null;
};

// spec 005-experience-fit FR-009: the reasons at the end of a `radar new` line. A rejected posting already
// has "experience: <reason>" as its rule reason.
export function reasonNote(
  p: Pick<
    NewPosting,
    'verdict' | 'reason' | 'experienceVerdict' | 'experienceReason'
  >,
): string {
  const rule = p.verdict === 'ok' ? '' : `  (${p.reason})`;
  return p.experienceVerdict === 'fits' || p.experienceVerdict === 'unsure'
    ? `${rule}  (${p.experienceVerdict}: ${p.experienceReason})`
    : rule;
}

// spec 005-experience-fit FR-009: the line of `radar show`
export function experienceLine(e: {
  verdict: ExperienceVerdict;
  reason: string;
}): string {
  return `experience: ${e.verdict === 'no' ? 'does not fit' : e.verdict} — ${e.reason}`;
}

const UNITS: Record<string, number> = {
  h: 3_600_000,
  d: 86_400_000,
  w: 604_800_000,
};

// "12h", "2d", "1w" → the moment that far back from `now`
export function parseSince(value: string, now: Date): Date {
  const match = /^(\d+)([hdw])$/.exec(value.trim());
  if (!match)
    throw new Error(`--since must look like 12h, 2d or 1w, got "${value}"`);
  const since = new Date(now.getTime() - Number(match[1]) * UNITS[match[2]]);
  if (Number.isNaN(since.getTime()))
    throw new Error(`--since is too far back: "${value}"`);
  return since;
}

// Open, non-baseline postings of active companies first seen after `since`; ok before unclear, newest first.
// `drop` only with includeDropped. With sortByScoreOf (a profile version): best score first, unscored last.
export async function listNewPostings(
  db: Db,
  since: Date,
  includeDropped: boolean,
  sortByScoreOf?: string,
): Promise<NewPosting[]> {
  const { rows } = await db.query<NewPosting>(
    `SELECT p.id, c.name AS company, p.title, p.location,
            p.verdict, p.verdict_reason AS reason,
            p.url, p.first_seen_at AS "firstSeenAt", p.published_at AS "publishedAt", p.needs, m.score,
            c.ats, c.board, p.ats_job_id AS "atsJobId",
            p.experience_verdict AS "experienceVerdict", p.experience_reason AS "experienceReason"
     FROM postings p JOIN companies c ON c.id = p.company_id
     LEFT JOIN matches m ON m.posting_id = p.id AND m.profile_version = $3
     WHERE p.first_seen_at >= $1 AND p.closed_at IS NULL AND NOT p.baseline AND c.active
       AND ($2 OR p.verdict <> 'drop')
     ORDER BY m.score DESC NULLS LAST,
              CASE p.verdict WHEN 'ok' THEN 0 WHEN 'unclear' THEN 1 ELSE 2 END,
              p.first_seen_at DESC, p.id DESC`,
    [since, includeDropped, sortByScoreOf ?? null],
  );
  return rows;
}
