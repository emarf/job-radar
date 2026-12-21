import type pg from 'pg';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { connect } from '../db.ts';
import { readCheckRecord, type EvalRecord } from '../query/experience.ts';
import {
  markFirstCheck,
  saveCheckVerdict,
  saveEval,
  saveOwnerAnswer,
} from './experience-store.ts';

let db: pg.Client;
let id: number;

const NOW = new Date(2026, 11, 22, 10, 0);
const LATER = new Date(2026, 11, 23, 10, 0);

beforeEach(async () => {
  db = await connect();
  await db.query('BEGIN');
  await db.query('DELETE FROM check_record');
  const company = await db.query(
    "INSERT INTO companies (name, ats, board) VALUES ('Test Co', 'lever', 'test-co') RETURNING id",
  );
  const posting = await db.query(
    `INSERT INTO postings (company_id, ats_job_id, title, url, content_hash, first_seen_at, last_seen_at)
     VALUES ($1, 'a', 'a', 'https://x/a', 'h', now(), now()) RETURNING id`,
    [company.rows[0].id],
  );
  id = posting.rows[0].id;
});

afterEach(async () => {
  await db.query('ROLLBACK');
  await db.end();
});

const stored = async () =>
  (
    await db.query(
      `SELECT experience_verdict AS verdict, experience_reason AS reason, experience_at AS at,
              experience_source AS source, experience_fingerprint AS fingerprint, alerted_at
       FROM postings WHERE id = $1`,
      [id],
    )
  ).rows[0];

const answer = (verdict: 'fits' | 'no' | 'unsure', reason = 'React') => ({
  verdict,
  reason,
  fingerprint: 'f1',
});

describe('saveCheckVerdict', () => {
  it('stores the verdict and writes no alerted_at', async () => {
    await saveCheckVerdict(db, id, answer('fits'), NOW);

    expect(await stored()).toEqual({
      verdict: 'fits',
      reason: 'React',
      at: NOW,
      source: 'check',
      fingerprint: 'f1',
      alerted_at: null,
    });
  });

  it('decides a rejected posting again', async () => {
    await saveCheckVerdict(db, id, answer('no'), NOW);
    await saveCheckVerdict(db, id, answer('fits'), LATER);

    expect((await stored()).verdict).toBe('fits');
  });

  it.each(['fits', 'unsure'] as const)(
    'leaves a %s verdict of the check alone',
    async (verdict) => {
      await saveCheckVerdict(db, id, answer(verdict), NOW);
      await saveCheckVerdict(db, id, answer('no'), LATER);

      expect((await stored()).verdict).toBe(verdict);
    },
  );

  it('never replaces the answer of the owner', async () => {
    await saveOwnerAnswer(db, id, 'no', 'check-answer', NOW);
    await saveCheckVerdict(db, id, answer('fits'), LATER);

    expect((await stored()).source).toBe('owner');
  });
});

describe('saveOwnerAnswer', () => {
  it.each([
    ['fit', 'fits', 'you said yes'],
    ['no', 'no', 'you said no'],
  ] as const)(
    'writes the label %s and the verdict',
    async (label, verdict, reason) => {
      await saveCheckVerdict(db, id, answer('unsure'), NOW);

      await saveOwnerAnswer(db, id, label, 'check-label', LATER);

      expect(await stored()).toEqual({
        verdict,
        reason,
        at: LATER,
        source: 'owner',
        fingerprint: null,
        alerted_at: null,
      });
      const { rows } = await db.query(
        'SELECT label, origin FROM labels WHERE posting_id = $1',
        [id],
      );
      expect(rows).toEqual([{ label, origin: 'check-label' }]);
    },
  );
});

describe('markFirstCheck', () => {
  it('is set once', async () => {
    await markFirstCheck(db, NOW);
    await markFirstCheck(db, LATER);

    expect((await readCheckRecord(db)).firstCheckAt).toEqual(NOW);
  });
});

describe('saveEval', () => {
  const result: EvalRecord = {
    at: NOW.toISOString(),
    version: 'v',
    fingerprint: 'f',
    passed: true,
    labels: 30,
    fits: 11,
    nos: 19,
    oldest: NOW.toISOString(),
    newest: LATER.toISOString(),
    agreed: 25,
    fitsRejected: 1,
    unsure: 3,
    titleRuleAgreed: 17,
  };

  it('stores the last eval before any check, and keeps the first check', async () => {
    await saveEval(db, result);
    await markFirstCheck(db, NOW);
    await saveEval(db, { ...result, passed: false });

    expect(await readCheckRecord(db)).toEqual({
      firstCheckAt: NOW,
      eval: { ...result, passed: false },
    });
  });
});
