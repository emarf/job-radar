import type { Db } from '../db.ts';
import {
  classifyLocation,
  DEFAULT_SPOKEN_LANGUAGES,
} from '../enrich/location.ts';
import { offStackNeeds } from '../enrich/needs.ts';
import { roleMismatch } from '../enrich/role.ts';
import { contentHash, type Posting } from './posting.ts';

export type SyncResult = { new: number; changed: number; closed: number };

type ExistingRow = {
  ats_job_id: string;
  content_hash: string;
  closed_at: Date | null;
};

// Call only after a successful fetch, inside the caller's transaction:
// a failed fetch must not close the company's postings.
export const syncCompany = async (
  db: Db,
  companyId: number,
  fetched: Posting[],
  now: Date,
  spokenLanguages: string[] = DEFAULT_SPOKEN_LANGUAGES,
): Promise<SyncResult> => {
  // An id listed twice would break the unique key on the second insert and fail the company on every run.
  // It happens when a paged list (SmartRecruiters) changes mid-fetch; the last copy wins.
  const postings = [...new Map(fetched.map((p) => [p.atsJobId, p])).values()];
  const params = (posting: Posting, hash: string) =>
    rowParams(companyId, posting, hash, now, spokenLanguages);
  const result: SyncResult = { new: 0, changed: 0, closed: 0 };

  // 1. What do we already have for this company?
  const { rows } = await db.query<ExistingRow>(
    'SELECT ats_job_id, content_hash, closed_at FROM postings WHERE company_id = $1',
    [companyId],
  );
  const existing = new Map(rows.map((row) => [row.ats_job_id, row]));

  // 2. Compare every fetched posting with what we have
  for (const posting of postings) {
    const hash = contentHash(posting);
    const old = existing.get(posting.atsJobId);

    if (!old) {
      await db.query(INSERT_SQL, params(posting, hash));
      result.new++;
    } else {
      // Compared field by field, not by the hash: the verdict also depends on
      // the remote flag, the rules and the spoken languages, none of which are hashed.
      await db.query(UPDATE_SQL, params(posting, hash));
      // a closed posting that came back counts as new, an edited one as changed
      if (old.closed_at) result.new++;
      else if (old.content_hash !== hash) result.changed++;
    }
  }

  // 3. Mark what this fetch saw; a row with only this change is rewritten cheaply,
  // without a new copy of its description and search words
  const ids = postings.map((p) => p.atsJobId);
  await db.query(
    `UPDATE postings SET last_seen_at = $1
    WHERE company_id = $2 AND ats_job_id = ANY($3) AND last_seen_at < $1`,
    [now, companyId, ids],
  );

  // 4. Close open postings that were not in this fetch
  const closed = await db.query(
    `UPDATE postings SET closed_at = $1
    WHERE company_id = $2 AND closed_at IS NULL AND ats_job_id <> ALL($3)`,
    [now, companyId, ids],
  );
  result.closed = closed.rowCount ?? 0;

  return result;
};

// The same 16 values for INSERT_SQL and UPDATE_SQL: $1 and $2 find the row, the rest are its fields
function rowParams(
  companyId: number,
  p: Posting,
  hash: string,
  now: Date,
  spokenLanguages: string[],
) {
  // Both are stored apart; Postgres combines them into the verdict column every filter reads.
  const { verdict, reason } = classifyLocation(
    p.location,
    p.remote,
    p.descriptionText,
    spokenLanguages,
  );
  return [
    companyId,
    p.atsJobId,
    p.title,
    p.location,
    p.remote,
    p.department,
    p.url,
    p.descriptionText,
    p.salaryText,
    hash,
    p.publishedAt,
    now,
    verdict,
    reason,
    roleMismatch(p.title),
    offStackNeeds(p.title, p.descriptionText),
  ];
}

const INSERT_SQL = `
  INSERT INTO postings (
    company_id, ats_job_id, title, location, remote, department, url,
    description_text, salary_text, content_hash, published_at,
    first_seen_at, last_seen_at, location_verdict, location_reason, role_reason, needs
  ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $12, $13, $14, $15, $16)
`;

// SET expressions all see the row as it was before the update, so CASE reads the old closed_at
const UPDATE_SQL = `
  UPDATE postings SET
    title = $3,
    location = $4,
    remote = $5,
    department = $6,
    url = $7,
    description_text = $8,
    salary_text = $9,
    content_hash = $10,
    published_at = $11,
    location_verdict = $13,
    location_reason = $14,
    role_reason = $15,
    needs = $16,
    first_seen_at = CASE WHEN closed_at IS NOT NULL THEN $12 ELSE first_seen_at END,
    -- a baseline posting that closed and came back is new, so radar new must show it
    baseline = baseline AND closed_at IS NULL,
    closed_at = NULL
  WHERE company_id = $1 AND ats_job_id = $2
    -- skip a row nothing would change: every rewrite leaves its old copy behind as dead space
    AND (
      closed_at IS NOT NULL
      OR (title, location, remote, department, url, description_text, salary_text, content_hash,
          published_at, location_verdict, location_reason, role_reason, needs)
        IS DISTINCT FROM ($3, $4, $5, $6, $7, $8, $9, $10, $11, $13, $14, $15, $16)
    )
`;
