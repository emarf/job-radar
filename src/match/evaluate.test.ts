import type pg from 'pg';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { connect } from '../db.ts';
import {
  evaluate,
  precisionAtK,
  recallOfFits,
  setLabel,
  type Label,
} from './evaluate.ts';

const labels = (entries: [number, Label][]) => new Map(entries);

describe('precisionAtK', () => {
  it('counts only labeled postings in the top k', () => {
    // 1 and 3 are unlabeled: the top 2 labeled are 2 (fit) and 4 (no)
    expect(
      precisionAtK(
        [1, 2, 3, 4, 5],
        labels([
          [2, 'fit'],
          [4, 'no'],
          [5, 'fit'],
        ]),
        2,
      ),
    ).toBe(0.5);
  });

  it('is 1 for a perfect ranking and 0 with no labels', () => {
    expect(
      precisionAtK(
        [1, 2, 3],
        labels([
          [1, 'fit'],
          [2, 'fit'],
          [3, 'no'],
        ]),
        2,
      ),
    ).toBe(1);
    expect(precisionAtK([1, 2], labels([]))).toBe(0);
  });
});

describe('recallOfFits', () => {
  it('is the share of all fits found in the top k', () => {
    expect(
      recallOfFits(
        [1, 2, 3, 4],
        labels([
          [1, 'fit'],
          [2, 'no'],
          [4, 'fit'],
        ]),
        2,
      ),
    ).toBe(0.5);
  });

  it('is 0, not an error, when there are no fits', () => {
    expect(recallOfFits([1, 2], labels([[1, 'no']]))).toBe(0);
  });

  it('is 1 when every fit is in the top k', () => {
    expect(
      recallOfFits(
        [1, 2, 3],
        labels([
          [1, 'fit'],
          [2, 'fit'],
          [3, 'no'],
        ]),
        2,
      ),
    ).toBe(1);
  });
});

describe('evaluate', () => {
  let db: pg.Client;
  let ids: number[];

  beforeEach(async () => {
    db = await connect();
    await db.query('BEGIN');
    const { rows } = await db.query(
      "INSERT INTO companies (name, ats, board) VALUES ('Test Co', 'lever', 'test-co') RETURNING id",
    );
    const inserted = await db.query<{ id: number }>(
      `INSERT INTO postings (company_id, ats_job_id, title, url, content_hash, first_seen_at, last_seen_at)
       SELECT $1, 'job-' || n, 'Job ' || n, 'https://x/' || n, 'h', now(), now()
       FROM generate_series(1, 5) n ORDER BY n RETURNING id`,
      [rows[0].id],
    );
    ids = inserted.rows.map((r) => r.id);
    // scores 0.9, 0.8, 0.7, 0.6 for the first four; the fifth has no score
    for (const [i, id] of ids.slice(0, 4).entries()) {
      await db.query(
        `INSERT INTO matches (posting_id, profile_version, score, top_fact_ids)
         VALUES ($1, 'v1', $2, '{}')`,
        [id, 0.9 - i * 0.1],
      );
    }
  });

  afterEach(async () => {
    await db.query('ROLLBACK');
    await db.end();
  });

  it('ranks the scored labels and reports the unscored ones apart', async () => {
    await setLabel(db, ids[0], 'fit', null);
    await setLabel(db, ids[1], 'no', null);
    await setLabel(db, ids[2], 'fit', 'mixed role');
    await setLabel(db, ids[3], 'no', null);
    await setLabel(db, ids[4], 'fit', null); // never scored

    expect(await evaluate(db, 'v1', 2)).toEqual({
      labeled: 5,
      unscored: 1,
      fits: 2,
      baseRate: 0.5,
      precision: 0.5, // top 2: fit, no
      recall: 0.5, // 1 of 2 fits
    });
  });

  it('replaces an earlier label for the same posting', async () => {
    await setLabel(db, ids[0], 'no', null);
    await setLabel(db, ids[0], 'fit', 'changed my mind');

    const { rows } = await db.query('SELECT label, note FROM labels');
    expect(rows).toEqual([{ label: 'fit', note: 'changed my mind' }]);
  });

  it('keeps created_at on relabel', async () => {
    await setLabel(db, ids[0], 'no', 'first');
    await db.query(
      `UPDATE labels SET created_at = now() - interval '30 days' WHERE posting_id = $1`,
      [ids[0]],
    );
    const before = await db.query('SELECT created_at FROM labels');
    await setLabel(db, ids[0], 'fit', 'second');

    const { rows } = await db.query(
      'SELECT label, note, created_at FROM labels',
    );
    expect(rows).toEqual([
      { label: 'fit', note: 'second', created_at: before.rows[0].created_at },
    ]);
  });

  it('stores the origin, and a relabel without one clears it', async () => {
    const stored = async () =>
      (await db.query('SELECT origin, created_at FROM labels')).rows[0];
    await setLabel(db, ids[0], 'no', null, 'check-label');
    const first = await stored();
    expect(first.origin).toBe('check-label');

    await setLabel(db, ids[0], 'fit', null);

    expect(await stored()).toEqual({
      origin: null,
      created_at: first.created_at,
    });
  });

  it('with since counts only labels created at or after it', async () => {
    await setLabel(db, ids[0], 'fit', null);
    await setLabel(db, ids[1], 'no', null);
    await setLabel(db, ids[2], 'fit', null);
    await setLabel(db, ids[4], 'fit', null); // never scored
    await db.query(
      `UPDATE labels SET created_at = now() - interval '30 days' WHERE posting_id = ANY($1)`,
      [[ids[1], ids[2]]],
    );

    const since = new Date(Date.now() - 7 * 24 * 3600 * 1000);
    expect(await evaluate(db, 'v1', 2, since)).toEqual({
      labeled: 2,
      unscored: 1,
      fits: 1,
      baseRate: 1,
      precision: 1,
      recall: 1,
    });
    expect((await evaluate(db, 'v1', 2)).labeled).toBe(4);
  });
});
