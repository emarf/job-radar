import type { AppliedRow } from '../collect/applied-types.ts';
import type { Db } from '../db.ts';

// spec 003-applied-filter D10: the rows of the last successful read, in read order (D8 tie-break).
export async function listAppliedRows(db: Db): Promise<AppliedRow[]> {
  const { rows } = await db.query<AppliedRow>(
    `SELECT company, role, posting_url AS "postingUrl", status,
            to_char(applied_on, 'YYYY-MM-DD') AS "appliedOn"
     FROM applied_rows ORDER BY position`,
  );
  return rows;
}

// null: never read ("none yet"). rowCount 0: read, and the list is empty.
export async function readAppliedCopy(
  db: Db,
): Promise<{ readAt: Date; rowCount: number } | null> {
  const { rows } = await db.query<{ readAt: Date; rowCount: number }>(
    `SELECT read_at AS "readAt", row_count AS "rowCount" FROM applied_copy`,
  );
  return rows[0] ?? null;
}
