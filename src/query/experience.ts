import type { Db } from '../db.ts';

export type ExperienceVerdict = 'fits' | 'no' | 'unsure';

// One posting as the check, the label session and the eval read it
export type CheckPosting = {
  id: number;
  company: string;
  title: string;
  location: string;
  department: string | null;
  salary: string | null;
  description: string;
  url: string;
  roleReason: string | null; // the title rule's answer: NULL when the title passed
};

export type OpenQuestion = CheckPosting & {
  reason: string;
  locationDoubt: string | null; // the location reason, when the location is unclear
};

export type LabeledPosting = CheckPosting & {
  label: 'fit' | 'no';
  labeledAt: Date;
};

// data-model.md `check_record.eval`; times are ISO text, because jsonb has no date
export type EvalRecord = {
  at: string;
  version: string;
  fingerprint: string;
  passed: boolean;
  labels: number;
  fits: number;
  nos: number;
  oldest: string;
  newest: string;
  agreed: number;
  fitsRejected: number;
  unsure: number;
  titleRuleAgreed: number;
};

export type CheckRecord = {
  firstCheckAt: Date | null;
  eval: EvalRecord | null;
};

const SELECT = `SELECT p.id, c.name AS company, p.title, p.location, p.department,
    p.salary_text AS salary, p.description_text AS description, p.url, p.role_reason AS "roleReason"`;
const FROM = 'FROM postings p JOIN companies c ON c.id = p.company_id';
const OPEN = 'p.closed_at IS NULL AND c.active';
// spec 005-experience-fit D12 (2026-12-23): also an unclear location; the owner decides it (D19)
const LOCATION = "p.location_verdict IN ('ok', 'unclear')";

// spec 005-experience-fit D12, D23 (2026-12-23): a posting that no digest sent: the baseline of a first fetch,
// or the mark of migration 0010. The digest and markAlerted take it out once it is sent.
export const NEVER_SENT =
  '(p.alert_baseline OR (p.baseline AND p.alerted_at IS NULL))';

// spec 001-apply-early FR-001 (2026-12-23): an older posting is not sent and not checked
export const MAX_AGE_DAYS = 30;
// `now` is an SQL parameter; hours, because a calendar day is 23 or 25 hours at a clock change
export const notTooOld = (now: string) =>
  `COALESCE(p.published_at, p.first_seen_at) >= ${now}::timestamptz - interval '${MAX_AGE_DAYS * 24} hours'`;

// spec 005-experience-fit D12, FR-003: the one selection of new postings; $1 is now. It reads the location
// verdict, because `verdict` hides the postings that the title rule dropped. The backlog start never moves
// after the first check.
// spec 005-experience-fit D12 (2026-12-23): also each never-sent posting without a title reason, of any age.
const NEW = `${OPEN} AND ${LOCATION} AND p.experience_verdict IS NULL
  AND ((NOT p.baseline AND p.first_seen_at >=
      COALESCE((SELECT first_check_at FROM check_record), $1::timestamptz) - interval '14 days')
    OR (${NEVER_SENT} AND p.role_reason IS NULL))`;

export async function listNewToCheck(
  db: Db,
  now: Date,
): Promise<CheckPosting[]> {
  const { rows } = await db.query<CheckPosting>(
    `${SELECT} ${FROM} WHERE ${NEW} AND ${notTooOld('$1')} ORDER BY p.first_seen_at DESC, p.id DESC`,
    [now],
  );
  return rows;
}

// spec 005-experience-fit D21 (2026-12-23): fittingTitle keeps only those that the title rule passed
export async function countUnchecked(
  db: Db,
  now: Date,
  fittingTitle = false,
): Promise<number> {
  const { rows } = await db.query<{ n: number }>(
    `SELECT count(*)::int AS n ${FROM}
     WHERE ${NEW} AND ${notTooOld('$1')} AND (NOT $2::boolean OR p.role_reason IS NULL)`,
    [now, fittingTitle],
  );
  return rows[0].n;
}

// spec 005-experience-fit D15: rejected by the check with other facts or another rubric
export async function listRecheck(
  db: Db,
  fingerprint: string,
  now: Date,
): Promise<CheckPosting[]> {
  const { rows } = await db.query<CheckPosting>(
    `${SELECT} ${FROM}
     WHERE ${OPEN} AND ${LOCATION} AND p.experience_verdict = 'no'
       AND p.experience_source = 'check' AND p.experience_fingerprint IS DISTINCT FROM $1
       AND ${notTooOld('$2')}
     ORDER BY p.first_seen_at DESC, p.id DESC`,
    [fingerprint, now],
  );
  return rows;
}

// spec 005-experience-fit D19: an unsure posting is a question until answered or closed
// (2026-12-23) also a "fits" of the check while the location is unclear
export async function listOpenQuestions(
  db: Db,
  now: Date,
): Promise<OpenQuestion[]> {
  const { rows } = await db.query<OpenQuestion>(
    `${SELECT}, p.experience_reason AS reason,
       CASE WHEN p.location_verdict = 'unclear' THEN p.location_reason END AS "locationDoubt" ${FROM}
     WHERE ${OPEN} AND (p.experience_verdict = 'unsure'
       OR (p.experience_verdict = 'fits' AND p.experience_source = 'check' AND p.verdict = 'unclear'))
       AND ${notTooOld('$1')}
     ORDER BY p.first_seen_at DESC, p.id DESC`,
    [now],
  );
  return rows;
}

// research.md R9: the hash order does not group a company, and a test can repeat it
// spec 005-experience-fit D12 (2026-12-23): labels stay on the location "ok" set, as the eval measured it
export async function listLabelCandidates(
  db: Db,
  now: Date,
): Promise<CheckPosting[]> {
  const { rows } = await db.query<CheckPosting>(
    `${SELECT} ${FROM}
     WHERE ${NEW} AND p.location_verdict = 'ok' AND NOT EXISTS (SELECT 1 FROM labels l WHERE l.posting_id = p.id)
     ORDER BY md5(p.id::text)`,
    [now],
  );
  return rows;
}

const LABELED = `${SELECT}, l.label, l.created_at AS "labeledAt" ${FROM}
  JOIN labels l ON l.posting_id = p.id`;

// Labels of `radar check label` made at `since` or later; a posting that closed since still counts (FR-012)
export async function listEvalItems(
  db: Db,
  since: Date,
): Promise<LabeledPosting[]> {
  const { rows } = await db.query<LabeledPosting>(
    `${LABELED} WHERE l.origin = 'check-label' AND l.created_at >= $1 ORDER BY p.id`,
    [since],
  );
  return rows;
}

// The newest 30 answers to unsure questions, closed postings too; not those on an unclear location, where
// the answer also judges the location
export async function listHardCases(db: Db): Promise<LabeledPosting[]> {
  const { rows } = await db.query<LabeledPosting>(
    `${LABELED} WHERE l.origin = 'check-answer' AND p.location_verdict = 'ok'
     ORDER BY p.experience_at DESC, p.id DESC LIMIT 30`,
  );
  return rows;
}

export async function readCheckRecord(db: Db): Promise<CheckRecord> {
  const { rows } = await db.query<CheckRecord>(
    'SELECT first_check_at AS "firstCheckAt", eval FROM check_record',
  );
  return rows[0] ?? { firstCheckAt: null, eval: null };
}

export async function getExperience(
  db: Db,
  postingId: number,
): Promise<{ verdict: ExperienceVerdict; reason: string } | null> {
  const { rows } = await db.query<{
    verdict: ExperienceVerdict;
    reason: string;
  }>(
    `SELECT experience_verdict AS verdict, experience_reason AS reason
     FROM postings WHERE id = $1 AND experience_verdict IS NOT NULL`,
    [postingId],
  );
  return rows[0] ?? null;
}
