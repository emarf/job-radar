import type { Db } from '../db.ts';
import type { AppliedRow } from './applied-types.ts';

// spec 003-applied-filter D10 (storage), FR-014: the copy is replaced as a whole.
// The caller owns the transaction (VIII), so a failed write leaves the old copy.
export async function replaceAppliedRows(
  db: Db,
  rows: AppliedRow[],
  now: Date,
): Promise<void> {
  await db.query('DELETE FROM applied_rows');
  if (rows.length > 0) {
    await db.query(
      `INSERT INTO applied_rows (position, company, role, posting_url, status, applied_on)
       SELECT * FROM unnest($1::int[], $2::text[], $3::text[], $4::text[], $5::text[], $6::date[])`,
      [
        rows.map((_, i) => i),
        rows.map((r) => r.company),
        rows.map((r) => r.role),
        rows.map((r) => r.postingUrl),
        rows.map((r) => r.status),
        rows.map((r) => r.appliedOn),
      ],
    );
  }
  await db.query(
    `INSERT INTO applied_copy (id, read_at, row_count) VALUES (true, $1, $2)
     ON CONFLICT (id) DO UPDATE SET read_at = EXCLUDED.read_at, row_count = EXCLUDED.row_count`,
    [now, rows.length],
  );
}
