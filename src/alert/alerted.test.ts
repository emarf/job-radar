import type pg from 'pg';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { connect } from '../db.ts';
import { markAlerted } from './alerted.ts';

let db: pg.Client;
beforeEach(async () => {
  db = await connect();
  await db.query('BEGIN');
});
afterEach(async () => {
  await db.query('ROLLBACK');
  await db.end();
});

it('sets alerted_at only where it is null', async () => {
  const { rows: c } = await db.query(
    "INSERT INTO companies (name, ats, board) VALUES ('A', 'lever', 'a') RETURNING id",
  );
  const old = new Date('2026-12-01T00:00:00Z');
  const ids: number[] = [];
  for (const [job, at] of [
    ['1', null],
    ['2', old],
  ] as const) {
    const { rows } = await db.query(
      `INSERT INTO postings (company_id, ats_job_id, title, url, content_hash, first_seen_at, last_seen_at, alerted_at)
       VALUES ($1, $2, $2, 'https://x', 'h', now(), now(), $3) RETURNING id`,
      [c[0].id, job, at],
    );
    ids.push(rows[0].id);
  }
  const now = new Date('2026-12-18T10:00:00Z');

  expect(await markAlerted(db, ids, now)).toBe(1);
  expect(await markAlerted(db, [], now)).toBe(0);

  const { rows } = await db.query(
    'SELECT alerted_at FROM postings WHERE id = ANY($1) ORDER BY id',
    [ids],
  );
  expect(rows.map((r) => r.alerted_at)).toEqual([now, old]);

  // the mark of migration 0010 is not a send: the first real send replaces it, once
  await db.query('UPDATE postings SET alert_baseline = true WHERE id = $1', [
    ids[1],
  ]);
  const later = new Date('2026-12-22T10:00:00Z');
  expect(await markAlerted(db, ids, later)).toBe(1);
  expect(await markAlerted(db, ids, later)).toBe(0);
});
