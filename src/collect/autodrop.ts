import type { Db } from '../db.ts';
import { listDropDue } from '../query/discovered-health.ts';

// spec 002-more-companies B7: drop due auto-added companies. A dropped row is no longer 'active',
// so a second call finds nothing (idempotent).
export async function dropDueCompanies(
  db: Db,
  now: Date,
): Promise<{ count: number; reasons: string[] }> {
  const due = await listDropDue(db, now);
  for (const d of due) {
    await db.query(
      `UPDATE discovered_companies SET state = 'dropped', ended_at = $2, end_reason = $3 WHERE id = $1`,
      [d.id, now, d.reason],
    );
    await db.query('UPDATE companies SET active = false WHERE id = $1', [
      d.companyId,
    ]);
  }
  return { count: due.length, reasons: due.map((d) => d.reason) };
}
