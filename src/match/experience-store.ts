import { cleanField } from '../alert/text.ts';
import type { Db } from '../db.ts';
import type { EvalRecord, ExperienceVerdict } from '../query/experience.ts';
import { setLabel, type Label } from './evaluate.ts';

// spec 005-experience-fit D19: the check decides an unchecked posting, or one it rejected before (D15).
// An unsure posting waits for the owner, and the owner's answer is final. Never writes alerted_at (B7).
export async function saveCheckVerdict(
  db: Db,
  postingId: number,
  answer: {
    verdict: ExperienceVerdict;
    reason: string;
    fingerprint: string;
  },
  now: Date,
): Promise<void> {
  await db.query(
    `UPDATE postings SET experience_verdict = $2, experience_reason = $3, experience_at = $4,
       experience_source = 'check', experience_fingerprint = $5
     WHERE id = $1 AND (experience_verdict IS NULL
       OR (experience_verdict = 'no' AND experience_source = 'check'))`,
    [
      postingId,
      answer.verdict,
      cleanField(answer.reason),
      now,
      answer.fingerprint,
    ],
  );
}

// spec 005-experience-fit D14, FR-011: the label and the verdict together; the caller owns the transaction
export async function saveOwnerAnswer(
  db: Db,
  postingId: number,
  label: Label,
  origin: 'check-label' | 'check-answer',
  now: Date,
): Promise<void> {
  await setLabel(db, postingId, label, null, origin);
  await db.query(
    `UPDATE postings SET experience_verdict = $2, experience_reason = $3, experience_at = $4,
       experience_source = 'owner', experience_fingerprint = NULL
     WHERE id = $1`,
    [
      postingId,
      label === 'fit' ? 'fits' : 'no',
      label === 'fit' ? 'you said yes' : 'you said no',
      now,
    ],
  );
}

// spec 005-experience-fit D12: the start of the backlog is set once
export async function markFirstCheck(db: Db, now: Date): Promise<void> {
  await db.query(
    `INSERT INTO check_record (first_check_at) VALUES ($1)
     ON CONFLICT (id) DO UPDATE
       SET first_check_at = COALESCE(check_record.first_check_at, EXCLUDED.first_check_at)`,
    [now],
  );
}

export async function saveEval(db: Db, result: EvalRecord): Promise<void> {
  await db.query(
    `INSERT INTO check_record (eval) VALUES ($1)
     ON CONFLICT (id) DO UPDATE SET eval = EXCLUDED.eval`,
    [result],
  );
}
