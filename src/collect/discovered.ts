import type { Db } from '../db.ts';
import { listActiveDiscovered } from '../query/discovered.ts';
import type { CompanyConfig } from './companies.ts';

// spec 002-more-companies D8, D9: the list to fetch is companies.yaml plus the active discovered companies.
// B4 identity is board OR name (case and outer spaces ignored).
// A discovered company that is now in companies.yaml becomes `listed` and is fetched once, as a yaml entry.
export async function effectiveCompanies(
  db: Db,
  yaml: CompanyConfig[],
  now = new Date(),
): Promise<CompanyConfig[]> {
  await db.query(
    `UPDATE discovered_companies
     SET state = 'listed', ended_at = $3, end_reason = 'in companies.yaml'
     WHERE state = 'active'
       AND ((ats, board) IN (SELECT * FROM unnest($1::text[], $2::text[]))
         OR lower(btrim(name)) IN (SELECT lower(btrim(n)) FROM unnest($4::text[]) n))`,
    [
      yaml.map((c) => c.ats),
      yaml.map((c) => c.board),
      now,
      yaml.map((c) => c.name),
    ],
  );
  return [...yaml, ...(await listActiveDiscovered(db))];
}

// Active or dropped row of this name (case and outer spaces ignored) becomes `removed` and stops being fetched.
// spec 002-more-companies B4. The companies.yaml check is the caller's.
export async function removeDiscovered(
  db: Db,
  name: string,
  now: Date,
): Promise<'removed' | 'not-found'> {
  const { rows } = await db.query<{ ats: string; board: string }>(
    `UPDATE discovered_companies
     SET state = 'removed', ended_at = $2, end_reason = 'removed'
     WHERE lower(btrim(name)) = lower(btrim($1)) AND state IN ('active', 'dropped')
     RETURNING ats, board`,
    [name, now],
  );
  if (rows.length === 0) return 'not-found';
  await db.query(
    `UPDATE companies SET active = false
     WHERE (ats, board) IN (SELECT * FROM unnest($1::text[], $2::text[]))`,
    [rows.map((r) => r.ats), rows.map((r) => r.board)],
  );
  return 'removed';
}
