import type { Db } from '../db.ts';
import { ADAPTERS } from './adapters/index.ts';
import { HttpError } from './adapters/http.ts';
import type { CompanyConfig } from './companies.ts';
import { syncCompany, type SyncResult } from './sync.ts';

export type FetchOutcome = {
  company: string;
  ok: boolean;
  result: SyncResult | null;
  // first successful fetch of this company: its postings are stored as baseline, not new
  baseline: boolean;
  error: string | null;
};

// Fetches and syncs one company. Must run inside a transaction: the CLI opens one per company.
// A failed fetch or sync does not throw: it is recorded in fetch_runs and returned as ok: false.
export async function runFetch(
  db: Db,
  company: CompanyConfig,
  fetchFn: typeof fetch,
  now: Date,
  spokenLanguages?: string[],
): Promise<FetchOutcome> {
  const startedAt = new Date();
  const companyId = await upsertCompany(db, company);
  let outcome: FetchOutcome;
  let notFound = false;

  try {
    const postings = await ADAPTERS[company.ats](company.board, fetchFn);
    // spec 002-more-companies D6, D13 (R7): a fresh auto-added company uses the 14-day rule, not the hand rule
    const fresh = await isFreshAutoAdded(db, companyId);
    const baseline = !fresh && !(await hasSuccessfulRun(db, companyId));
    const known = fresh ? await knownJobIds(db, companyId) : [];
    // Only after a successful fetch: a failed one must not close this company's postings.
    // The savepoint undoes a half-done sync but keeps the fetch_runs row written below.
    await db.query('SAVEPOINT company_sync');
    try {
      const result = await syncCompany(
        db,
        companyId,
        postings,
        now,
        spokenLanguages,
      );
      if (baseline) {
        await db.query(
          'UPDATE postings SET baseline = true WHERE company_id = $1',
          [companyId],
        );
      }
      if (fresh) {
        await db.query(
          `UPDATE postings SET baseline = true
           WHERE company_id = $1 AND ats_job_id <> ALL($2::text[])
             AND published_at < $3::timestamptz - interval '14 days'`,
          [companyId, known, now],
        );
      }
      await db.query('RELEASE SAVEPOINT company_sync');
      outcome = {
        company: company.name,
        ok: true,
        result,
        baseline,
        error: null,
      };
    } catch (error) {
      await db.query('ROLLBACK TO SAVEPOINT company_sync');
      throw error;
    }
  } catch (error) {
    // spec 002-more-companies D11 (R6): only "board not found" counts toward the dead-board rule
    notFound =
      error instanceof HttpError &&
      (error.status === 404 || error.status === 410);
    const message = error instanceof Error ? error.message : String(error);
    outcome = {
      company: company.name,
      ok: false,
      result: null,
      baseline: false,
      error: message,
    };
  }

  await db.query(
    `INSERT INTO fetch_runs (company_id, started_at, finished_at, status,
       new_count, changed_count, closed_count, error, not_found)
     VALUES ($1, $2, clock_timestamp(), $3, $4, $5, $6, $7, $8)`,
    // now() would be the start of the transaction, before the HTTP call; clock_timestamp() is the real time
    [
      companyId,
      startedAt,
      outcome.ok ? 'ok' : 'error',
      outcome.result?.new ?? 0,
      outcome.result?.changed ?? 0,
      outcome.result?.closed ?? 0,
      outcome.error,
      notFound,
    ],
  );
  return outcome;
}

// Companies dropped from the file stay in the database (their history is kept) but go inactive,
// which hides their postings from new, search and the API. Listed ones become active again.
export async function markActiveCompanies(
  db: Db,
  companies: CompanyConfig[],
): Promise<void> {
  await db.query(
    `UPDATE companies
     SET active = (ats, board) IN (SELECT * FROM unnest($1::text[], $2::text[]))`,
    [companies.map((c) => c.ats), companies.map((c) => c.board)],
  );
}

async function upsertCompany(db: Db, c: CompanyConfig): Promise<number> {
  const { rows } = await db.query<{ id: number }>(
    `INSERT INTO companies (name, ats, board) VALUES ($1, $2, $3)
     ON CONFLICT (ats, board) DO UPDATE SET name = EXCLUDED.name, active = true
     RETURNING id`,
    [c.name, c.ats, c.board],
  );
  return rows[0].id;
}

async function hasSuccessfulRun(db: Db, companyId: number): Promise<boolean> {
  const { rows } = await db.query<{ exists: boolean }>(
    "SELECT EXISTS (SELECT 1 FROM fetch_runs WHERE company_id = $1 AND status = 'ok')",
    [companyId],
  );
  return rows[0].exists;
}

// spec 002-more-companies R7: an active discovered row and no ok run since it was added
async function isFreshAutoAdded(db: Db, companyId: number): Promise<boolean> {
  const { rows } = await db.query<{ fresh: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM companies c
       JOIN discovered_companies d ON d.ats = c.ats AND d.board = c.board AND d.state = 'active'
       WHERE c.id = $1
         AND NOT EXISTS (SELECT 1 FROM fetch_runs f
                         WHERE f.company_id = c.id AND f.status = 'ok' AND f.finished_at >= d.added_at)
     ) AS fresh`,
    [companyId],
  );
  return rows[0].fresh;
}

async function knownJobIds(db: Db, companyId: number): Promise<string[]> {
  const { rows } = await db.query<{ ats_job_id: string }>(
    'SELECT ats_job_id FROM postings WHERE company_id = $1',
    [companyId],
  );
  return rows.map((r) => r.ats_job_id);
}
