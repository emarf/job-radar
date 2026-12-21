import type { Db } from '../db.ts';

export type Label = 'fit' | 'no';

// Share of `fit` among the first k labeled postings of the ranking; unlabeled ones are skipped,
// since we cannot tell whether they fit. 0 when nothing in the ranking is labeled.
export function precisionAtK(
  rankedIds: number[],
  labels: Map<number, Label>,
  k = 10,
): number {
  const top = rankedIds.filter((id) => labels.has(id)).slice(0, k);
  if (top.length === 0) return 0;
  return top.filter((id) => labels.get(id) === 'fit').length / top.length;
}

// Share of all fits that made it into the first k labeled postings. 0 when there are no fits.
export function recallOfFits(
  rankedIds: number[],
  labels: Map<number, Label>,
  k = 10,
): number {
  const fits = [...labels.values()].filter((l) => l === 'fit').length;
  if (fits === 0) return 0;
  const top = rankedIds.filter((id) => labels.has(id)).slice(0, k);
  return top.filter((id) => labels.get(id) === 'fit').length / fits;
}

// Stores or replaces the candidate's label for a posting. A relabel keeps the original created_at,
// so the label age (radar eval --since) stays honest.
// spec 005-experience-fit D14: a label with no origin was not made blind, so it clears an old one.
export async function setLabel(
  db: Db,
  postingId: number,
  label: Label,
  note: string | null,
  origin: 'check-label' | 'check-answer' | null = null,
): Promise<void> {
  await db.query(
    `INSERT INTO labels (posting_id, label, note, origin) VALUES ($1, $2, $3, $4)
     ON CONFLICT (posting_id) DO UPDATE
       SET label = EXCLUDED.label, note = EXCLUDED.note, origin = EXCLUDED.origin`,
    [postingId, label, note, origin],
  );
}

export type Evaluation = {
  labeled: number;
  unscored: number; // labeled but without a score for this version (closed, drop or not matched yet)
  fits: number;
  baseRate: number; // share of fits among the scored labels: what a random order would give
  precision: number;
  recall: number;
};

// Measures one profile version's ranking against the labels. Only labeled postings that have a score
// count: a fit that was never scored cannot be ranked, so it is reported as unscored instead.
export async function evaluate(
  db: Db,
  version: string,
  k = 10,
  since?: Date, // count only labels created at or after this
): Promise<Evaluation> {
  const { rows } = await db.query<{
    posting_id: number;
    label: Label;
    score: number | null;
  }>(
    `SELECT l.posting_id, l.label, m.score
     FROM labels l
     LEFT JOIN matches m ON m.posting_id = l.posting_id AND m.profile_version = $1
     WHERE $2::timestamptz IS NULL OR l.created_at >= $2
     ORDER BY m.score DESC NULLS LAST, l.posting_id`,
    [version, since ?? null],
  );
  const scored = rows.filter((r) => r.score !== null);
  const labels = new Map(scored.map((r) => [r.posting_id, r.label]));
  const ranked = scored.map((r) => r.posting_id);
  const fits = scored.filter((r) => r.label === 'fit').length;
  return {
    labeled: rows.length,
    unscored: rows.length - scored.length,
    fits,
    baseRate: scored.length ? fits / scored.length : 0,
    precision: precisionAtK(ranked, labels, k),
    recall: recallOfFits(ranked, labels, k),
  };
}
