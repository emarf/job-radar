import type { Db } from '../db.ts';

// spec 001-apply-early B3, D12: the one write to alerted_at. Only where it is null or the mark of migration 0010
// (never sent, spec 001-apply-early D9), so a sent posting is never re-stamped. The caller owns the transaction
// (constitution VIII).
export async function markAlerted(
  db: Db,
  ids: number[],
  now: Date,
): Promise<number> {
  if (ids.length === 0) return 0;
  const r = await db.query(
    `UPDATE postings SET alerted_at = $2, alert_baseline = false
     WHERE id = ANY($1::int[]) AND (alerted_at IS NULL OR alert_baseline)`,
    [ids, now],
  );
  return r.rowCount ?? 0;
}
