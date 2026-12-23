import type { Db } from '../db.ts';
import { notTooOld } from './experience.ts';

export type WindowCounts = {
  total: number;
  location: number;
  role: number;
  experience: number;
  unclear: number;
  fit: number;
};

export type WindowFit = {
  company: string;
  title: string;
  url: string;
  ats: string;
  board: string;
  atsJobId: string;
};

// spec 004-hourly-summary D5: the set is open, non-baseline postings of active companies first seen after `start`
// and up to `end` (the same set as listNewPostings, minus the postings first seen exactly at start).
// (2026-12-23) Also minus those over the age limit at `end`, so "fit" counts none that the digest leaves out.
const SET = `FROM postings p JOIN companies c ON c.id = p.company_id
     WHERE p.first_seen_at > $1 AND p.first_seen_at <= $2
       AND p.closed_at IS NULL AND NOT p.baseline AND c.active
       AND ${notTooOld('$2')}`;

// spec 004-hourly-summary D5, FR-005: one SQL. `verdict` puts the role rule first, so a posting that both rules
// drop counts once, as role; role_reason only splits the drops (XI).
// spec 005-experience-fit D21: the prefix "experience: " marks a drop by the check (research.md R5)
export async function countWindow(
  db: Db,
  start: Date,
  end: Date,
): Promise<WindowCounts> {
  const rejected = `starts_with(COALESCE(p.verdict_reason, ''), 'experience: ')`;
  const { rows } = await db.query<Record<keyof WindowCounts, number>>(
    `SELECT count(*)::int AS total,
            (count(*) FILTER (WHERE p.verdict = 'drop' AND p.role_reason IS NULL AND NOT ${rejected}))::int AS location,
            (count(*) FILTER (WHERE p.verdict = 'drop' AND p.role_reason IS NOT NULL AND NOT ${rejected}))::int AS role,
            (count(*) FILTER (WHERE p.verdict = 'drop' AND ${rejected}))::int AS experience,
            (count(*) FILTER (WHERE p.verdict = 'unclear'))::int AS unclear,
            (count(*) FILTER (WHERE p.verdict = 'ok'))::int AS fit
     ${SET}`,
    [start, end],
  );
  return rows[0];
}

// spec 004-hourly-summary D5: the fit postings of the same set, the input of matchApplied.
export async function listWindowFit(
  db: Db,
  start: Date,
  end: Date,
): Promise<WindowFit[]> {
  const { rows } = await db.query<WindowFit>(
    `SELECT c.name AS company, p.title, p.url, c.ats, c.board, p.ats_job_id AS "atsJobId"
     ${SET} AND p.verdict = 'ok'
     ORDER BY p.first_seen_at, p.id`,
    [start, end],
  );
  return rows;
}
