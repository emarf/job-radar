import type { Db } from '../db.ts';
import { ADAPTERS } from '../collect/adapters/index.ts';
import type { CompanyConfig } from '../collect/companies.ts';

// spec 002-more-companies D8: the active discovered companies, in the shape of a companies.yaml entry.
export async function listActiveDiscovered(db: Db): Promise<CompanyConfig[]> {
  const { rows } = await db.query<CompanyConfig>(
    `SELECT name, ats, board, NULL::text AS notes
     FROM discovered_companies WHERE state = 'active' ORDER BY id`,
  );
  // The column is plain text: skip a row whose ats has no adapter instead of crashing runFetch.
  return rows.filter((r) => {
    const ok = Object.hasOwn(ADAPTERS, r.ats);
    if (!ok)
      console.warn(`discovered: skipped a row with unsupported ats "${r.ats}"`);
    return ok;
  });
}

// spec 002-more-companies B4 rules 1 to 3 (D9). Rule 4, the current companies.yaml, is the caller's.
export async function isBlocked(
  db: Db,
  c: { name: string; ats: string; board: string },
  now: Date,
): Promise<boolean> {
  const { rows } = await db.query<{ blocked: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM companies k
       WHERE (k.ats = $2 AND k.board = $3 OR lower(btrim(k.name)) = lower(btrim($1)))
         AND NOT EXISTS (SELECT 1 FROM discovered_companies d WHERE d.ats = k.ats AND d.board = k.board)
     ) OR EXISTS (
       SELECT 1 FROM discovered_companies d
       WHERE (d.ats = $2 AND d.board = $3 OR lower(btrim(d.name)) = lower(btrim($1)))
         AND (d.state IN ('active', 'listed', 'removed')
              OR (d.state = 'dropped' AND d.ended_at > $4::timestamptz - interval '90 days'))
     ) AS blocked`,
    [c.name, c.ats, c.board, now],
  );
  return rows[0].blocked;
}
