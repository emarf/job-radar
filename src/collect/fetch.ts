import type pg from 'pg';
import { ADAPTERS } from './adapters/index.ts';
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

// Must run inside a transaction (the CLI opens one per company, tests one per test).
// A failed fetch or sync is recorded in fetch_runs and the run goes on with the next company.
export async function runFetch(
  db: pg.Client,
  companies: CompanyConfig[],
  fetchFn: typeof fetch,
  now: Date,
): Promise<FetchOutcome[]> {
  const outcomes: FetchOutcome[] = [];

  for (const company of companies) {
    const startedAt = new Date();
    const companyId = await upsertCompany(db, company);
    let outcome: FetchOutcome;

    try {
      const postings = await ADAPTERS[company.ats](company.board, fetchFn);
      const baseline = !(await hasSuccessfulRun(db, companyId));
      // Only after a successful fetch: a failed one must not close this company's postings.
      // The savepoint undoes a half-done sync but keeps the fetch_runs row written below.
      await db.query('SAVEPOINT company_sync');
      try {
        const result = await syncCompany(db, companyId, postings, now);
        if (baseline) {
          await db.query(
            'UPDATE postings SET baseline = true WHERE company_id = $1',
            [companyId],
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
         new_count, changed_count, closed_count, error)
       VALUES ($1, $2, clock_timestamp(), $3, $4, $5, $6, $7)`,
      // now() would be the start of the transaction, before the HTTP call; clock_timestamp() is the real time
      [
        companyId,
        startedAt,
        outcome.ok ? 'ok' : 'error',
        outcome.result?.new ?? 0,
        outcome.result?.changed ?? 0,
        outcome.result?.closed ?? 0,
        outcome.error,
      ],
    );
    outcomes.push(outcome);
  }

  return outcomes;
}

// Companies dropped from the file stay in the database (their history is kept) but go inactive,
// which hides their postings from new, search and the API. Listed ones become active again.
export async function markActiveCompanies(
  db: pg.Client,
  companies: CompanyConfig[],
): Promise<void> {
  await db.query(
    `UPDATE companies
     SET active = (ats, board) IN (SELECT * FROM unnest($1::text[], $2::text[]))`,
    [companies.map((c) => c.ats), companies.map((c) => c.board)],
  );
}

async function upsertCompany(db: pg.Client, c: CompanyConfig): Promise<number> {
  const { rows } = await db.query<{ id: number }>(
    `INSERT INTO companies (name, ats, board) VALUES ($1, $2, $3)
     ON CONFLICT (ats, board) DO UPDATE SET name = EXCLUDED.name, active = true
     RETURNING id`,
    [c.name, c.ats, c.board],
  );
  return rows[0].id;
}

async function hasSuccessfulRun(
  db: pg.Client,
  companyId: number,
): Promise<boolean> {
  const { rows } = await db.query<{ exists: boolean }>(
    "SELECT EXISTS (SELECT 1 FROM fetch_runs WHERE company_id = $1 AND status = 'ok')",
    [companyId],
  );
  return rows[0].exists;
}
