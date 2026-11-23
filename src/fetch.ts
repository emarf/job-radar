import type pg from 'pg';
import { ADAPTERS } from './adapters/index.ts';
import type { CompanyConfig } from './companies.ts';
import { syncCompany, type SyncResult } from './sync.ts';

export type FetchOutcome = {
  company: string;
  ok: boolean;
  result: SyncResult | null;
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
    const companyId = await upsertCompany(db, company);
    let outcome: FetchOutcome;

    try {
      const postings = await ADAPTERS[company.ats](company.board, fetchFn);
      // Only after a successful fetch: a failed one must not close this company's postings.
      // The savepoint undoes a half-done sync but keeps the fetch_runs row written below.
      await db.query('SAVEPOINT company_sync');
      try {
        const result = await syncCompany(db, companyId, postings, now);
        await db.query('RELEASE SAVEPOINT company_sync');
        outcome = { company: company.name, ok: true, result, error: null };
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
        error: message,
      };
    }

    await db.query(
      `INSERT INTO fetch_runs (company_id, started_at, finished_at, status,
         new_count, changed_count, closed_count, error)
       VALUES ($1, $2, now(), $3, $4, $5, $6, $7)`,
      [
        companyId,
        now,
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

async function upsertCompany(db: pg.Client, c: CompanyConfig): Promise<number> {
  const { rows } = await db.query<{ id: number }>(
    `INSERT INTO companies (name, ats, board) VALUES ($1, $2, $3)
     ON CONFLICT (ats, board) DO UPDATE SET name = EXCLUDED.name, active = true
     RETURNING id`,
    [c.name, c.ats, c.board],
  );
  return rows[0].id;
}
